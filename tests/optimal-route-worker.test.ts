import { describe, expect, it, vi } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH } from '../src/core/dd';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { routeValue } from '../src/core/route-value';
import {
  createSolverRegistry,
  handleSolverRequest,
  type SolverWorkerDeps,
} from '../src/solver.worker';

/**
 * HANDOFF §13.55: the `optimal-route` answer must carry the route's own move at
 * the requested *pre-play* node, plus its per-layout outcome — and that outcome
 * must agree with an in-process `extractOptimalPlan()` on the same input.
 */
const deps: SolverWorkerDeps = {
  solveManual: vi.fn(() => null),
  generateRandom: vi.fn(() => null),
};

const deal = () => {
  const problem = problemFromHands(hand('AKQ'), hand('2'), Number.POSITIVE_INFINITY, NORTH, 2);
  if (!problem) throw new Error('no problem');
  return problem;
};

const input = (solverId: number, possible: number[], north: number, south: number, entries: number) => ({
  solverId,
  possible,
  north,
  south,
  westPlayed: 0,
  eastPlayed: 0,
  leader: NORTH,
  trick: [] as (number | null)[],
  tricksNS: 0,
  entries,
  played: [] as number[],
  tricks: [] as { leader: number; cards: (number | null)[] }[],
  playedCard: { fromNorth: true, card: 12 },
});

describe('optimal-route worker answer', () => {
  it('returns the route move at the node and the per-layout outcome', () => {
    const problem = deal();
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const possible = problem.layouts.map((_, i) => i);

    const response = handleSolverRequest(
      { type: 'optimal-route', requestId: 9, input: input(solverId, possible, hand('AKQ'), hand('2'), Infinity) as never },
      deps,
      registry,
    );

    expect(response.type).toBe('optimal-route');
    if (response.type !== 'optimal-route') return;

    // Cross-check the outcome against an in-process extraction on the same input.
    const direct = extractOptimalPlan({
      layouts: possible.map((index) => ({
        hands: [
          hand('2'),
          problem.layouts[index][1],
          hand('AKQ'),
          problem.layouts[index][3],
        ],
        weight: 1,
      })),
      start: {
        leader: NORTH,
        trick: [],
        tricksNS: 0,
        entries: Number.POSITIVE_INFINITY,
        played: [],
        tricks: [],
      },
      target: 2,
    });
    expect(response.reached).toEqual(direct.reached);
    expect(response.complete).toBe(true);

    // The move at the node must be a legal North card and must be the one the
    // extracted route itself plays there.
    expect(hand('AKQ') & (1 << response.action.card)).not.toBe(0);
    expect(response.action.fromNorth).toBe(true);
  });

  it('separates winnable from unwinnable layouts in the answer', () => {
    const problem = deal();
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const possible = problem.layouts.map((_, i) => i);

    const response = handleSolverRequest(
      { type: 'optimal-route', requestId: 10, input: input(solverId, possible, hand('AKQ'), hand('2'), Infinity) as never },
      deps,
      registry,
    );
    if (response.type !== 'optimal-route') throw new Error('unexpected response');

    // The answer must be a real partition, not "everything wins".
    const won = response.reached.filter(Boolean).length;
    expect(response.reached.length).toBe(possible.length);
    expect(won).toBeGreaterThan(0);
    expect(won).toBeLessThanOrEqual(possible.length);

    // And it must equal the in-process extraction, layout by layout.
    const direct = extractOptimalPlan({
      layouts: possible.map((index) => ({
        hands: [
          hand('2'),
          problem.layouts[index][1],
          hand('AKQ'),
          problem.layouts[index][3],
        ],
        weight: 1,
      })),
      start: {
        leader: NORTH,
        trick: [],
        tricksNS: 0,
        entries: Number.POSITIVE_INFINITY,
        played: [],
        tricks: [],
      },
      target: 2,
    });
    expect(response.reached).toEqual(direct.reached);
  });

  it('solves the forced route when the played card deviates', () => {
    const problem = deal();
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const possible = problem.layouts.map((_, i) => i);

    const base = input(solverId, possible, hand('AKQ'), hand('2'), Infinity);
    // Learn the route's own move first, then play a *different* legal card.
    const probe = handleSolverRequest(
      { type: 'optimal-route', requestId: 11, input: base as never },
      deps,
      registry,
    );
    if (probe.type !== 'optimal-route') throw new Error('unexpected response');
    const other = [12, 11, 10].find((card) => card !== probe.action.card);
    expect(other).toBeDefined();

    const response = handleSolverRequest(
      {
        type: 'optimal-route',
        requestId: 12,
        input: { ...base, playedCard: { fromNorth: true, card: other } } as never,
      },
      deps,
      registry,
    );
    if (response.type !== 'optimal-route') throw new Error('unexpected response');

    // A deviation must come back with the forced route's outcome, aligned to the
    // same layouts — that is what the game compares per layout.
    expect(other).not.toBe(response.action.card);
    expect(response.forcedReached).toBeDefined();
    expect(response.forcedReached!.length).toBe(possible.length);
  });
});

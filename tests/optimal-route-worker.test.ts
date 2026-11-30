import { describe, expect, it, vi } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { layoutWeights } from '../src/core/line';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import {
  createSolverRegistry,
  handleSolverRequest,
  type SolverWorkerDeps,
} from '../src/solver.worker';
import type { ExtractStart } from '../src/core/plan-extract';

/**
 * HANDOFF §13.58: the `optimal-route` answer on a NON-degenerate deal.
 *
 * North AT98 / South K432, target 4, unlimited entries: 32 layouts, 9.0435%
 * overall, and the optimal route wins exactly 3 of them — so the answer must
 * show a real win/lose split, and must agree with an in-process extraction.
 */
const deps: SolverWorkerDeps = {
  solveManual: vi.fn(() => null),
  generateRandom: vi.fn(() => null),
};

const START: ExtractStart = {
  leader: SOUTH,
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [],
  tricks: [],
};

const deal = () => {
  const problem = problemFromHands(hand('AT98'), hand('K432'), Number.POSITIVE_INFINITY, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  return problem;
};

const baseInput = (solverId: number, possible: number[], playedCard: number) => ({
  solverId,
  possible,
  north: hand('AT98'),
  south: hand('K432'),
  westPlayed: 0,
  eastPlayed: 0,
  leader: SOUTH,
  trick: [] as null[],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [] as number[],
  tricks: [] as never[],
  playedCard: { fromNorth: false, card: playedCard },
});

describe('optimal-route worker answer on a non-degenerate deal', () => {
  it('splits the deal: only part of the layouts are won', () => {
    const problem = deal();
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const possible = problem.layouts.map((_, i) => i);

    const response = handleSolverRequest(
      { type: 'optimal-route', requestId: 9, input: baseInput(solverId, possible, 11) as never },
      deps,
      registry,
    );
    if (response.type !== 'optimal-route') throw new Error('unexpected response');

    const won = response.reached.filter(Boolean).length;
    expect(response.reached.length).toBe(32);
    expect(won).toBe(3); // a real, partial win set
    expect(response.complete).toBe(true);

    // ...and it matches the in-process extraction, layout by layout.
    const weights = layoutWeights(problem.north, problem.south, problem.layouts);
    const direct = extractOptimalPlan({
      layouts: problem.layouts.map((l, i) => ({
        hands: [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
        weight: weights[i],
      })),
      start: START,
      target: 4,
    });
    expect(response.reached).toEqual(direct.reached);
  });

  it('solves the forced route when the played card deviates', () => {
    const problem = deal();
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const possible = problem.layouts.map((_, i) => i);

    const probe = handleSolverRequest(
      { type: 'optimal-route', requestId: 10, input: baseInput(solverId, possible, 11) as never },
      deps,
      registry,
    );
    if (probe.type !== 'optimal-route') throw new Error('unexpected response');

    // Choose a deviation whose forced route really loses a layout the route wins.
    let deviation: number | null = null;
    let forcedReached: boolean[] | undefined;
    for (const card of [11, 2, 1, 0]) {
      if (card === probe.action.card) continue;
      const attempt = handleSolverRequest(
        { type: 'optimal-route', requestId: 11, input: baseInput(solverId, possible, card) as never },
        deps,
        registry,
      );
      if (attempt.type !== 'optimal-route' || !attempt.forcedReached) continue;
      const worse = probe.reached.some((won, i) => won && !attempt.forcedReached![i]);
      if (worse) {
        deviation = card;
        forcedReached = attempt.forcedReached;
        break;
      }
    }

    expect(deviation).not.toBeNull();
    expect(forcedReached).toBeDefined();
    expect(forcedReached!.length).toBe(possible.length);
    expect(probe.reached.some((won, i) => won && !forcedReached![i])).toBe(true);
  });
});

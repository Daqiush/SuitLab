import { describe, expect, it } from 'vitest';
import { cardsOf, hand } from '../src/core/cards';
import { EAST, SOUTH, WEST } from '../src/core/dd';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { createSolverRegistry, handleSolverRequest } from '../src/solver.worker';

describe('rational-support worker at a defensive decision', () => {
  it('returns frozen pre-play choices in the requested layout order', () => {
    const problem = problemFromHands(hand('AT98'), hand('K432'), Infinity, SOUTH, 4);
    if (!problem?.line) throw new Error('expected a solved deal');
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line, problemToPayload(problem));
    const possible = [
      [hand('765'), hand('QJ')],
      [hand('Q75'), hand('J6')],
      [hand('J75'), hand('Q6')],
    ].map(([west, east]) => problem.layouts.findIndex(
      (layout) => layout[WEST] === west && layout[EAST] === east,
    ));
    expect(possible.every((index) => index >= 0)).toBe(true);

    const input = {
      solverId, possible, north: hand('AT9'), south: hand('432'),
      westPlayed: hand('5'), eastPlayed: 0,
      leader: SOUTH, trick: [11, 3, 6], tricksNS: 0, entries: Infinity,
      played: [11, 3, 6], tricks: [],
    };
    const response = handleSolverRequest({ type: 'rational-support', requestId: 7,
      input,
    }, undefined, registry);
    expect(response.type).toBe('rational-support');
    if (response.type !== 'rational-support') return;
    expect(response.complete).toBe(true);
    expect(response.allowed).toEqual([[9, 10], [4], [4]]);
    expect(response.recommended).toEqual([4]);
    expect(response.declarerSuccessRate).toBe(0);
    const cooperation = handleSolverRequest({ type: 'rational-support', requestId: 9,
      input: { ...input, aim: 'cooperate' },
    }, undefined, registry);
    if (cooperation.type !== 'rational-support') throw new Error('unexpected response');
    expect(cooperation.allowed).toEqual(response.allowed);
    // Q and J are together only in one of the three possible layouts.
    // Seeing either card distinguishes the other layouts, so they are not
    // the same-hand consecutive-rank class over this whole belief.
    expect(cooperation.recommended).toEqual([9, 10]);
    expect(cooperation.declarerSuccessRate).toBe(1);
  });

  it('completes the conditional frontier for eight layouts with the coarse cache', () => {
    const problem = problemFromHands(hand('AT98'), hand('K432'), Infinity, SOUTH, 4);
    if (!problem?.line) throw new Error('expected a solved deal');
    // Completeness is checked against state/work limits. A busy parallel test
    // run must not turn the production one-second fallback into a math failure.
    const registry = createSolverRegistry({ conditionalBudget:
      { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 20_000 } });
    const solverId = registry.store(problem.line, problemToPayload(problem));
    const possible = problem.layouts.map((_, index) => index).slice(0, 8);
    const response = handleSolverRequest({ type: 'rational-support', requestId: 8,
      input: {
        solverId, possible, north: hand('AT98'), south: hand('432'),
        westPlayed: 0, eastPlayed: 0,
        leader: SOUTH, trick: [11], tricksNS: 0, entries: Infinity,
        played: [11], tricks: [],
      },
    }, undefined, registry);
    if (response.type !== 'rational-support') throw new Error('unexpected response');
    expect(response.complete).toBe(true);
    expect(response.recommended.length).toBeGreaterThan(0);
    expect(response.allowed.every((row, slot) => {
      const legal = cardsOf(problem.layouts[possible[slot]][WEST]);
      return row.length > 0 && row.every((card) =>
        legal.length === 0 ? card === null : card !== null && legal.includes(card));
    })).toBe(true);
    expect(response.recommended.every((card) => response.allowed.some((row) => row.includes(card))))
      .toBe(true);
  });

  it('keeps all legal cards when the conditional search exceeds its budget', () => {
    const problem = problemFromHands(hand('KQJ84'), hand('T2'), Infinity, SOUTH, 4);
    if (!problem?.line) throw new Error('expected a solved deal');
    const registry = createSolverRegistry({ conditionalBudget:
      { maxMemoStates: 1, maxWitnessNodes: 300_000, maxMillis: 10_000 } });
    const solverId = registry.store(problem.line, problemToPayload(problem));
    const possible = problem.layouts.map((_, index) => index);
    const response = handleSolverRequest({ type: 'rational-support', requestId: 10,
      input: {
        solverId, possible, north: hand('KQJ84'), south: hand('2'),
        westPlayed: 0, eastPlayed: 0, leader: SOUTH, trick: [8],
        tricksNS: 0, entries: Infinity, played: [8], tricks: [],
      },
    }, undefined, registry);
    if (response.type !== 'rational-support') throw new Error('unexpected response');
    expect(response.complete).toBe(false);
    expect(response.recommended.length).toBeGreaterThan(0);
    expect(response.allowed).toEqual(possible.map((index) => {
      const legal = cardsOf(problem.layouts[index][WEST]);
      return legal.length === 0 ? [null] : legal;
    }));
  });

  it('completes the previously exploding 64-layout KQJ84|T2 decision within the same state/work limits', () => {
    const problem = problemFromHands(hand('KQJ84'), hand('T2'), Infinity, SOUTH, 4)!;
    const registry = createSolverRegistry({ conditionalBudget:
      { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 20_000 } });
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const possible = problem.layouts.map((_, i) => i);
    const result = registry.rationalSupport({ solverId, possible,
      north: hand('KQJ84'), south: hand('2'), westPlayed: 0, eastPlayed: 0,
      leader: SOUTH, trick: [8], tricksNS: 0, entries: Infinity,
      played: [8], tricks: [] });
    expect(result.complete).toBe(true);
    expect(result.allowed).toHaveLength(64);
    expect(result.allowed.reduce((sum, cards) => sum + cards.length, 0)).toBe(184);
    expect(new Set(result.branches)).toEqual(new Set([7, 1, 12, null]));
  }, 30_000);

  it('returns complete rational choices for all 128 AKT83|5 distributions within the production work caps', () => {
    const problem = problemFromHands(hand('AKT83'), hand('5'), Infinity, SOUTH, 4)!;
    const registry = createSolverRegistry({ conditionalBudget:
      { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 25_000 } });
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const result = registry.rationalSupport({ solverId,
      possible: problem.layouts.map((_, i) => i), north: hand('AKT83'), south: 0,
      westPlayed: 0, eastPlayed: 0, leader: SOUTH, trick: [3], tricksNS: 0,
      entries: Infinity, played: [3], tricks: [], aim: 'cooperate' });
    expect(result.complete).toBe(true);
    expect(result.allowed).toHaveLength(128);
    expect(result.allowed.reduce((sum, cards) => sum + cards.length, 0)).toBe(340);
    expect(result.recommended).toEqual([9, 10]);
  }, 40_000);
});

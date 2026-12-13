import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH, SOUTH, WEST, EAST } from '../src/core/dd';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { createSolverRegistry } from '../src/solver.worker';
import { preferNontrivialDefence } from '../src/core/rational-support';
import { provenTrivialDefence } from '../src/core/triviality';

const ample = { maxNodes: 100_000, maxMillis: 2_000 };
const conditionalBudget = { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 20_000 };
describe('triviality is a priority, never rational elimination', () => {
  it.each([false, true])('defers West K while preserving all supports/classes (fallback=%s)', fallback => {
    const p = problemFromHands(hand('AQJT987'), hand('65'), 0, SOUTH, 7)!;
    const run = (proof: boolean) => {
      const r = createSolverRegistry({ conditionalBudget: fallback
        ? { ...conditionalBudget, maxMemoStates: 1 } : conditionalBudget,
        trivialityBudget: proof ? ample : { maxNodes: 0, maxMillis: 0 } });
      const solverId = r.store(p.line!, problemToPayload(p));
      return r.rationalSupport({ solverId, possible: p.layouts.map((_, i) => i),
        north: p.north, south: hand('6'), westPlayed: 0, eastPlayed: 0,
        leader: SOUTH, trick: [3], tricksNS: 0, entries: 0, played: [3], tricks: [], aim: 'cooperate' });
    };
    const baseline = run(false), result = run(true);
    expect(baseline.recommended).toContain(11);
    expect(result.trivial).toContain(11);
    expect(result.recommended.length).toBeGreaterThan(0);
    expect(result.recommended).not.toContain(11);
    expect(result.allowed).toEqual(baseline.allowed);
    expect(result.branches).toEqual(baseline.branches);
    expect(result.complete).toBe(baseline.complete);
    expect(result.declarerSuccessRate).toBeGreaterThan(0);
  });

  it('the worker reconstructs L from the original deal, even when H says Q is West', () => {
    const p = problemFromHands(hand('AKJT9'), hand('8765'), 0, SOUTH, 5)!;
    const r = createSolverRegistry({ conditionalBudget, trivialityBudget: ample });
    const solverId = r.store(p.line!, problemToPayload(p));
    const possible = p.layouts.flatMap((h, i) => h[WEST] === hand('Q42') && h[EAST] === hand('3') ? [i] : []);
    const result = r.rationalSupport({ solverId, possible, north: hand('KJT9'), south: hand('87'),
      westPlayed: hand('2'), eastPlayed: hand('3'), leader: SOUTH, trick: [4],
      tricksNS: 1, entries: 0, played: [3, 0, 12, 1, 4],
      tricks: [{ leader: SOUTH, cards: [3, 0, 12, 1] }], aim: 'cooperate' });
    expect(result.trivial).not.toContain(2);
    expect(result.branches).toContain(2);
  });

  it('does not sacrifice feasibility merely to avoid a trivial observation', () => {
    const choice = (card: number, rate: number) => ({ cards: [card], declarerSuccessRate: rate, declarerTricks: 4 });
    expect(preferNontrivialDefence(choice(11, 1), choice(0, 0), 'cooperate').cards).toEqual([11]);
    expect(preferNontrivialDefence(choice(11, 0), choice(0, 1), 'betray').cards).toEqual([11]);
    expect(preferNontrivialDefence(choice(11, 1), choice(0, 0.5), 'cooperate').cards).toEqual([0]);
    expect(preferNontrivialDefence(choice(11, 0), choice(0, 0.5), 'betray').cards).toEqual([0]);
  });

  it('does not postpone a merged 2/3 class if only one member fits the proof budget', () => {
    const p = problemFromHands(hand('AKQJT9'), hand('8765'), 0, NORTH, 6)!;
    const possible = p.layouts.flatMap((h, i) => h[WEST] === hand('32') && h[EAST] === hand('4') ? [i] : []);
    const state = { north: hand('KQJT9'), south: hand('876'), westPlayed: 0, eastPlayed: hand('4'),
      leader: NORTH, trick: [12, 2, 3], tricksNS: 0, entries: 0, played: [12, 2, 3], tricks: [] };
    const tiny = { maxNodes: 2, maxMillis: 2_000 };
    expect(provenTrivialDefence(p.layouts, state, [0, 1], tiny).cards).toEqual([0]);
    const run = (budget: typeof ample) => {
      const r = createSolverRegistry({ conditionalBudget, trivialityBudget: budget });
      return r.rationalSupport({ ...state, solverId: r.store(p.line!, problemToPayload(p)), possible });
    };
    const partial = run(tiny), complete = run(ample);
    expect(partial.branches).toEqual([0]);
    expect(partial.allowed).toEqual([[0, 1]]);
    expect(partial.trivial).toEqual([]);
    expect(complete.trivial).toEqual([0]);
    expect(complete.branches).toEqual(partial.branches);
    expect(complete.allowed).toEqual(partial.allowed);
  });
});

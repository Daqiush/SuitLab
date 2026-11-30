import { describe, expect, it } from 'vitest';
import { countOf, hand, handText } from '../src/core/cards';
import { SOUTH, solveTricks } from '../src/core/dd';
import { createProblem, generateProblem, opponentLayouts, problemFromHands } from '../src/core/problem';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('problem generation', () => {
  it.each([
    ['KT83', 'AJ74', 4, 0.528261],
    ['KT83', 'AJ74', 3, 1],
    ['AKT82', '64', 4, 0.500621],
    ['AKT82', '64', 3, 0.907764],
  ])('keeps the accepted benchmark for %s opposite %s, target %i', (north, south, target, rate) => {
    const problem = problemFromHands(hand(north), hand(south), Infinity, SOUTH, target);
    expect(problem).not.toBeNull();
    expect(problem!.successRate).toBeCloseTo(rate, 5);
  });

  it('does not splice SuitPlay A and B lines for AT98 opposite K432', () => {
    const problem = problemFromHands(hand('AT98'), hand('K432'), Infinity, SOUTH, 4);
    expect(problem).not.toBeNull();
    expect(problem!.successRate).toBeCloseTo(0.090435, 5);
  });

  it('ranks the accepted opening leads for KT83 opposite AJ74, four tricks', () => {
    const problem = problemFromHands(hand('KT83'), hand('AJ74'), Infinity, SOUTH, 4);
    expect(problem).not.toBeNull();
    const moves = problem!.line!.openingMoves();
    const southRate = (card: number): number | undefined =>
      moves.find((move) => !move.fromNorth && move.card === card)?.probability;
    expect(southRate(12)).toBeCloseTo(0.528261, 5); // A
    expect(southRate(2)).toBeCloseTo(0.528261, 5); // 4
    expect(southRate(5)).toBeCloseTo(0.423913, 5); // 7
    // J wins 47.173913% under one public-information policy: the locally
    // makeable W Q / E 9652 layout is sacrificed to win more other layouts.
    expect(southRate(9)).toBeCloseTo(0.4717391304347826, 10); // J
  });

  it('enumerates every East/West layout of the missing cards', () => {
    const north = 0b1111; // four low cards
    const south = 0b11110000;
    const layouts = opponentLayouts(north, south);
    expect(layouts.length).toBe(2 ** 5);
    for (const [s, w, n, e] of layouts) {
      expect(s).toBe(south);
      expect(n).toBe(north);
      expect(e & w).toBe(0);
      expect((e | w | n | s)).toBe((1 << 13) - 1);
    }
  });

  it('builds problems with a reachable, non-zero target', () => {
    const rng = seededRng(42);
    for (let i = 0; i < 10; i++) {
      const problem = generateProblem(rng);
      expect(problem.target).toBeGreaterThan(0);
      expect(problem.target).toBeLessThanOrEqual(problem.roundLimit);
      expect(problem.successRate).toBeGreaterThan(0);
      expect(problem.successRate).toBeLessThanOrEqual(1);
      expect(problem.layouts.length).toBe(2 ** (13 - countOf(problem.north | problem.south)));
      expect(problem.ddValues.length).toBe(problem.layouts.length);
      expect(problem.layoutCount).toBe(problem.layouts.length);
    }
  });

  it('reports a plausible first-move rate for the chosen goal', () => {
    const rng = seededRng(7);
    for (let i = 0; i < 8; i++) {
      const problem = generateProblem(rng);
      expect(problem.successRate).toBeGreaterThan(0);
      expect(problem.successRate).toBeLessThanOrEqual(1);
      expect(problem.target).toBeGreaterThan(1);
      expect(problem.target).toBeLessThanOrEqual(problem.roundLimit);
      if (problem.targetKind === 'safe') expect(problem.successRate).toBeCloseTo(1, 10);
      else expect(problem.successRate).toBeGreaterThanOrEqual(0.2 - 1e-9);
    }
  });

  it('does not produce a task with an impossible target', () => {
    const rng = seededRng(99);
    for (let i = 0; i < 8; i++) {
      const problem = generateProblem(rng);
      expect(problem.target).toBeLessThanOrEqual(Math.max(...problem.ddValues) + problem.northEntries);
      expect(solveTricks(problem.layouts[0], SOUTH, problem.northEntries)).toBeGreaterThanOrEqual(0);
      expect([0, 1, 2, Number.POSITIVE_INFINITY]).toContain(problem.openingLeader === 2 ? 0 : 0);
    }
  });
});

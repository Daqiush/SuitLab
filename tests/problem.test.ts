import { describe, expect, it } from 'vitest';
import { countOf, handText } from '../src/core/cards';
import { SOUTH, solveTricks } from '../src/core/dd';
import { createProblem, generateProblem, opponentLayouts } from '../src/core/problem';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('problem generation', () => {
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

  it('reports a first-move rate no larger than the layout makeable rate', () => {
    const rng = seededRng(7);
    for (let i = 0; i < 8; i++) {
      const problem = generateProblem(rng);
      const makeable = problem.ddValues.filter((v) => v >= problem.target).length;
      const layoutRate = makeable / problem.layouts.length;
      expect(problem.successRate).toBeLessThanOrEqual(layoutRate + 1e-9);
      if (problem.targetKind === 'safe') expect(problem.successRate).toBeCloseTo(1, 10);
      else expect(problem.successRate).toBeGreaterThanOrEqual(0.25 - 1e-9);
    }
  });

  it('does not produce a task with an impossible target', () => {
    const rng = seededRng(99);
    for (let i = 0; i < 8; i++) {
      const problem = generateProblem(rng);
      expect(problem.target).toBeLessThanOrEqual(Math.max(...problem.ddValues));
      expect(solveTricks(problem.layouts[0], SOUTH, problem.northEntries)).toBeGreaterThanOrEqual(0);
    }
  });
});

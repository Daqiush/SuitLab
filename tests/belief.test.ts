import { describe, expect, it } from 'vitest';
import {
  beliefKey,
  initialBelief,
  massOf,
  normalizeBelief,
  splitBelief,
  totalMass,
} from '../src/core/belief';

describe('weighted beliefs', () => {
  it('normalizes initial layout weights', () => {
    const belief = initialBelief([5, 6]);
    expect(totalMass(belief)).toBeCloseTo(1, 12);
    expect(massOf(belief, 0)).toBeCloseTo(5 / 11, 12);
    expect(massOf(belief, 1)).toBeCloseTo(6 / 11, 12);
  });

  it('uses Bayes rule when a doubleton mixes its equal honours', () => {
    const queen = 10;
    const jack = 9;
    const belief = initialBelief([5, 6]);
    const branches = splitBelief(
      belief,
      new Map([
        [0, [queen]],
        [1, [queen, jack]],
      ]),
    );
    const queenBranch = [...branches.values()].find((branch) => branch.card === queen)!;
    const jackBranch = [...branches.values()].find((branch) => branch.card === jack)!;

    expect(queenBranch.mass).toBeCloseTo(8 / 11, 12);
    expect(massOf(queenBranch.posterior, 0)).toBeCloseTo(5 / 8, 12);
    expect(massOf(queenBranch.posterior, 1)).toBeCloseTo(3 / 8, 12);
    expect(jackBranch.mass).toBeCloseTo(3 / 11, 12);
    expect(massOf(jackBranch.posterior, 0)).toBe(0);
    expect(massOf(jackBranch.posterior, 1)).toBe(1);
    expect([...branches.values()].reduce((sum, branch) => sum + branch.mass, 0)).toBeCloseTo(1, 12);
  });

  it('drops zero mass and produces stable canonical keys', () => {
    const left = normalizeBelief([
      { index: 2, mass: 0.25 },
      { index: 0, mass: 0 },
      { index: 1, mass: 0.75 },
    ]);
    const right = normalizeBelief([
      { index: 1, mass: 3 },
      { index: 2, mass: 1 },
    ]);
    expect(left).toEqual([
      { index: 1, mass: 0.75 },
      { index: 2, mass: 0.25 },
    ]);
    expect(beliefKey(left)).toBe(beliefKey(right));
  });
});

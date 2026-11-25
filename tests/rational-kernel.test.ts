import { describe, expect, it } from 'vitest';
import type { Card } from '../src/core/cards';
import { nonDominated } from '../src/core/rational';

/**
 * Small-game tests for the dominance kernel (HANDOFF §13.22 step 1). These pin
 * the *weak* reading and its consequences *before* any fixed-point iteration is
 * trusted: weak dominance is not monotone, and stability cannot be judged by
 * set size alone.
 */
const v = (pairs: [number, number[]][]) => new Map(pairs.map(([c, vec]) => [c as Card, vec]));

describe('dominance kernel', () => {
  it('keeps both cards when their outcome vectors are identical', () => {
    expect(nonDominated(v([[1, [2, 2]], [2, [2, 2]]])).sort()).toEqual([1, 2]);
  });

  it('removes a weakly dominated card', () => {
    // card 1 is worse against route 0 and equal against route 1.
    expect(nonDominated(v([[1, [3, 3]], [2, [2, 3]]]))).toEqual([2]);
  });

  it('keeps a card that is better against one route and worse against another', () => {
    expect(nonDominated(v([[1, [2, 4]], [2, [3, 3]]])).sort()).toEqual([1, 2]);
  });

  it('is NOT monotone: dropping a route revives a previously dominated card', () => {
    const withTwoRoutes = v([[1, [2, 3]], [2, [2, 2]]]);
    expect(nonDominated(withTwoRoutes)).toEqual([2]); // card 1 dominated via route 1

    const afterDroppingRoute = v([[1, [2]], [2, [2]]]);
    expect(nonDominated(afterDroppingRoute).sort()).toEqual([1, 2]); // card 1 revived
  });

  // Because of the revival above, a fixed point must compare the *members* of
  // each round, never just the set sizes (HANDOFF §13.22 defect 2).
});

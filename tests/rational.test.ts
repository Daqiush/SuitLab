import { describe, expect, it } from 'vitest';
import { hand, labelOf, type Card } from '../src/core/cards';
import { NORTH, SOUTH, WEST } from '../src/core/dd';
import { rationalDefenceCards, type RationalPosition } from '../src/core/rational';
import { highestOf, type Plan } from '../src/core/route-value';

/**
 * HANDOFF §13.9 first slice: the dominance predicate only. The candidate plan
 * set is deliberately small here — the *conclusions* below are relative to it,
 * and are not yet the frozen rational support `H` the spec asks for.
 */
const firstFollow = (first: number): Plan => ({
  lead: (view, leader) => ({
    fromNorth: leader === NORTH,
    card: highestOf(leader === NORTH ? view.north : view.south),
  }),
  follow: (view, seat) => {
    const mask = seat === NORTH ? view.north : view.south;
    if (mask === 0) return null;
    if (seat === NORTH && view.trick.length === 2 && (mask & (1 << first)) !== 0) {
      return first as Card;
    }
    return highestOf(mask);
  },
});
const PLANS = [12, 11, 8, 6, 1].map(firstFollow); // North's first follow A, K, T, 8, 3

/** After South's ♠5, before West plays. */
const beforeWest = (west: string, east: string): RationalPosition => ({
  hands: [hand('5'), hand(west), hand('AKT83'), hand(east)],
  leader: SOUTH,
  trick: [3],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [3],
  tricks: [],
  target: 4,
});

describe('当时理性：支配谓词（第一片）', () => {
  it('keeps every card when no card strictly dominates another', () => {
    // West's ♠4/♠2 are not strictly worse than the honours against all plans.
    const rational = rationalDefenceCards(beforeWest('QJ42', '976'), WEST, PLANS);
    expect(rational.map(labelOf).sort()).toEqual(['2', '4', 'J', 'Q']);
  });

  it('drops a strictly dominated card', () => {
    const rational = rationalDefenceCards(beforeWest('QJ92', '764'), WEST, PLANS);
    expect(rational).not.toContain(0); // ♠2 is dominated here
  });

  it('never returns an empty set', () => {
    for (const [w, e] of [
      ['QJ92', '764'],
      ['9642', 'QJ7'],
      ['QJ2', '9764'],
    ] as const) {
      expect(rationalDefenceCards(beforeWest(w, e), WEST, PLANS).length).toBeGreaterThan(0);
    }
  });
});

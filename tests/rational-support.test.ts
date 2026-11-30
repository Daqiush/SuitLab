import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH, SOUTH, WEST } from '../src/core/dd';
import { RationalHistory } from '../src/core/rational-history';
import { observeWithRouteFrontier } from '../src/core/rational-support';
import { highestOf, type Plan } from '../src/core/route-value';

const plans: Plan[] = [12, 11, 8, 6, 1].map((first) => ({
  lead: (view, leader) => ({
    fromNorth: leader === NORTH,
    card: highestOf(leader === NORTH ? view.north : view.south),
  }),
  follow: (view, seat) => {
    const mask = seat === NORTH ? view.north : view.south;
    if (mask === 0) return null;
    if (seat === NORTH && view.trick.length === 2 && (mask & (1 << first))) return first;
    return highestOf(mask);
  },
}));

describe('rational support from a route frontier', () => {
  const history = new RationalHistory([0]);
  const positions = new Map([[0, {
    hands: [hand('5'), hand('QJ92'), hand('AKT83'), hand('764')],
    leader: SOUTH, trick: [3], tricksNS: 0, entries: Infinity,
    played: [3], tricks: [], target: 4,
  }]]);

  it('preserves a legal card when route coverage is not certified complete', () => {
    expect(observeWithRouteFrontier(history, 0, 'west-before-2', WEST, positions, {
      plans, complete: false,
    }).layouts).toEqual([0]);
  });

  it('may remove a dominated card only with certified complete route coverage', () => {
    expect(observeWithRouteFrontier(history, 0, 'west-before-2', WEST, positions, {
      plans, complete: true,
    }).layouts).toEqual([]);
  });
});

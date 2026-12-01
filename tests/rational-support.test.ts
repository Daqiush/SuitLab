import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { extractPlan } from '../src/core/plan-extract';
import { RationalHistory } from '../src/core/rational-history';
import { observeWithConditionalFrontier, observeWithRouteFrontier } from '../src/core/rational-support';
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

describe('rational support from complete conditional profiles', () => {
  const prefix = { leader: SOUTH, trick: [11, 3, 6], tricksNS: 0, entries: Infinity,
    played: [11, 3, 6], tricks: [] };
  const layouts = [
    { hands: [hand('432'), hand('76'), hand('AT9'), hand('QJ')], weight: 1 },
    { hands: [hand('432'), hand('Q7'), hand('AT9'), hand('J6')], weight: 1 },
    { hands: [hand('432'), hand('J7'), hand('AT9'), hand('Q6')], weight: 1 },
  ];

  it('freezes the East cards undominated across the full (layout, card) route profiles', () => {
    const extracted = extractPlan({ layouts, start: prefix, target: 3, conditionalFrontier: true });
    const history = new RationalHistory([10, 11, 12]);
    const positions = new Map(layouts.map((layout, i) => [10 + i,
      { hands: layout.hands, ...prefix, target: 3 }]));
    const afterJack = observeWithConditionalFrontier(
      history, 9, 'east-after-K-5-8', EAST, positions, [10, 11, 12],
      extracted.conditionalProfiles!, true,
    );
    expect(afterJack.events[0].allowed.get(10)).toEqual([9, 10]);
    expect(afterJack.events[0].allowed.get(11)).toEqual([4]);
    expect(afterJack.events[0].allowed.get(12)).toEqual([4]);
    expect(afterJack.layouts).toEqual([10]);
  });
});

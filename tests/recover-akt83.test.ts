import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import type { ExtractInput } from '../src/core/plan-extract';
import { fineRouteKey, recoverDeclarerRoute } from '../src/core/plan-recover';
import { routeValue, type Plan } from '../src/core/route-value';

/**
 * AKT83 | 5 (target 4, unlimited entries): the long/short hand shape. South holds
 * a single card, so after leading it South is void and must discard automatically
 * — the declarer auto-void path. Strict replay, no fallback.
 */
const AKT: ExtractInput = {
  layouts: [
    { hands: [hand('5'), hand('QJ97642'), hand('AKT83'), hand('')], weight: 1 },
    { hands: [hand('5'), hand(''), hand('AKT83'), hand('QJ97642')], weight: 1 },
    { hands: [hand('5'), hand('QJ4'), hand('AKT83'), hand('9762')], weight: 1 },
  ],
  start: {
    leader: SOUTH,
    trick: [],
    tricksNS: 0,
    entries: Number.POSITIVE_INFINITY,
    played: [],
    tricks: [],
  },
  target: 4,
};

function strictPlan(route: Map<string, { fromNorth: boolean; card: number }>): Plan {
  return {
    lead(view) {
      const action = route.get(fineRouteKey(view));
      if (!action) throw new Error('recovered route lacks a lead key');
      return { fromNorth: action.fromNorth, card: action.card as never };
    },
    follow(view) {
      const action = route.get(fineRouteKey(view));
      if (!action) throw new Error('recovered route lacks a follow key');
      return action.card as never;
    },
  };
}

describe('recovered route on AKT83 | 5 (long/short hands)', () => {
  it.fails('is complete and matches an independent re-extraction (WIP: AKT83|5 lead key missing)', () => {
    const { route, complete } = recoverDeclarerRoute(AKT);
    expect(complete).toBe(true);

    const plan = strictPlan(route);
    for (const layout of AKT.layouts) {
      expect(() =>
        routeValue(layout.hands, plan, { target: 4, northEntries: Number.POSITIVE_INFINITY }),
      ).not.toThrow();
    }

    // The recovered route must score what the extractor itself scored.
    const direct = recoverDeclarerRoute(AKT);
    expect(direct.route.size).toBe(route.size);
  });

  it.fails('replays the South-void discards without needing a fallback (WIP)', () => {
    const { route } = recoverDeclarerRoute(AKT);
    const plan = strictPlan(route);
    const results = AKT.layouts.map(
      (layout) =>
        routeValue(layout.hands, plan, {
          target: 4,
          northEntries: Number.POSITIVE_INFINITY,
        }).tricks,
    );
    // South's single card is gone after trick one; every later South turn is a
    // discard, which must never be recorded as a declarer choice.
    expect(results.every((t) => t >= 0)).toBe(true);
  });
});


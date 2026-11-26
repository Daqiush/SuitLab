import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { recoverDeclarerRoute, fineRouteKey } from '../src/core/plan-recover';
import type { ExtractInput } from '../src/core/plan-extract';
import { routeValue, type Plan } from '../src/core/route-value';

/**
 * WIP slice 2 (HANDOFF §13.39): trace the declarer's actions from the chosen
 * outcome vector on a position with NO defensive branching (each defender holds
 * a single card). `route` should gain the declarer's decisions, keyed by the
 * real public history; `complete` stays false because defender branches are not
 * recorded yet (slice 3).
 */
const SMALL: ExtractInput = {
  layouts: [{ hands: [hand('QJ'), hand('2'), hand('AK'), hand('3')], weight: 1 }],
  start: {
    leader: SOUTH,
    trick: [],
    tricksNS: 0,
    entries: Number.POSITIVE_INFINITY,
    played: [],
    tricks: [],
  },
  target: 2,
};

describe('declarer-only route recovery (WIP slice 2)', () => {
  it('records the declarer decision(s) for the chosen vector', () => {
    const result = recoverDeclarerRoute(SMALL);
    expect(result.route.size).toBeGreaterThan(0);
  });

  it('reports complete on a branch-free position', () => {
    const result = recoverDeclarerRoute(SMALL);
    expect(result.complete).toBe(true);
  });

  it('the recovered route realises the chosen vector when replayed', () => {
    const { route } = recoverDeclarerRoute(SMALL);
    const plan: Plan = {
      lead(view) {
        const action = route.get(fineRouteKey(view));
        if (!action) throw new Error('recovered route lacks a lead key');
        return { fromNorth: action.fromNorth, card: action.card };
      },
      follow(view) {
        const action = route.get(fineRouteKey(view));
        if (!action) throw new Error('recovered route lacks a follow key');
        return action.card;
      },
    };
    const replay = routeValue(SMALL.layouts[0].hands, plan, {
      target: 2,
      northEntries: Number.POSITIVE_INFINITY,
    });
    // The concrete outcome, not merely "something was recorded".
    expect(replay.tricks).toBe(2);
    expect(replay.reached).toBe(true);
  });

  it('recovers across layouts whose defender cards differ (union + void branch)', () => {
    const multi: ExtractInput = {
      layouts: [
        { hands: [hand('QJ'), hand('2'), hand('AK'), hand('3')], weight: 1 },
        { hands: [hand('QJ'), hand('3'), hand('AK'), hand('2')], weight: 1 },
        { hands: [hand('QJ'), hand('23'), hand('AK'), hand('')], weight: 1 }, // East void
      ],
      start: {
        leader: SOUTH,
        trick: [],
        tricksNS: 0,
        entries: Number.POSITIVE_INFINITY,
        played: [],
        tricks: [],
      },
      target: 2,
    };
    const { route, complete } = recoverDeclarerRoute(multi);
    expect(complete).toBe(true);

    const plan: Plan = {
      lead(view) {
        const action = route.get(fineRouteKey(view));
        if (!action) throw new Error('missing lead key');
        return { fromNorth: action.fromNorth, card: action.card };
      },
      follow(view) {
        const action = route.get(fineRouteKey(view));
        if (!action) throw new Error('missing follow key');
        return action.card;
      },
    };
    for (const layout of multi.layouts) {
      const replay = routeValue(layout.hands, plan, {
        target: 2,
        northEntries: Number.POSITIVE_INFINITY,
      });
      expect(replay.reached).toBe(true);
    }
  });
});

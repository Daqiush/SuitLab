import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH } from '../src/core/dd';
import type { ExtractInput } from '../src/core/plan-extract';
import { recoverDeclarerRoute } from '../src/core/plan-recover';
import { routeValue } from '../src/core/route-value';

/**
 * HANDOFF §13.47: a *real* same-coarse-key / different-fine-key collision.
 *
 * North AKQ, South 2, West 43, East 65; North leads. North plays A then K while
 * South follows on trick one and is void on trick two. The defence may follow in
 * either order:
 *   branch 1: W4 E6 (trick 1), W3 E5 (trick 2)
 *   branch 2: W3 E5 (trick 1), W4 E6 (trick 2)
 * Afterwards the remaining hands, the leader, the N/S trick count and the entry
 * count all agree, while `played` and `tricks` differ — so the coarse key must
 * not be reused to look up later decisions.
 */
const COLLIDE: ExtractInput = {
  layouts: [{ hands: [hand('2'), hand('43'), hand('AKQ'), hand('65')], weight: 1 }],
  start: {
    leader: NORTH,
    trick: [],
    tricksNS: 0,
    entries: Number.POSITIVE_INFINITY,
    played: [],
    tricks: [],
  },
  target: 2,
};

describe('same coarse state reached through two differing public histories', () => {
  it.fails('the recovered route carries keys for both defensive orders (WIP: route may not play A,K)', () => {
    const { route, complete } = recoverDeclarerRoute(COLLIDE);
    expect(complete).toBe(true);

    const keys = [...route.keys()];
    // Trick 1 was led by North (seat 2) and won with the ace (12); the two
    // branches differ in which small card East and West put on it.
    const branch1 = keys.some((k) => k.includes('2:12,4,'));
    const branch2 = keys.some((k) => k.includes('2:12,3,'));
    expect({ branch1, branch2 }).toEqual({ branch1: true, branch2: true });
  });

  it.fails('replays strictly on the layout (WIP)', () => {
    const { plan, reached } = recoverDeclarerRoute(COLLIDE);
    const replay = routeValue(COLLIDE.layouts[0].hands, plan, {
      target: 2,
      northEntries: Number.POSITIVE_INFINITY,
    });
    expect(replay.reached).toBe(reached[0]);
  });
});


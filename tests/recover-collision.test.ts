import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH } from '../src/core/dd';
import type { ExtractInput } from '../src/core/plan-extract';
import { recoverDeclarerRoute } from '../src/core/plan-recover';
import { routeValue } from '../src/core/route-value';

/**
 * HANDOFF §13.47: a *real* same-position / different-public-history collision.
 *
 * North AKQ, South 2, West 43, East 65; North leads, target 2. The defence can
 * follow in either order (W4 E6 then W3 E5, or W3 E5 then W4 E6). Afterwards the
 * remaining hands, leader, trick count and entries agree while `played`/`tricks`
 * differ, so a coarse cache must never supply route keys.
 *
 * The fine key is
 *   leader|trick|tricksNS|entries|north|south|played|tricks
 * so its first six fields are the position and the last two are the history.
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

const position = (key: string): string => key.split('|').slice(0, 6).join('|');

describe('same position reached through two differing public histories', () => {
  it('the recovered route carries decisions for both histories', () => {
    const { route, complete } = recoverDeclarerRoute(COLLIDE);
    expect(complete).toBe(true);

    const groups = new Map<string, string[]>();
    for (const key of route.keys()) {
      const head = position(key);
      groups.set(head, [...(groups.get(head) ?? []), key]);
    }
    const collisions = [...groups.values()].filter((keys) => keys.length > 1);
    expect(collisions.length).toBeGreaterThan(0);
    for (const keys of collisions) {
      expect(new Set(keys).size).toBe(keys.length);
    }

    // Explicit meaning of the acceptance: within a colliding group the position
    // fields (leader|trick|tricksNS|entries|north|south) are *identical* — that
    // is what the coarse state key is built from — while the history fields
    // (played|tricks) differ. A coarse cache may therefore supply values only.
    const pair = collisions[0];
    const fields = (key: string) => key.split('|');
    const a = fields(pair[0]);
    const b = fields(pair[1]);
    expect(a.slice(0, 6)).toEqual(b.slice(0, 6)); // same coarse-relevant position
    expect(a.slice(6)).not.toEqual(b.slice(6)); // different real history
  });

  it('replays strictly on the layout from the correct leader', () => {
    const { plan, reached } = recoverDeclarerRoute(COLLIDE);
    const replay = routeValue(COLLIDE.layouts[0].hands, plan, {
      target: 2,
      northEntries: Number.POSITIVE_INFINITY,
      leader: NORTH,
    });
    expect(replay.reached).toBe(reached[0]);
  });
});

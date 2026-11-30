import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { layoutWeights } from '../src/core/line';
import { recoverDeclarerRoute } from '../src/core/plan-recover';
import { routeValue } from '../src/core/route-value';
import { problemFromHands } from '../src/core/problem';

/**
 * HANDOFF §13.79: the second reported failure — North KQJ84 / South T2, target 4,
 * South on lead, unlimited entries. `reached` (54/64 = 88.354%) was right, but the
 * recovery reported `complete = false` with zero keys.
 *
 * Cause: the action enumeration in `walk()` mirrored only "North on lead hands
 * over to South". It missed the other direction — **South on lead may spend an
 * entry to put North in** — which phase 1 (plan-extract.ts:285) enumerates. With
 * only South's T and 2 as candidates, no action composed the target vector.
 */
const deal = () => {
  const problem = problemFromHands(hand('KQJ84'), hand('T2'), Number.POSITIVE_INFINITY, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  return problem;
};

const input = (p: ReturnType<typeof deal>) => {
  const weights = layoutWeights(p.north, p.south, p.layouts);
  return {
    layouts: p.layouts.map((l, i) => ({
      hands: [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
      weight: weights[i],
    })),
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
};

describe('KQJ84|T2, target 4, unlimited entries: South may spend an entry for North', () => {
  it('recovers a complete route and keeps the searched value', () => {
    const p = deal();
    const result = recoverDeclarerRoute(input(p));

    expect(result.complete).toBe(true);
    expect(result.reached.filter(Boolean).length).toBe(54); // 88.354%
    expect(result.route.size).toBeGreaterThan(0);
  });

  it('replays strictly on every layout', () => {
    const p = deal();
    const { plan, reached } = recoverDeclarerRoute(input(p));

    p.layouts.forEach((l, i) => {
      const replay = routeValue(
        [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
        plan,
        { target: 4, northEntries: Number.POSITIVE_INFINITY, leader: SOUTH },
      );
      expect(replay.reached, `layout ${i}`).toBe(reached[i]);
    });
  });
});

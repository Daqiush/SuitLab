import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { layoutWeights } from '../src/core/line';
import { recoverDeclarerRoute } from '../src/core/plan-recover';
import { routeValue } from '../src/core/route-value';
import { problemFromHands } from '../src/core/problem';

/**
 * HANDOFF §13.75: the reported failure — North AQJ92 / South T765, target 5,
 * North on lead, zero entries. The value search was fine (8/16 = 50%) but the
 * route recovery returned `complete = false`, so `extractOptimalPlan()` threw
 * and the game refused to start.
 *
 * Cause: `childVectors()` answered a *stuck* child (every remaining trick lost)
 * with `null`, while phase 1 answers the same position with its terminal value.
 * The two phases disagreed, so whole branches looked unrecoverable.
 */
const deal = () => {
  const problem = problemFromHands(hand('AQJ92'), hand('T765'), 0, NORTH, 5);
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
      leader: NORTH,
      trick: [],
      tricksNS: 0,
      entries: 0,
      played: [],
      tricks: [],
    },
    target: 5,
  };
};

describe('AQJ92|T765, target 5, no entries: stuck children are recoverable', () => {
  it('recovers a complete route and keeps the searched value', () => {
    const p = deal();
    const result = recoverDeclarerRoute(input(p));

    expect(result.complete).toBe(true);
    expect(result.reached.filter(Boolean).length).toBe(8); // 50%
    expect(result.route.size).toBeGreaterThan(0);
  });

  it('replays strictly on every layout', () => {
    const p = deal();
    const { plan, reached } = recoverDeclarerRoute(input(p));

    p.layouts.forEach((l, i) => {
      const replay = routeValue(
        [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
        plan,
        { target: 5, northEntries: 0, leader: NORTH },
      );
      expect(replay.reached, `layout ${i}`).toBe(reached[i]);
    });
  });
});

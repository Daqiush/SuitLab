import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { layoutWeights } from '../src/core/line';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { problemFromHands } from '../src/core/problem';
import type { ExtractStart } from '../src/core/plan-extract';
import type { Card } from '../src/core/cards';

/**
 * HANDOFF §13.63: the real betrayal case lives on AKT83|5, target 4.
 *
 * North AKT83, South 5, unlimited entries for both hands — so at trick one the
 * declarer may pick who leads. Leading the 5 **from South** (up to North's
 * honours) is optimal at 1478048; using an entry so that **North** leads first
 * is a genuine error: it still wins some layouts (923780 with the ace) but far
 * fewer. That 0 < playedRate < bestRate is exactly what betrayal is for.
 *
 * (AT98|K432 cannot show this: its four tricks are all the target allows, so any
 * slip is either tied or immediately fatal.)
 */
const START: ExtractStart = {
  leader: NORTH, // the declarer's choice at trick one, both hands having entries
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [],
  tricks: [],
};

const build = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKT83'), hand('5'), Number.POSITIVE_INFINITY, NORTH, 4);
  if (!problem) throw new Error('no problem');
  return problem;
};

type Problem = ReturnType<typeof build>;

const layoutSet = (p: Problem, northCard?: Card) => {
  const weights = layoutWeights(p.north, p.south, p.layouts);
  return p.layouts.map((l, i) => ({
    hands: [
      l[SOUTH],
      l[WEST],
      northCard === undefined ? l[NORTH] : hand('AKT83') & ~(1 << northCard),
      l[EAST],
    ],
    weight: weights[i],
  }));
};

/** The route's own move at the opening node (the worker computes this too). */
const actionOf = (route: ReturnType<typeof extractOptimalPlan>) =>
  route.plan.lead(
    {
      leader: NORTH,
      trick: [],
      tricksNS: 0,
      entries: Number.POSITIVE_INFINITY,
      north: hand('AKT83'),
      south: hand('5'),
      played: [],
      tricks: [],
    },
    NORTH,
  );

describe('AKT83|5: picking the wrong opening leader is a real, partial error', () => {
  it('leading from South is optimal, and leading from North still wins less', () => {
    const p = build();
    const best = extractOptimalPlan({ layouts: layoutSet(p), start: START, target: 4 });

    // South holds only the 5, so "best" must hand the lead to South.
    expect(actionOf(best).fromNorth).toBe(false);
    expect(best.reached.filter(Boolean).length).toBe(16);

    const withAce = extractOptimalPlan({
      layouts: layoutSet(p, 12 as Card),
      start: { ...START, trick: [12], played: [12] },
      target: 4,
    });

    expect(withAce.score).toBeLessThan(best.score); // strictly worse ...
    expect(withAce.score).toBeGreaterThan(0); // ... but still wins something
  });

  it('betrays: the deal turns on a layout the best line wins and North-leading loses', () => {
    const p = build();
    const game = new Game(p);
    const best = extractOptimalPlan({ layouts: layoutSet(p), start: START, target: 4 });
    const withAce = extractOptimalPlan({
      layouts: layoutSet(p, 12 as Card),
      start: { ...START, trick: [12], played: [12] },
      target: 4,
    });

    const indices = [...game.possible];
    expect(indices.length).toBe(128);

    expect(
      game.applyRouteAnswer({
        instanceId: game.instanceId, version: game.routeVersion,
        route: actionOf(best),
        played: { fromNorth: true, card: 12 as Card }, // the error: let North lead
        reached: best.reached,
        forcedReached: withAce.reached,
        bestRate: best.score,
        playedRate: withAce.score,
        indices,
      }),
    ).toBe(true);

    const losers = indices.filter((_, i) => best.reached[i] && !withAce.reached[i]);
    expect(losers.length).toBeGreaterThan(0);
    expect(game.refutation).not.toBeNull();
    expect(losers).toContain(game.refutation);
  });

  it('cooperates when the declarer hands the lead to South', () => {
    const p = build();
    const game = new Game(p);
    const best = extractOptimalPlan({ layouts: layoutSet(p), start: START, target: 4 });
    const indices = [...game.possible];

    expect(
      game.applyRouteAnswer({
        instanceId: game.instanceId, version: game.routeVersion,
        route: actionOf(best),
        played: actionOf(best), // follow the route
        reached: best.reached,
        bestRate: best.score,
        playedRate: best.score,
        indices,
      }),
    ).toBe(true);

    expect(game.refutation).toBeNull();
    expect(game.possible).toEqual(indices.filter((_, i) => best.reached[i]));
  });

  it('a stale answer is ignored once the position has moved on', () => {
    const p = build();
    const game = new Game(p);
    const best = extractOptimalPlan({ layouts: layoutSet(p), start: START, target: 4 });
    const indices = [...game.possible];

    game.play(true, 12); // North's ace (the error), so the position advances
    if (game.awaitingClear) game.clearTrick();

    expect(
      game.applyRouteAnswer({
        instanceId: game.instanceId, version: game.routeVersion - 1, // tagged before that move
        route: actionOf(best),
        played: actionOf(best),
        reached: best.reached,
        bestRate: best.score,
        playedRate: best.score,
        indices,
      }),
    ).toBe(false);
  });
});

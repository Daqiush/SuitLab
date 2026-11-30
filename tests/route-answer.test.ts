import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { layoutWeights } from '../src/core/line';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { problemFromHands } from '../src/core/problem';

/**
 * HANDOFF §13.54/§13.58: route answers must be judged on a deal whose success
 * rate is NOT 100%. `N AKQ / S 2`, target 2 is trivially won by every layout, so
 * it can never exercise cooperation-vs-betrayal.
 *
 * Deal here: North AT98 / South K432, target 4, unlimited entries — 32 layouts,
 * 9.0435% overall, and the optimal route wins exactly 3 of them.
 */
const build = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AT98'), hand('K432'), Number.POSITIVE_INFINITY, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  return problem;
};

import type { ExtractStart } from '../src/core/plan-extract';
import type { PublicView } from '../src/core/route-value';
import type { Seat } from '../src/core/dd';
import type { Card } from '../src/core/cards';

const START: ExtractStart = {
  leader: SOUTH,
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [],
  tricks: [],
};

const routeFor = (problem: NonNullable<ReturnType<typeof problemFromHands>>) => {
  const weights = layoutWeights(problem.north, problem.south, problem.layouts);
  const layouts = problem.layouts.map((l, i) => ({
    hands: [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
    weight: weights[i],
  }));
  return extractOptimalPlan({ layouts, start: START, target: 4 });
};

const view = (north: number, south: number): PublicView => ({
  leader: SOUTH,
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  north,
  south,
  played: [],
  tricks: [],
});

describe('route answer semantics on a real, non-degenerate deal', () => {
  it('the optimal route really wins only part of the deal', () => {
    const problem = build();
    const route = routeFor(problem);
    const won = route.reached.filter(Boolean).length;
    expect(route.reached.length).toBe(32);
    expect(won).toBe(3);
    expect(won).toBeLessThan(route.reached.length);
  });

  it('a matching card cooperates on the route-winning layouts', () => {
    const problem = build();
    const game = new Game(problem);
    const route = routeFor(problem);
    const action = route.plan.lead(view(hand('AT98'), hand('K432')), SOUTH);

    const indices = [...game.possible];
    const expected = indices.filter((_, i) => route.reached[i]);

    expect(
      game.applyRouteAnswer({
        version: game.routeVersion,
        route: action,
        played: action,
        reached: route.reached,
        indices,
      }),
    ).toBe(true);
    expect(game.possible).toEqual(expected);
    expect(game.refutation).toBeNull();
  });

  it('a deviating card pins exactly a layout the forced route loses', () => {
    const problem = build();
    const game = new Game(problem);
    const route = routeFor(problem);
    const action = route.plan.lead(view(hand('AT98'), hand('K432')), SOUTH);

    // Search the other legal South cards for a deviation that really loses a
    // layout the optimal route wins (some alternatives are equally good).
    const weights = layoutWeights(problem.north, problem.south, problem.layouts);
    const indices = [...game.possible];
    let chosen: { card: Card; forcedReached: boolean[]; losers: number[] } | null = null;
    for (const card of [11, 2, 1, 0]) {
      if (card === action.card) continue;
      const forced = extractOptimalPlan({
        layouts: problem.layouts.map((l, i) => ({
          hands: [hand('K432') & ~(1 << card), l[WEST], hand('AT98'), l[EAST]],
          weight: weights[i],
        })),
        start: { ...START, trick: [card as Card], played: [card as Card] },
        target: 4,
      });
      const losers = indices.filter((_, i) => route.reached[i] && !forced.reached[i]);
      if (losers.length > 0) {
        chosen = { card: card as Card, forcedReached: forced.reached, losers };
        break;
      }
    }
    expect(chosen).not.toBeNull();

    expect(
      game.applyRouteAnswer({
        version: game.routeVersion,
        route: action,
        played: { fromNorth: false, card: chosen!.card },
        reached: route.reached,
        forcedReached: chosen!.forcedReached,
        indices,
      }),
    ).toBe(true);

    // The pinned layout must be one the optimal route wins and the forced route
    // loses — computed here, not hand-fed.
    expect(chosen!.losers).toContain(game.refutation);
  });

  it('a stale answer is ignored once the position has moved on', () => {
    const problem = build();
    const game = new Game(problem);
    const route = routeFor(problem);
    const action = route.plan.lead(view(hand('AT98'), hand('K432')), SOUTH);
    const indices = [...game.possible];

    game.play(false, 11); // South's king
    if (game.awaitingClear) game.clearTrick();

    expect(
      game.applyRouteAnswer({
        version: game.routeVersion - 1,
        route: action,
        played: action,
        reached: route.reached,
        indices,
      }),
    ).toBe(false);
  });
});

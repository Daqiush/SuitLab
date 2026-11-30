import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { layoutWeights } from '../src/core/line';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { problemFromHands } from '../src/core/problem';
import type { ExtractStart } from '../src/core/plan-extract';
import type { Card } from '../src/core/cards';
import type { PublicView } from '../src/core/route-value';

/**
 * HANDOFF §13.68: end-to-end check of the main.ts flow, with the real engine on
 * both sides:
 *
 *   prefetch  -> extractOptimalPlan for the position (no playedCard)
 *   click     -> if the card differs, a SECOND request forced by that card
 *   apply     -> game.applyRouteAnswer, then game.play
 *
 * Case A (tied): following the optimal card needs no second request; switching
 * to another tied-optimal card must cooperate on that card's own winning set.
 * Case B (real error): switching to a strictly worse card must betray.
 */
const tied = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AT98'), hand('K432'), Number.POSITIVE_INFINITY, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  return problem;
};

const akt = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKT83'), hand('5'), Number.POSITIVE_INFINITY, NORTH, 4);
  if (!problem) throw new Error('no problem');
  return problem;
};

type Problem = ReturnType<typeof tied>;

const START_TIED: ExtractStart = {
  leader: SOUTH,
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [],
  tricks: [],
};

const START_AKT: ExtractStart = { ...START_TIED, leader: NORTH };

/** The prefetch: the position's optimal route, exactly as the worker returns it. */
const prefetch = (p: Problem, start: ExtractStart) => {
  const weights = layoutWeights(p.north, p.south, p.layouts);
  return extractOptimalPlan({
    layouts: p.layouts.map((l, i) => ({
      hands: [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
      weight: weights[i],
    })),
    start,
    target: 4,
  });
};

/** The second request: the route forced by the card the player actually chose. */
const forced = (p: Problem, start: ExtractStart, fromNorth: boolean, card: Card) => {
  const weights = layoutWeights(p.north, p.south, p.layouts);
  const seat = fromNorth ? NORTH : SOUTH;
  return extractOptimalPlan({
    layouts: p.layouts.map((l, i) => ({
      hands: [
        seat === SOUTH ? l[SOUTH] & ~(1 << card) : l[SOUTH],
        l[WEST],
        seat === NORTH ? l[NORTH] & ~(1 << card) : l[NORTH],
        l[EAST],
      ],
      weight: weights[i],
    })),
    start: {
      ...start,
      leader: start.trick.length === 0 ? seat : start.leader,
      trick: [...start.trick, card],
      played: [...start.played, card],
    },
    target: 4,
  });
};

const actionOf = (route: ReturnType<typeof prefetch>, p: Problem, start: ExtractStart) =>
  route.plan.lead(
    {
      leader: start.leader,
      trick: [...start.trick],
      tricksNS: start.tricksNS,
      entries: start.entries,
      north: p.north,
      south: p.south,
      played: [...start.played],
      tricks: [],
    } as PublicView,
    start.leader,
  );

describe('prefetch then click, end to end', () => {
  it('A: following the prefetched card needs no second request', () => {
    const p = tied();
    const game = new Game(p);
    const start = START_TIED;
    const optimal = prefetch(p, start);
    const action = actionOf(optimal, p, start);
    const indices = [...game.possible];

    // The player picks the card the prefetched route plays: use it as it stands.
    expect(
      game.applyRouteAnswer({
        instanceId: game.instanceId,
        version: game.routeVersion,
        route: action,
        played: action,
        reached: optimal.reached,
        bestRate: optimal.score,
        playedRate: optimal.score,
        indices,
      }),
    ).toBe(true);
    expect(game.refutation).toBeNull();
    expect(game.possible).toEqual(indices.filter((_, i) => optimal.reached[i]));
  });

  it('A: switching to another TIED-optimal card cooperates on its own set', () => {
    const p = tied();
    const game = new Game(p);
    const start = START_TIED;
    const optimal = prefetch(p, start);
    const played = { fromNorth: false, card: 11 as Card }; // the K, not the 2

    const second = forced(p, start, false, 11 as Card);
    expect(second.score).toBeCloseTo(optimal.score, 6); // tied → not an error

    const indices = [...game.possible];
    expect(
      game.applyRouteAnswer({
        instanceId: game.instanceId,
        version: game.routeVersion,
        route: actionOf(optimal, p, start),
        played,
        reached: optimal.reached,
        forcedReached: second.reached,
        bestRate: optimal.score,
        playedRate: second.score,
        indices,
      }),
    ).toBe(true);

    expect(game.refutation).toBeNull();
    expect(game.possible).toEqual(indices.filter((_, i) => second.reached[i]));
  });

  it('B: switching to a strictly worse card betrays', () => {
    const p = akt();
    const game = new Game(p);
    const start = START_AKT;
    const optimal = prefetch(p, start);
    const action = actionOf(optimal, p, start);
    expect(action.fromNorth).toBe(false); // the route hands the lead to South

    // The player instead lets North lead the ace: a real, partial error.
    const played = { fromNorth: true, card: 12 as Card };
    const second = forced(p, start, true, 12 as Card);
    expect(second.score).toBeLessThan(optimal.score);
    expect(second.score).toBeGreaterThan(0);

    const indices = [...game.possible];
    expect(
      game.applyRouteAnswer({
        instanceId: game.instanceId,
        version: game.routeVersion,
        route: action,
        played,
        reached: optimal.reached,
        forcedReached: second.reached,
        bestRate: optimal.score,
        playedRate: second.score,
        indices,
      }),
    ).toBe(true);

    const losers = indices.filter((_, i) => optimal.reached[i] && !second.reached[i]);
    expect(losers.length).toBeGreaterThan(0);
    expect(game.refutation).not.toBeNull();
    expect(losers).toContain(game.refutation);
  });
});

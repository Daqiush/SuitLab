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
 * HANDOFF §13.59: whether the player erred is decided by the **weighted success
 * rate under the same pre-play belief**, never by "did they play the extractor's
 * card". On North AT98 / South K432, target 4, South's 2 and K are BOTH optimal
 * (9.043478%) while winning different layouts — 2 wins {15,23,24}, K wins {7,8,16}.
 */
const START: ExtractStart = {
  leader: SOUTH,
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [],
  tricks: [],
};

const build = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AT98'), hand('K432'), Number.POSITIVE_INFINITY, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  return problem;
};

type Problem = ReturnType<typeof build>;

const weightsOf = (p: Problem) => layoutWeights(p.north, p.south, p.layouts);

const routeWith = (p: Problem, firstCard: Card) => {
  const weights = weightsOf(p);
  return extractOptimalPlan({
    layouts: p.layouts.map((l, i) => ({
      hands: [hand('K432') & ~(1 << firstCard), l[WEST], hand('AT98'), l[EAST]],
      weight: weights[i],
    })),
    start: { ...START, trick: [firstCard], played: [firstCard] },
    target: 4,
  });
};

const routeFromStart = (p: Problem) => {
  const weights = weightsOf(p);
  return extractOptimalPlan({
    layouts: p.layouts.map((l, i) => ({
      hands: [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
      weight: weights[i],
    })),
    start: START,
    target: 4,
  });
};

const view = (): PublicView => ({
  leader: SOUTH,
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  north: hand('AT98'),
  south: hand('K432'),
  played: [],
  tricks: [],
});

describe('route answer semantics: tied-optimal routes vs real errors', () => {
  it('South 2 and South K are both optimal but win different layouts', () => {
    const p = build();
    const best = routeFromStart(p);
    const withTwo = routeWith(p, 0); // the 2 (card index 0) — the extractor's pick
    const withKing = routeWith(p, 11); // the K

    expect(best.score).toBeCloseTo(withTwo.score, 6);
    expect(best.score).toBeCloseTo(withKing.score, 6); // tied, not inferior

    const won = (r: { reached: boolean[] }) =>
      r.reached.map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
    expect(won(best)).toEqual([15, 23, 24]);
    expect(won(withKing)).toEqual([7, 8, 16]); // different set, same rate
  });

  it('a tied-optimal different card cooperates on ITS OWN winning set', () => {
    const p = build();
    const game = new Game(p);
    const indices = [...game.possible];
    const best = routeFromStart(p);
    const withKing = routeWith(p, 11);

    expect(
      game.applyRouteAnswer({
        version: game.routeVersion,
        route: { fromNorth: false, card: 0 as Card }, // the extractor's pick: the 2
        played: { fromNorth: false, card: 11 as Card }, // the player: the K
        reached: best.reached,
        forcedReached: withKing.reached,
        bestRate: best.score,
        playedRate: withKing.score, // equal → not an error
        indices,
      }),
    ).toBe(true);

    // Cooperate, and narrow by the route the player actually chose.
    expect(game.refutation).toBeNull();
    expect(game.possible).toEqual(indices.filter((_, i) => withKing.reached[i]));
  });

  it('a stale answer is ignored once the position has moved on', () => {
    const p = build();
    const game = new Game(p);
    const best = routeFromStart(p);
    const indices = [...game.possible];
    const action = best.plan.lead(view(), SOUTH);

    game.play(false, 11); // South's king
    if (game.awaitingClear) game.clearTrick();

    expect(
      game.applyRouteAnswer({
        version: game.routeVersion - 1,
        route: action,
        played: action,
        reached: best.reached,
        bestRate: best.score,
        playedRate: best.score,
        indices,
      }),
    ).toBe(false);
  });

  it('on the rational belief, the ten is 0 and the ace is optimal — no betrayal', () => {
    const p = build();
    const game = new Game(p);
    const weights = weightsOf(p);
    const Q = 10;
    const J = 9;
    const SEVEN = 5;

    // Cards actually played: South's 2, West's 7. The belief must be restricted
    // to the layouts consistent with that — and, since West holding QJ would not
    // play a small card, the QJ holdings are irrational and drop out. (My earlier
    // numbers removed the card from all 32 layouts instead, which was wrong.)
    const consistent = p.layouts
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => (l[WEST] & (1 << SEVEN)) !== 0)
      .filter(({ l }) => (l[WEST] & (1 << Q)) === 0 || (l[WEST] & (1 << J)) === 0);

    const start: ExtractStart = {
      leader: SOUTH,
      trick: [0, SEVEN],
      tricksNS: 0,
      entries: Number.POSITIVE_INFINITY,
      played: [0, SEVEN],
      tricks: [],
    };
    const layouts = (northCard?: number) =>
      consistent.map(({ l, i }) => ({
        hands: [
          hand('K432') & ~1,
          l[WEST] & ~(1 << SEVEN),
          northCard === undefined ? hand('AT98') : hand('AT98') & ~(1 << northCard),
          l[EAST],
        ],
        weight: weights[i],
      }));

    const best = extractOptimalPlan({ layouts: layouts(), start, target: 4 });
    const withTen = extractOptimalPlan({
      layouts: layouts(8),
      start: { ...start, trick: [0, SEVEN, 8], played: [0, SEVEN, 8] },
      target: 4,
    });
    const withAce = extractOptimalPlan({
      layouts: layouts(12),
      start: { ...start, trick: [0, SEVEN, 12], played: [0, SEVEN, 12] },
      target: 4,
    });

    expect(withAce.score).toBeCloseTo(best.score, 6); // the ace is optimal here
    expect(withTen.score).toBe(0); // the ten loses a trick → doomed outright

    const indices = [...game.possible];
    expect(
      game.applyRouteAnswer({
        version: game.routeVersion,
        route: { fromNorth: true, card: 12 as Card },
        played: { fromNorth: true, card: 8 as Card },
        reached: best.reached,
        forcedReached: withTen.reached,
        bestRate: best.score,
        playedRate: withTen.score,
        indices,
      }),
    ).toBe(true);
    expect(game.refutation).toBeNull(); // the deal fails on its own
  });

  // A genuine betrayal needs 0 < playedRate < bestRate on the RATIONAL belief.
  // Such a card has not been located yet: at this node the ten is always 0 and
  // the ace is always optimal. The branch stays covered by construction until a
  // real case is found with the engine.
});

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

  it('does not betray when the action already makes the target impossible', () => {
    const p = build();
    const game = new Game(p);
    const weights = weightsOf(p);
    const Q = 10;

    // State after South's 2 and West's Q: North to play.
    const start: ExtractStart = {
      leader: SOUTH,
      trick: [0, Q],
      tricksNS: 0,
      entries: Number.POSITIVE_INFINITY,
      played: [0, Q],
      tricks: [],
    };
    const layouts = p.layouts.map((l, i) => ({
      hands: [hand('K432') & ~1, l[WEST] & ~(1 << Q), hand('AT98'), l[EAST]],
      weight: weights[i],
    }));
    const best = extractOptimalPlan({ layouts, start, target: 4 });
    const withTen = extractOptimalPlan({
      layouts: layouts.map(({ hands, weight }) => ({
        hands: [hands[0], hands[1], hand('AT98') & ~(1 << 8), hands[3]],
        weight,
      })),
      start: { ...start, trick: [0, Q, 8], played: [0, Q, 8] },
      target: 4,
    });

    // The ten loses a trick, and with a four-trick target that is already fatal
    // in every layout: there is nothing left for a betrayal to reveal.
    expect(withTen.score).toBeLessThan(best.score);
    expect(withTen.score).toBe(0);

    const indices = [...game.possible];
    expect(
      game.applyRouteAnswer({
        version: game.routeVersion,
        route: { fromNorth: true, card: 12 as Card }, // the ace
        played: { fromNorth: true, card: 8 as Card }, // the ten
        reached: best.reached,
        forcedReached: withTen.reached,
        bestRate: best.score,
        playedRate: withTen.score,
        indices,
      }),
    ).toBe(true);
    expect(game.refutation).toBeNull();
  });

  it('betrays when the player route still wins somewhere but less often', () => {
    const p = build();
    const game = new Game(p);
    const weights = weightsOf(p);
    const SEVEN = 5;

    // State after South's 2 and West's small card: North to play. Here the ten
    // is optimal (705432) and the ace is worse (352716) — but the ace still wins
    // some layouts, so the deal must betray on one of them.
    const start: ExtractStart = {
      leader: SOUTH,
      trick: [0, SEVEN],
      tricksNS: 0,
      entries: Number.POSITIVE_INFINITY,
      played: [0, SEVEN],
      tricks: [],
    };
    const layouts = p.layouts.map((l, i) => ({
      hands: [hand('K432') & ~1, l[WEST] & ~(1 << SEVEN), hand('AT98'), l[EAST]],
      weight: weights[i],
    }));
    const best = extractOptimalPlan({ layouts, start, target: 4 });
    const withAce = extractOptimalPlan({
      layouts: layouts.map(({ hands, weight }) => ({
        hands: [hands[0], hands[1], hand('AT98') & ~(1 << 12), hands[3]],
        weight,
      })),
      start: { ...start, trick: [0, SEVEN, 12], played: [0, SEVEN, 12] },
      target: 4,
    });

    expect(withAce.score).toBeLessThan(best.score); // strictly worse ...
    expect(withAce.score).toBeGreaterThan(0); // ... but still winnable somewhere

    const indices = [...game.possible];
    expect(
      game.applyRouteAnswer({
        version: game.routeVersion,
        route: { fromNorth: true, card: 8 as Card }, // the ten
        played: { fromNorth: true, card: 12 as Card }, // the ace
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
});

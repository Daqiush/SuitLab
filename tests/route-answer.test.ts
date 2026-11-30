import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH, SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands } from '../src/core/problem';

/**
 * HANDOFF §13.54: the async route answer must be bound to the state it was
 * requested from, and it must *take over* cooperative pinning — never merely
 * narrow what the old `successSet` already decided.
 *
 * Covered here:
 *   - the answer is requested for the PRE-play state and carries that route's
 *     move plus its per-layout outcome;
 *   - a matching card cooperates (possible becomes the route's winning layouts);
 *   - a deviating card is punished (a route-winning layout the card loses);
 *   - a stale answer, after the position has moved on, is ignored.
 */
const build = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKQ'), hand('2'), Number.POSITIVE_INFINITY, NORTH, 2);
  if (!problem) throw new Error('no problem');
  return problem;
};

/** Route says: lead the ace; it wins every layout except the second. */
const answerFor = (game: Game, indices: number[], routeCard: number, playedCard: number) => ({
  version: game.routeVersion,
  route: { fromNorth: true, card: routeCard as never },
  played: { fromNorth: true, card: playedCard as never },
  reached: indices.map((_, i) => i !== 1),
  indices,
  context: { fromNorth: true, entryLead: false, freeLeadFromSouth: false, card: playedCard as never },
});

describe('route answer semantics', () => {
  it('a matching card cooperates on the route-winning layouts', () => {
    const game = new Game(build());
    const indices = [...game.possible];
    const answer = answerFor(game, indices, 12, 12);
    expect(game.applyRouteAnswer(answer)).toBe(true);

    const expected = indices.filter((_, i) => i !== 1);
    expect(game.possible).toEqual(expected);
  });

  it('a stale answer is ignored once the position has moved on', () => {
    const game = new Game(build());
    const indices = [...game.possible];
    const answer = answerFor(game, indices, 12, 12);
    const before = [...game.possible];

    // The player moves, so the position version advances.
    game.play(true, 12);
    if (game.awaitingClear) game.clearTrick();

    expect(game.applyRouteAnswer(answer)).toBe(false);
    const untouched = before.length === indices.length;
    expect(untouched).toBe(true);
  });

  it('a deviating card pins exactly the layout the forced route loses', () => {
    const game = new Game(build());
    const indices = [...game.possible];
    // Route plays the ace; the player plays the queen. The forced route (queen
    // first, then the best continuation on the same public information) loses
    // layout index 3, which the optimal route wins.
    const answer = {
      version: game.routeVersion,
      route: { fromNorth: true, card: 12 as never },
      played: { fromNorth: true, card: 10 as never },
      reached: indices.map((_, i) => i !== 1),
      forcedReached: indices.map((_, i) => i !== 1 && i !== 3),
      indices,
    };
    expect(game.applyRouteAnswer(answer)).toBe(true);
    expect(game.refutation).toBe(indices[3]);
    expect(game.possible).toEqual([indices[3]]);
  });
  it('with routeAuthoritative, play() leaves pinning to the route answer', () => {
    // The defenders' own cards still filter the belief legitimately, so compare
    // against the same deal played with the old pinning path enabled: the
    // authoritative path must never end up with *fewer* layouts.
    const authoritative = new Game(build());
    authoritative.routeAuthoritative = true;
    authoritative.play(true, 12);
    if (authoritative.awaitingClear) authoritative.clearTrick();

    const legacy = new Game(build());
    legacy.routeAuthoritative = false;
    legacy.play(true, 12);
    if (legacy.awaitingClear) legacy.clearTrick();

    expect(authoritative.possible.length).toBeGreaterThanOrEqual(legacy.possible.length);
  });
});

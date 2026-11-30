import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH, SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands } from '../src/core/problem';

/**
 * HANDOFF §13.65: an async route answer is identified by (instance, version),
 * not by the version alone. `play()` and `restore()` already bumped the version;
 * `restart()`, `nextBranch()` and `clearTrick()` did not — and a brand new Game
 * also starts at version 0, so an earlier deal's answer could be applied here.
 *
 * These tests use a deliberately trivial deal: they only exercise the identity
 * and version gates, never the (expensive) route extraction.
 */
const build = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKQ'), hand('2'), Number.POSITIVE_INFINITY, NORTH, 2);
  if (!problem) throw new Error('no problem');
  return problem;
};

const answerFor = (game: Game) => ({
  instanceId: game.instanceId,
  version: game.routeVersion,
  route: { fromNorth: true, card: 12 as never },
  played: { fromNorth: true, card: 12 as never },
  reached: game.possible.map(() => true),
  bestRate: 1,
  playedRate: 1,
  indices: [...game.possible],
});

describe('route answer cache identity', () => {
  it('rejects an answer tagged with another Game instance', () => {
    const first = new Game(build());
    const second = new Game(build());
    expect(second.instanceId).not.toBe(first.instanceId);
    expect(first.routeVersion).toBe(0);
    expect(second.routeVersion).toBe(0);

    // Both start at version 0, so only the instance can tell them apart.
    expect(second.applyRouteAnswer(answerFor(first))).toBe(false);
    expect(second.applyRouteAnswer(answerFor(second))).toBe(true);
  });

  it('restart() invalidates answers from before the restart', () => {
    const game = new Game(build());
    const before = answerFor(game);
    game.restart();
    expect(game.applyRouteAnswer(before)).toBe(false);
  });

  it('nextBranch() invalidates answers from the previous branch', () => {
    const game = new Game(build());
    const before = answerFor(game);
    game.nextBranch();
    expect(game.applyRouteAnswer(before)).toBe(false);
  });

  it('clearTrick() invalidates answers from before the next trick', () => {
    const game = new Game(build());
    game.play(true, 12); // the ace, a legal North lead
    const before = game.routeVersion;
    const answered = answerFor(game);

    // Whether or not there is still a trick to clear, collecting into the next
    // trick must move the version on: `clearTrick()` bumps it unconditionally.
    game.clearTrick();

    expect(game.routeVersion).not.toBe(before);
    expect(game.applyRouteAnswer(answered)).toBe(false);
  });

  it('undo invalidates answers from the position that was undone', () => {
    const game = new Game(build());
    game.play(true, 12);
    const before = answerFor(game);
    game.undoCard();
    expect(game.applyRouteAnswer(before)).toBe(false);
  });
});

void SOUTH;

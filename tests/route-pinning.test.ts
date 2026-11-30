import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { GameHost } from '../src/core/game-host';
import { problemFromHands } from '../src/core/problem';

/**
 * HANDOFF §13.52: pinning the deal towards the *verified optimal route*.
 *
 * `applyOptimalRoute(reached, indices)` keeps only the layouts that route wins.
 * It may only narrow, so an answer that lands after more cards are played can
 * never restore a layout that was already excluded.
 */
const problem = () => {
  Game.randomiseTiesByDefault = false;
  const p = problemFromHands(hand('AKQ'), hand('2'), Number.POSITIVE_INFINITY, NORTH, 2);
  if (!p) throw new Error('no problem');
  return p;
};

describe('route-based pinning', () => {
  it('narrows possible to the layouts the verified route wins', () => {
    const game = new Game(problem());
    const before = [...game.possible];
    expect(before.length).toBeGreaterThan(1);

    // "The route wins layout before[1] only."
    const reached = before.map((_, i) => i === 1);
    game.applyOptimalRoute(reached, before);

    expect(game.possible).toEqual([before[1]]);
  });

  it('never widens: a later answer cannot restore an excluded layout', () => {
    const game = new Game(problem());
    const before = [...game.possible];

    game.applyOptimalRoute(before.map((_, i) => i === 1), before);
    expect(game.possible).toEqual([before[1]]);

    // A stale/looser answer arrives afterwards and claims everything wins.
    game.applyOptimalRoute(before.map(() => true), before);
    expect(game.possible).toEqual([before[1]]);
  });

  it('is applied by the host from the cached route answer', () => {
    const p = problem();
    const game = new Game(p);
    const indices = [...game.possible];
    const host = new GameHost(p, undefined as never, () => ({
      reached: indices.map((_, i) => i === 1),
      indices,
    }));

    host.command({ type: 'clear' });
    expect(host.engine.possible).toEqual([indices[1]]);
  });
});

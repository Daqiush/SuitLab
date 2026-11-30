import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands } from '../src/core/problem';

/**
 * HANDOFF §13.66: `routeInput()` is what `main.ts` will send to the worker. It
 * must carry the cache identity (instanceId + version), the belief actually
 * possible, and the full public card history.
 */
const build = () => {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKQ'), hand('2'), Number.POSITIVE_INFINITY, NORTH, 2);
  if (!problem) throw new Error('no problem');
  return problem;
};

describe('Game.routeInput()', () => {
  it('carries the cache identity and the initial public position', () => {
    const game = new Game(build());
    const input = game.routeInput();

    expect(input.instanceId).toBe(game.instanceId);
    expect(input.version).toBe(game.routeVersion);
    expect(input.possible).toEqual(game.consistentLayouts());
    expect(input.north).toBe(hand('AKQ'));
    expect(input.south).toBe(hand('2'));
    expect(input.leader).toBe(NORTH);
    expect(input.trick).toEqual([]);
    expect(input.tricks).toEqual([]);
    expect(input.played).toEqual([]);
    expect(input.tricksNS).toBe(0);
  });

  it('reflects cards once they are played', () => {
    const game = new Game(build());
    const before = game.routeInput().version;
    game.play(true, 12); // North's ace

    const input = game.routeInput();
    expect(input.version).not.toBe(before); // the position moved on
    expect(input.played).toContain(12);
    expect((input.north & (1 << 12)) === 0).toBe(true); // the ace has left North
  });
});

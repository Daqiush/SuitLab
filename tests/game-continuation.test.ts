import { beforeAll, describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { GameHost } from '../src/core/game-host';
import { opponentLayouts, type Problem } from '../src/core/problem';

function problem(): Problem {
  const north = hand('A2');
  const south = hand('KQ3');
  const layouts = opponentLayouts(north, south);
  return {
    north, south, layouts,
    northEntries: 2,
    openingLeader: SOUTH,
    roundLimit: 3,
    target: 2,
    targetKind: 'safe',
    successRate: 1,
    layoutCount: layouts.length,
    ddValues: [],
  };
}

describe('continuation support', () => {
  beforeAll(() => { Game.randomiseTiesByDefault = false; });

  it('stops with the rational-layout warning without changing the verdict or cards', () => {
    const game = new Game(problem());
    const first = game.legalMoves()[0];
    game.play(first.fromNorth, first.card);
    const shown = [...game.trick];
    const deviation = game.deviation;

    expect(game.haltIfNoContinuation([], [])).toBe(true);
    expect(game.status).toBe('halted');
    expect(game.message).toBe('无合理分布。');
    expect(game.trick).toEqual(shown);
    expect(game.deviation).toBe(deviation);
    game.autoDefend();
    expect(game.trick).toEqual(shown);

    expect(game.undoCard()).toBe(true);
    expect(game.status).toBe('playing');
    expect(game.message).toBe('');
  });

  it('distinguishes no desired outcome from no rational layouts and restarts', () => {
    const host = new GameHost(problem());
    expect(host.engine.haltIfNoContinuation([0], [])).toBe(true);
    expect(host.view().status).toBe('halted');
    expect(host.view().message).toBe('分布无法继续题意。');
    expect(host.command({ type: 'restart' }).status).toBe('playing');
    expect(host.view().message).toBe('');
    expect(host.engine.haltIfNoContinuation([0], [0])).toBe(false);
    expect(host.view().status).toBe('playing');
  });
});

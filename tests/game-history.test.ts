import { beforeAll, describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { opponentLayouts, type Problem } from '../src/core/problem';

function smallProblem(): Problem {
  const north = hand('A2');
  const south = hand('KQ3');
  const layouts = opponentLayouts(north, south);
  return {
    north,
    south,
    northEntries: 2,
    openingLeader: SOUTH,
    roundLimit: 2,
    target: 2,
    targetKind: 'safe',
    successRate: 1,
    layoutCount: layouts.length,
    layouts,
    ddValues: [],
  };
}

describe('deal history', () => {
  beforeAll(() => {
    Game.randomiseTiesByDefault = false;
  });

  it('steps back over the last North/South card, East/West replies included', () => {
    const game = new Game(smallProblem());
    const before = {
      north: game.north,
      south: game.south,
      possible: [...game.possible],
      leader: game.leader,
    };

    const move = game.options()[0];
    game.play(move.fromNorth, move.card);
    expect(game.trick.length > 0 || game.tricksPlayed > 0).toBe(true);

    expect(game.undoCard()).toBe(true);
    expect(game.north).toBe(before.north);
    expect(game.south).toBe(before.south);
    expect(game.possible).toEqual(before.possible);
    expect(game.leader).toBe(before.leader);
    expect(game.trick).toEqual([]);
    expect(game.tricksNS).toBe(0);
    expect(game.tricksPlayed).toBe(0);
    expect(game.awaitingClear).toBe(false);
    expect(game.status).toBe('playing');
    expect(game.deviation).toBeNull();

    expect(game.undoCard()).toBe(false); // nothing left to undo
  });

  it('replays the same branch plan when restarting the current branch', () => {
    const game = new Game(smallProblem());
    const move = game.options()[0];
    game.play(move.fromNorth, move.card);
    if (game.awaitingClear) game.clearTrick();

    const plan = [...game.branchPlan];
    game.restart(plan);

    expect(game.branchPlan).toEqual(plan);
    expect(game.trick).toEqual([]);
    expect(game.tricksNS).toBe(0);
    expect(game.tricksPlayed).toBe(0);
    expect(game.possible.length).toBe(game.problem.layouts.length);
    expect(game.northEntries).toBe(game.problem.northEntries);
    expect(game.leader).toBe(game.problem.openingLeader);
    expect(game.undoCard()).toBe(false);
  });
});

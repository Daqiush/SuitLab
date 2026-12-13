import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH, type Hands } from '../src/core/dd';
import { Game } from '../src/core/game';
import { LineSolver } from '../src/core/line';
import type { Problem } from '../src/core/problem';

function deal(target = 4): Game {
  const layouts: Hands[] = [[hand('A2'), hand('76543'), hand('QJT9'), hand('K8')]];
  const problem: Problem = { north: hand('QJT9'), south: hand('A2'),
    northEntries: 1, openingLeader: SOUTH, target, targetKind: 'push',
    layouts, layoutCount: 1, roundLimit: 4, successRate: 1, ddValues: [4],
    line: new LineSolver(layouts, [1], target, 1, 'low', SOUTH) };
  const game = new Game(problem);
  game.dynamicDefence = true;
  game.routeAuthoritative = true;
  return game;
}

// Keep the actual legal deal fixed here; the test concerns collecting a trick,
// not which complete conditional route admits the chosen defensive card.
function observe(game: Game, card: number): void {
  const input = game.rationalInput();
  expect(game.applyDefensiveObservation({ instanceId: input.instanceId, version: input.version,
    indices: input.possible, allowed: input.possible.map(() => []), complete: false, card })).toBe(true);
}

function loseLastEntry(game: Game): void {
  game.play(true, 10); // paid North Q
  observe(game, 6); // East 8 ducks
  game.play(false, 0); // South 2
  observe(game, 1); // West 3; North Q wins
  expect(game.clearTrick()).toBe(true);
  game.play(true, 9); // North J
  observe(game, 11); // East K
  game.play(false, 12); // South A wins but is now void
  observe(game, 2); // West 4; no North entry remains
}

describe('collecting a trick that exhausts the last North entry', () => {
  it('retains all four cards and waits for collection before the failure verdict', () => {
    const game = deal();
    loseLastEntry(game);
    expect(game.tricksNS).toBe(2);
    expect(game.northEntries).toBe(0);
    expect(game.trick).toEqual([9, 11, 12, 2]);
    expect(game.awaitingClear).toBe(true);
    expect(game.status).toBe('playing');
    expect(game.legalMoves()).toEqual([]);
    expect(game.clearTrick()).toBe(true);
    expect(game.status).toBe('failed');
    expect(game.trick).toEqual([]);
  });

  it('restores the pre-trick decision on undo and resets pending failure on restart', () => {
    const game = deal();
    loseLastEntry(game);
    expect(game.undoCard()).toBe(true);
    expect(game.status).toBe('playing');
    expect(game.awaitingClear).toBe(false);
    expect(game.trick).toEqual([9, 11]);
    game.play(false, 12);
    observe(game, 2);
    expect(game.awaitingClear).toBe(true);
    game.restart();
    game.play(false, 0);
    observe(game, 1);
    game.play(true, 7); // North 9
    observe(game, 6);
    expect(game.clearTrick()).toBe(true);
    expect(game.status).toBe('playing');
  });

  it('succeeds if the target was already met when the remaining suit becomes inaccessible', () => {
    const game = deal(2);
    loseLastEntry(game);
    expect(game.tricksNS).toBe(2);
    expect(game.awaitingClear).toBe(true);
    expect(game.status).toBe('playing');
    expect(game.clearTrick()).toBe(true);
    expect(game.status).toBe('success');
  });
});

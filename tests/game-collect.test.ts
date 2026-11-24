import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands } from '../src/core/problem';

/**
 * A deal with no hidden cards left: every round is forced and known, so these
 * tests stay instant while still exercising the end-of-deal flow.
 */
function certainDeal(target: number): Game {
  const problem = problemFromHands(hand('AKQJT98'), hand('765432'), Infinity, NORTH, target);
  if (!problem) throw new Error('expected a certain deal');
  return new Game(problem);
}

function playOneTrick(game: Game): void {
  while (game.status === 'playing' && !game.awaitingClear) {
    const moves = game.legalMoves();
    if (moves.length === 0) break;
    game.play(moves[0].fromNorth, moves[0].card);
  }
}

describe('collecting the last trick', () => {
  it('keeps the target-reaching trick on the table until it is collected', () => {
    const game = certainDeal(1);
    playOneTrick(game);

    expect(game.tricksNS).toBe(1);
    expect(game.awaitingClear).toBe(true);
    expect(game.status).toBe('playing');
    expect(game.trick).toHaveLength(4);
    // No decision is offered while the finished trick waits.
    expect(game.legalMoves()).toHaveLength(0);
    expect(game.options()).toHaveLength(0);

    const before = game.trick.map((card) => card);
    expect(game.clearTrick()).toBe(true);
    expect(game.trick).toHaveLength(0);
    expect(game.status).toBe('success');
    expect(before).toHaveLength(4);
  });

  it('offers no move while a finished trick waits, whatever the target', () => {
    const game = certainDeal(3);
    playOneTrick(game);
    expect(game.awaitingClear).toBe(true);
    expect(game.legalMoves()).toHaveLength(0);
    expect(game.options()).toHaveLength(0);
    expect(game.view().bestWinRate).toBeGreaterThanOrEqual(0);
  });
});

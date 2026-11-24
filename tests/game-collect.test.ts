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

/** Play one trick, without collecting it. */
function playOneTrick(game: Game): void {
  while (game.status === 'playing' && !game.awaitingClear) {
    const moves = game.legalMoves();
    if (moves.length === 0) break;
    game.play(moves[0].fromNorth, moves[0].card);
  }
}

/** Play the deal out, collecting every finished trick. */
function playOut(game: Game): void {
  while (game.status === 'playing') {
    if (game.awaitingClear) {
      game.clearTrick();
      continue;
    }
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

    expect(game.clearTrick()).toBe(true);
    expect(game.trick).toHaveLength(0);
  });

  it('plays the whole suit out even after the target is reached', () => {
    const game = certainDeal(1);
    playOneTrick(game);
    game.clearTrick();

    // The target is already in the bag, but the deal goes on.
    expect(game.tricksNS).toBe(1);
    expect(game.status).toBe('playing');
    expect(game.legalMoves().length).toBeGreaterThan(0);

    playOut(game);
    expect(game.tricksNS).toBe(7); // every round was played
    expect(game.status).toBe('success');
  });

  it('gives the verdict only after the final trick is collected', () => {
    const game = certainDeal(7);
    playOut(game);

    expect(game.status).toBe('success');
    expect(game.trick).toHaveLength(0);
  });
});

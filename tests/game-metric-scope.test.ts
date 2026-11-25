import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands, type Problem } from '../src/core/problem';

/**
 * HANDOFF §13.17: the rate must score every layout with the one plan chosen in
 * the original situation — never re-optimise the layouts that observations have
 * excluded. Otherwise the number is diluted whenever the belief narrows, and it
 * falls even after a card the engine itself judges optimal.
 */
function playSouthFiveThenNorthDuck(): { game: Game; problem: Problem; start: number; after: number } {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKT83'), hand('5'), Infinity, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  const game = new Game(problem);
  const start = game.measureRate();

  game.play(false, 3); // South's only card, ♠5
  if (game.awaitingClear) game.clearTrick();
  game.play(true, 1); // North ducks West's ♠J with the ♠3
  if (game.awaitingClear) game.clearTrick();

  return { game, problem, start, after: game.measureRate() };
}

describe('当前最优 metric scope', () => {
  it('judges the duck optimal, so the drop is not about a mistake', () => {
    const { game } = playSouthFiveThenNorthDuck();
    // The engine records no deviation: it considered the duck tied-optimal.
    expect(game.deviation).toBeNull();
  });

  it.fails('keeps the problem rate after the tied-optimal duck', () => {
    const { start, after } = playSouthFiveThenNorthDuck();
    expect(after).toBeCloseTo(start, 12);
  });

  it('pins the current diluted value for the record', () => {
    const { start, after } = playSouthFiveThenNorthDuck();
    // Today the number is the conditional rate times the surviving belief's
    // weight share (≈0.316), so it falls on every belief narrowing.
    expect(after).toBeLessThan(start);
  });
});

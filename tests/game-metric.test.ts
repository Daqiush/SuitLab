import { beforeAll, describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands, type Problem } from '../src/core/problem';

function sampleProblem(): Problem {
  const problem = problemFromHands(hand('KT83'), hand('AJ74'), Infinity, SOUTH, 4);
  if (!problem) throw new Error('sample problem missing');
  return problem;
}

/**
 * The metric is the global rate of the exposed line: layouts the observations
 * have ruled out still count (as ideal play), so it starts at the problem rate
 * and only falls when the line played is worse than optimal.
 */
describe('当前最优 as the exposed line’s global rate', () => {
  beforeAll(() => {
    Game.randomiseTiesByDefault = false;
  });

  it(
    'starts at the problem rate',
    () => {
      const problem = sampleProblem();
      const game = new Game(problem);
      // Measured by the worker in the UI; here we call the same routine.
      expect(game.measureRate()).toBeCloseTo(problem.successRate, 10);
      expect(problem.successRate).toBeCloseTo(0.528261, 5);
    },
    120_000,
  );

  it(
    'keeps the problem rate after an optimal lead',
    () => {
      const problem = sampleProblem();
      const game = new Game(problem);
      const best = game.options().find((option) => option.optimal);
      if (!best) throw new Error('expected an optimal lead');
      game.play(best.fromNorth, best.card);
      if (game.awaitingClear) game.clearTrick();

      expect(game.measureRate()).toBeCloseTo(problem.successRate, 6);
    },
    120_000,
  );

  it(
    'falls below the problem rate after a suboptimal lead, and keeps the ruled-out layouts counted',
    () => {
      const problem = sampleProblem();
      const game = new Game(problem);
      game.applyMeasuredRate(problem.successRate);
      const bad = game.options().find((option) => !option.optimal);
      if (!bad) throw new Error('expected a suboptimal lead');
      game.play(bad.fromNorth, bad.card);
      if (game.awaitingClear) game.clearTrick();

      const rate = game.measureRate();
      expect(rate).toBeLessThan(problem.successRate - 1e-9);
      // The metric is the exposed line's own rate over every layout, so after
      // the bad seven it is exactly that card's rate (0.423913).
      expect(rate).toBeCloseTo(0.423913, 5);
      expect(rate).toBeLessThanOrEqual(1);

      // Applying it records the slip for the red mid-deal line.
      game.applyMeasuredRate(rate);
      expect(game.deviation).not.toBeNull();
      expect(game.deviation!.rate).toBeCloseTo(rate, 12);
      expect(game.deviation!.bestRate).toBeCloseTo(problem.successRate, 12);
      expect(game.view().bestWinRate).toBeCloseTo(rate, 12);
    },
    120_000,
  );

  it(
    'never rises as more cards are committed',
    () => {
      const problem = sampleProblem();
      const game = new Game(problem);
      game.applyMeasuredRate(problem.successRate);

      let previous = problem.successRate;
      for (let step = 0; step < 6 && game.status === 'playing'; step++) {
        const options = game.options();
        if (options.length === 0) break;
        game.play(options[0].fromNorth, options[0].card);
        if (game.awaitingClear) game.clearTrick();

        const rate = game.measureRate();
        expect(rate).toBeLessThanOrEqual(previous + 1e-9);
        expect(rate).toBeLessThanOrEqual(problem.successRate + 1e-9);
        previous = rate;
      }
    },
    240_000,
  );
});

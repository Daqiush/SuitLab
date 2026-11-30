import { beforeAll, describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands, type Problem } from '../src/core/problem';

/** KT83 opposite AJ74 has known opening rates: A and 4 = 52.83%, the 7 = 42.39%. */
function sampleProblem(): Problem {
  const problem = problemFromHands(hand('KT83'), hand('AJ74'), Infinity, SOUTH, 4);
  if (!problem) throw new Error('sample problem missing');
  return problem;
}

/**
 * The engine may still steer the deal through favourable or unfavourable
 * layouts, but 当前最优 and 可能分布 must behave as if they knew nothing about
 * that: they may only shrink when a played card proves a layout impossible.
 */
describe('statistics ignore the engine’s private steering', () => {
  beforeAll(() => {
    Game.randomiseTiesByDefault = false;
  });

  it('reports a legality-only belief that no slip can collapse', () => {
    const game = new Game(sampleProblem());
    const start = game.view().possibleLayouts;
    expect(start).toBe(game.problem.layouts.length);

    const bad = game.options().find((option) => !option.optimal);
    expect(bad).toBeDefined();
    if (!bad) throw new Error('expected a suboptimal opening lead');
    game.play(bad.fromNorth, bad.card);
    if (game.awaitingClear) game.clearTrick();

    const view = game.view();
    expect(view.possibleLayouts).toBe(game.consistent.length);
    expect(view.possibleLayouts).toBeGreaterThan(0);
    // The scripted belief shrank (or was pinned); the reported one did not.
    expect(view.possibleLayouts).toBeGreaterThanOrEqual(game.possible.length);
    expect(view.possibleLayouts).toBeGreaterThan(game.possible.length);

    // The displayed metric is the opening-weight mistake ledger; options()
    // instead rates the next decision on the now narrower visible belief.
    expect(view.bestWinRate).toBeCloseTo(bad.winRate, 12);
    expect(view.bestWinRate).toBeLessThan(game.problem.successRate);
    expect(game.deviation).toBeNull();
    game.applyMeasuredRate(view.bestWinRate);
    expect(game.deviation).not.toBeNull();
    expect(game.deviation!.rate).toBeLessThan(game.deviation!.bestRate);
  });

  it('keeps both metrics defined after an optimal card too', () => {
    const game = new Game(sampleProblem());
    const best = game.options().find((option) => option.optimal);
    if (!best) throw new Error('expected an optimal opening lead');
    game.play(best.fromNorth, best.card);
    if (game.awaitingClear) game.clearTrick();

    const view = game.view();
    expect(view.possibleLayouts).toBe(game.consistent.length);
    expect(view.possibleLayouts).toBeGreaterThan(0);
    expect(view.bestWinRate).toBeGreaterThan(0);
    expect(view.bestWinRate).toBeLessThanOrEqual(1);
  });
});

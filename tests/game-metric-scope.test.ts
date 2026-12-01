import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands, type Problem } from '../src/core/problem';

/**
 * HANDOFF §13.19: 当前最优 is a cumulative mistake-deduction ledger —
 * `Q ← Q × chosen / best` on the belief in play. It must not fall just
 * because layouts were excluded, and an optimal card must deduct nothing.
 */
function freshGame(): { game: Game; problem: Problem } {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKT83'), hand('5'), Infinity, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  return { game: new Game(problem), problem };
}

describe('失误扣减账本（AKT83 | 5，目标 4）', () => {
  it('纯排除不扣：防守与收牌都不改变账本', () => {
    const { game, problem } = freshGame();
    const start = game.measureRate();
    expect(start).toBeCloseTo(problem.successRate, 12);

    game.play(false, 3); // ♠5 — the opening is optimal
    if (game.awaitingClear) game.clearTrick();

    expect(game.measureRate()).toBeCloseTo(start, 12);
  });

  it('次优牌使已排除部分与未排除部分同比例下降', () => {
    const { game, problem } = freshGame();
    game.play(false, 3); // ♠5; defence observation removes some layouts
    if (game.awaitingClear) game.clearTrick();
    expect(game.consistent.length).toBeLessThan(problem.layouts.length);
    const before = game.measureRate();
    const best = game.bestRate();
    const bad = game.options().find((option) => option.winRate > 0 && option.winRate < best - 1e-9);
    expect(bad).toBeDefined();
    const chosen = bad!.winRate;
    expect(chosen).toBeGreaterThan(0);
    expect(chosen).toBeLessThan(best);
    game.play(bad!.fromNorth, bad!.card);
    expect(game.measureRate()).toBeCloseTo(before * chosen / best, 10);
  });

  it('旧路线测量不能覆盖新账本或误判红线', () => {
    const { game, problem } = freshGame();
    game.applyMeasuredRate(problem.successRate);
    game.play(false, 3);
    if (game.awaitingClear) game.clearTrick();
    const best = game.bestRate();
    const bad = game.options().find((option) => option.winRate > 0 && option.winRate < best - 1e-9);
    expect(bad).toBeDefined();
    game.play(bad!.fromNorth, bad!.card);
    const ledger = game.measureRate();
    game.applyMeasuredRate(problem.successRate); // a stale legacy worker reply
    expect(game.measuredRate).toBeCloseTo(ledger, 10);
    expect(game.deviation?.rate).toBeCloseTo(ledger, 10);
  });

  it('账本不低于 0', () => {
    const { game } = freshGame();
    // Burn through every North card; the ledger may bottom out but never goes negative.
    let guard = 0;
    while (game.status === 'playing' && guard++ < 40) {
      if (game.awaitingClear) {
        game.clearTrick();
        continue;
      }
      const worst = game.options().sort((a, b) => a.winRate - b.winRate)[0];
      if (!worst) break;
      game.play(worst.fromNorth, worst.card);
    }
    expect(game.measureRate()).toBeGreaterThanOrEqual(0);
  });
});

  it('回退一张牌时账本跟着回退', () => {
    const { game } = freshGame();
    game.play(false, 3); // ♠5
    if (game.awaitingClear) game.clearTrick();
    const before = game.measureRate();

    game.play(true, 8); // ♠T, strictly worse than ♠3/♠K/♠A
    if (game.awaitingClear) game.clearTrick();

    expect(game.undoCard()).toBe(true);
    if (game.awaitingClear) game.clearTrick();
    expect(game.measureRate()).toBeCloseTo(before, 12);
  });

  it('options() 冷调用与预热后给出相同费率（§13.18 回归）', () => {
    // The original defect only appears when several Games share one problem —
    // i.e. one warmed solver memo — so the problem is deliberately shared here.
    Game.randomiseTiesByDefault = false;
    const shared = problemFromHands(hand('AKT83'), hand('5'), Infinity, SOUTH, 4);
    if (!shared) throw new Error('no problem');
    const build = () => {
      const g = new Game(shared);
      g.play(false, 3);
      if (g.awaitingClear) g.clearTrick();
      return g;
    };

    const cold = build().options().map((o) => [o.card, o.winRate] as const);
    const warmGame = build();
    warmGame.bestRate();
    const warm = warmGame.options().map((o) => [o.card, o.winRate] as const);
    const alsoCold = build().options().map((o) => [o.card, o.winRate] as const);

    expect(warm).toEqual(cold);
    expect(alsoCold).toEqual(cold);
  });

import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands, type Problem } from '../src/core/problem';

/**
 * HANDOFF §13.17: the four ideas live at different scopes and must not be
 * conflated.
 *
 *  (a) local optimum   — is this card optimal under the belief at this node?
 *  (b) global route    — does some *opening* optimal plan also play it here?
 *  (c) fixed-route rate — Σ_D p(D)·1[v_π(D) ≥ target] for one complete π.
 *
 * On AKT83 | 5 (target 4) the duck is (a) but not (b), so the fixed-route rate
 * is *supposed* to fall: forcing it lowers the opening optimum.
 */
function afterSouthFive(): { game: Game; problem: Problem } {
  Game.randomiseTiesByDefault = false;
  const problem = problemFromHands(hand('AKT83'), hand('5'), Infinity, SOUTH, 4);
  if (!problem) throw new Error('no problem');
  const game = new Game(problem);
  game.play(false, 3); // South's only card, ♠5
  if (game.awaitingClear) game.clearTrick();
  game.bestRate(); // warm the frontier memo; see the cold-call test below
  return { game, problem };
}

describe('两种「最优」的范围不同（AKT83 | 5，目标 4）', () => {
  it.fails('(a) 北3 is tied-optimal under the belief at this node (known bug)', () => {
    const { game } = afterSouthFive();
    const options = game.options();
    const three = options.find((o) => o.fromNorth && o.card === 1);
    expect(three).toBeDefined();
    expect(three!.optimal).toBe(true);

    const best = Math.max(...options.map((o) => o.winRate));
    expect(three!.winRate).toBeCloseTo(best, 12); // tied with ♠K and ♠A
  });

  it.fails('(a2) options() reports the same flags on a cold call (known bug)', () => {
    Game.randomiseTiesByDefault = false;
    const problem = problemFromHands(hand('AKT83'), hand('5'), Infinity, SOUTH, 4);
    if (!problem) throw new Error('no problem');
    const game = new Game(problem);
    game.play(false, 3);
    if (game.awaitingClear) game.clearTrick();
    const three = game.options().find((o) => o.fromNorth && o.card === 1);
    expect(three!.optimal).toBe(true); // cold it wrongly reports ♠8/♠T as optimal
  });

  it('(b) no opening-optimal plan plays 北3, so the fixed-route rate must fall', () => {
    const { game, problem } = afterSouthFive();
    const before = game.measureRate();
    expect(before).toBeCloseTo(problem.successRate, 12);

    game.play(true, 1); // ♠3 after West showed the jack
    if (game.awaitingClear) game.clearTrick();
    const after = game.measureRate();

    // Forcing this card on the ♠J branch lowers the opening optimum: the drop is
    // the fixed-route rate doing its job, not a judgement mistake.
    expect(after).toBeLessThan(before);
  });

  it('(c) the drop is not recorded as a deviation', () => {
    const { game } = afterSouthFive();
    expect(game.deviation).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { LineSolver, layoutWeights, type LineState } from '../src/core/line';
import { opponentLayouts } from '../src/core/problem';

/**
 * The game judges a move with `successSet`, while the header shows
 * `probability()` / `openingMoves()`. They must score the very same optimal
 * policy, otherwise the trainer contradicts itself.
 */
describe('line solver consistency', () => {
  const north = hand('KT83');
  const south = hand('AJ74');
  const layouts = opponentLayouts(north, south);
  const weights = layoutWeights(north, south, layouts);
  const solver = new LineSolver(layouts, weights, 4, Infinity, 'low', SOUTH);
  const belief = layouts.map((_, index) => index);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const root: LineState = {
    south,
    north,
    westPlayed: 0,
    eastPlayed: 0,
    leader: SOUTH,
    trick: [],
    entries: Infinity,
    tricksNS: 0,
  };
  const massOf = (indices: readonly number[]): number =>
    indices.reduce((sum, index) => sum + weights[index], 0) / total;

  it('scores the root success set exactly like probability()', () => {
    const wins = solver.successSet(belief, root);
    expect(massOf(wins)).toBeCloseTo(solver.probability(), 10);
    expect(massOf(wins)).toBeCloseTo(0.528261, 5);
  });

  it('scores a suboptimal lead exactly like openingMoves()', () => {
    const badLead = 5; // the 7 of the suit
    const fromOpening = solver.openingMoves().find((move) => move.card === badLead);
    expect(fromOpening).toBeDefined();

    const afterBadLead: LineState = { ...root, south: south & ~(1 << badLead), trick: [badLead] };
    const wins = solver.successSet(belief, afterBadLead);

    expect(massOf(wins)).toBeCloseTo(fromOpening!.probability, 10);
    expect(massOf(wins)).toBeCloseTo(0.423913, 5);
  });
});

import { describe, expect, it } from 'vitest';
import { Card, hand } from '../src/core/cards';
import { NORTH, SOUTH } from '../src/core/dd';
import { LineSolver, layoutWeights, type ForcedStep, type LineState } from '../src/core/line';
import { opponentLayouts } from '../src/core/problem';

const north = hand('KT83');
const south = hand('AJ74');
const layouts = opponentLayouts(north, south);
const weights = layoutWeights(north, south, layouts);
const solver = new LineSolver(layouts, weights, 4, Infinity, 'low', SOUTH);

const root: LineState = {
  south,
  north,
  westPlayed: 0,
  eastPlayed: 0,
  leader: SOUTH,
  trick: [],
  entries: Infinity,
  tricksNS: 0,
  tricksPlayed: 0,
};

const at = (fromNorth: boolean, card: Card): ForcedStep => ({
  signature: solver.visibleSignature(root),
  fromNorth,
  card,
  classMembers: [],
});

describe('rateAlongPath', () => {
  it('equals the problem rate when nothing is forced', () => {
    expect(solver.rateAlongPath([])).toBeCloseTo(solver.probability(), 12);
  });

  it('keeps the rate after an optimal card', () => {
    expect(solver.rateAlongPath([at(false, 12 as Card)])).toBeCloseTo(solver.probability(), 12);
  });

  it('drops to the played card’s own rate after a suboptimal card', () => {
    const seven = 5 as Card;
    const fromOpening = solver.openingMoves().find((move) => move.card === seven);
    expect(fromOpening).toBeDefined();
    expect(solver.rateAlongPath([at(false, seven)])).toBeCloseTo(fromOpening!.probability, 12);
    expect(solver.rateAlongPath([at(false, seven)])).toBeLessThan(solver.probability());
  });

  it('ignores a step whose visible signature is not the current one', () => {
    const elsewhere: ForcedStep[] = [
      { signature: 'nonsense|0|x|||0|0||', fromNorth: false, card: 5 as Card, classMembers: [] },
    ];
    expect(solver.rateAlongPath(elsewhere)).toBeCloseTo(solver.probability(), 12);
  });

  it('never beats the optimal rate, whichever card is forced', () => {
    for (const move of solver.openingMoves()) {
      const rate = solver.rateAlongPath([at(move.fromNorth, move.card)]);
      expect(rate).toBeLessThanOrEqual(solver.probability() + 1e-12);
      expect(rate).toBeCloseTo(move.probability, 12);
    }
  });
});

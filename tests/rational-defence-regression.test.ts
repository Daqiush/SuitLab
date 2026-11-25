import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH, WEST } from '../src/core/dd';
import { LineSolver, layoutWeights, type LineState } from '../src/core/line';
import { opponentLayouts } from '../src/core/problem';

describe('computed action rates', () => {
  it('AQJT987 | 65: the solver recovers the distinct best rates for seven and six tricks', () => {
    const north = hand('AQJT987');
    const south = hand('65');
    const layouts = opponentLayouts(north, south);
    const weights = layoutWeights(north, south, layouts);
    const seven = new LineSolver(layouts, weights, 7, 0);
    const six = new LineSolver(layouts, weights, 6, 0);

    expect(seven.probability()).toBeCloseTo(0.452174, 5);
    expect(six.probability()).toBeCloseTo(0.531304, 5);
    expect(six.probability()).toBeGreaterThan(seven.probability());
  }, 300_000);

  it('AKT83 | 52: after South leads 2 and West plays 7, T beats 8 for four tricks', () => {
    const north = hand('AKT83');
    const south = hand('52');
    const layouts = opponentLayouts(north, south);
    const solver = new LineSolver(layouts, layoutWeights(north, south, layouts), 4, Infinity);
    const belief = layouts.flatMap((layout, index) => layout[WEST] & hand('7') ? [index] : []);
    const before: LineState = {
      north,
      south: hand('5'),
      westPlayed: hand('7'),
      eastPlayed: 0,
      leader: SOUTH,
      trick: [0, 5],
      entries: Infinity,
      tricksNS: 0,
      tricksPlayed: 0,
    };
    const after = (card: number): LineState => ({
      ...before,
      north: north & ~(1 << card),
      trick: [...before.trick, card],
    });
    const eightRate = solver.probabilityFor(belief, after(6));
    const tenRate = solver.probabilityFor(belief, after(8));

    expect(tenRate).toBeGreaterThan(eightRate);
    expect(tenRate).toBeCloseTo(solver.probabilityFor(belief, before), 12);
  }, 300_000);
});

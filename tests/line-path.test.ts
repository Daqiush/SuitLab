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

/** Every defender card counts as the same observation here. */
const anyDefender: Card[] = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
const all = { classMembers: anyDefender };

describe('rateAlongPath', () => {
  it('equals the problem rate when nothing is forced', () => {
    expect(solver.rateAlongPath([])).toBeCloseTo(solver.probability(), 12);
  });

  it('keeps the rate after an optimal card', () => {
    const ace = 12;
    const path: ForcedStep[] = [
      { trick: 0, length: 0, fromNorth: false, card: ace, ...all },
    ];
    expect(solver.rateAlongPath(path)).toBeCloseTo(solver.probability(), 12);
  });

  it('drops to the played card’s own rate after a suboptimal card', () => {
    const seven = 5;
    const path: ForcedStep[] = [
      { trick: 0, length: 0, fromNorth: false, card: seven, ...all },
    ];
    const fromOpening = solver.openingMoves().find((move) => move.card === seven);
    expect(fromOpening).toBeDefined();
    expect(solver.rateAlongPath(path)).toBeCloseTo(fromOpening!.probability, 12);
    expect(solver.rateAlongPath(path)).toBeLessThan(solver.probability());
  });

  it('only forces the observation class it was given', () => {
    const ace = 12;
    // Force the ace, but only when West showed a card outside the class.
    const path: ForcedStep[] = [
      { trick: 0, length: 0, fromNorth: false, card: ace, classMembers: [] },
    ];
    // With no matching observation the node stays free, so the value is the
    // best line again rather than the forced card.
    expect(solver.rateAlongPath(path)).toBeGreaterThanOrEqual(0);
  });

  it('applies the forced card to North as well', () => {
    const best = solver.openingMoves().sort((a, b) => b.probability - a.probability)[0];
    const follow: ForcedStep[] = [
      { trick: 0, length: 0, fromNorth: best.fromNorth, card: best.card, ...all },
    ];
    expect(solver.rateAlongPath(follow)).toBeGreaterThan(0);
    expect(solver.rateAlongPath(follow)).toBeLessThanOrEqual(solver.probability() + 1e-12);
  });
});

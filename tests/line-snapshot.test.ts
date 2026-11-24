import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { LineSolver, layoutWeights, type LineState } from '../src/core/line';
import { opponentLayouts, problemFromHands, problemFromPayload, problemToPayload } from '../src/core/problem';

describe('LineSolver snapshots', () => {
  it('round-trips pre-warmed exact frontiers through structured clone', () => {
    const north = hand('AKT82');
    const south = hand('64');
    const layouts = opponentLayouts(north, south);
    const weights = layoutWeights(north, south, layouts);
    const solver = new LineSolver(layouts, weights, 4, Infinity, 'low', SOUTH);
    const belief = layouts.map((_, index) => index);
    const leadFour = 2;
    const state: LineState = {
      south: south & ~(1 << leadFour),
      north,
      westPlayed: 0,
      eastPlayed: 0,
      leader: SOUTH,
      trick: [leadFour],
      entries: Infinity,
      tricksNS: 0,
    };

    const probability = solver.probability();
    const openingMoves = solver.openingMoves();
    const continuation = solver.probabilityFor(belief, state);
    const cloned = structuredClone(solver.snapshot());
    const restored = LineSolver.fromSnapshot(cloned);

    expect(cloned.frontierMemo.length).toBeGreaterThan(0);
    expect(restored.probability()).toBe(probability);
    expect(restored.openingMoves()).toEqual(openingMoves);
    expect(restored.probabilityFor(belief, state)).toBe(continuation);
  });

  it('round-trips a problem payload without a class instance', () => {
    const problem = problemFromHands(hand('AT98'), hand('K432'), Infinity, SOUTH, 4);
    expect(problem).not.toBeNull();

    const payload = structuredClone(problemToPayload(problem!));
    const restored = problemFromPayload(payload);

    expect(payload).not.toHaveProperty('line');
    expect(restored.successRate).toBe(problem!.successRate);
    expect(restored.line).toBeInstanceOf(LineSolver);
    expect(restored.line!.openingMoves()).toEqual(problem!.line!.openingMoves());
  });
});

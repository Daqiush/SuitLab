import { expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { LineSolver, type LineState } from '../src/core/line';
import { opponentLayouts } from '../src/core/problem';

it('keeps distinct eight-layout beliefs in distinct memo entries', () => {
  const north = hand('AKT83');
  const south = hand('5');
  const layouts = opponentLayouts(north, south);
  const solver = LineSolver.fromHands(north, south, layouts, Infinity, 4);
  const state: LineState = {
    north,
    south,
    westPlayed: 0,
    eastPlayed: 0,
    leader: SOUTH,
    trick: [],
    entries: Infinity,
    tricksNS: 0,
  };
  const keyOf = (solver as unknown as {
    key: (belief: readonly number[], state: LineState) => string;
  }).key.bind(solver);

  expect(keyOf([13, 14, 15, 16, 17, 18, 19, 20], state)).not.toBe(
    keyOf([13, 14, 15, 16, 17, 18, 19, 21], state),
  );
});

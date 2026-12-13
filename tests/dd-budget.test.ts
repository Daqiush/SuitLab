import { expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { DoubleDummySolver, NORTH } from '../src/core/dd';

it('can interrupt a fully known endgame from inside the recursive solver', () => {
  const solver = new DoubleDummySolver(Infinity, () => { throw new Error('search budget'); });
  expect(() => solver.solve({ hands: [0, hand('K842'), hand('AQJ763'), hand('T95')],
    leader: NORTH, northEntries: Infinity })).toThrow('search budget');
});

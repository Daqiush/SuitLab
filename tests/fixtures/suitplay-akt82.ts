import { countOf, hand } from '../../src/core/cards';
import { WEST } from '../../src/core/dd';
import { opponentLayouts } from '../../src/core/problem';

/** User-supplied AKT82|64 screenshot, West honours/9, x count, A/B tricks. */
const rows: [string, number, number, number][] = [
  ['QJ9', 0, 5, 5], ['QJ', 1, 5, 4], ['QJ9', 1, 4, 4], ['QJ', 2, 4, 3],
  ['QJ', 0, 4, 4], ['Q9', 1, 4, 4], ['Q9', 0, 4, 4], ['Q', 2, 4, 4],
  ['J9', 1, 4, 4], ['J9', 0, 4, 4], ['J', 2, 4, 4], ['9', 2, 4, 3],
  ['', 3, 4, 3], ['QJ9', 3, 3, 3], ['QJ9', 2, 3, 3], ['QJ', 3, 3, 2],
  ['Q9', 2, 3, 4], ['Q', 3, 3, 3], ['Q', 1, 3, 3], ['J9', 2, 3, 4],
  ['J', 3, 3, 3], ['J', 1, 3, 3], ['9', 3, 3, 3], ['9', 1, 3, 3],
  ['', 2, 3, 3], ['Q9', 3, 2, 3], ['Q', 0, 2, 2], ['J9', 3, 2, 3],
  ['J', 0, 2, 2], ['9', 0, 2, 2], ['', 1, 2, 2], ['', 0, 2, 2],
];

export function akt82ReferenceTable() {
  const layouts = opponentLayouts(hand('AKT82'), hand('64'));
  const values = layouts.map((layout) => {
    const entry = rows.find(([honours, spots]) =>
      hand(honours) === (layout[WEST] & hand('QJ9')) &&
      spots === countOf(layout[WEST] & hand('753')));
    if (!entry) throw new Error('missing external table row');
    return [entry[2], entry[3]];
  });
  return { layouts, rows: [0, 1].map((col) => Int8Array.from(values.map((r) => r[col]))) };
}

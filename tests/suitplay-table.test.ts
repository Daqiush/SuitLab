import { describe, expect, it } from 'vitest';
import { hand, handText } from '../src/core/cards';
import { SOUTH, WEST, type Hands } from '../src/core/dd';
import { opponentLayouts } from '../src/core/problem';
import { layoutWeights } from '../src/core/line';
import { suitplayTable } from '../src/core/suitplay-table';
import { at98ReferenceTable } from './fixtures/suitplay-at98';
import { akt82ReferenceTable } from './fixtures/suitplay-akt82';

describe('SuitPlay-style rank-normalised result table', () => {
  it('computes all six screenshot routes, with identical tricks on every physical distribution', () => {
    const { layouts, rows } = at98ReferenceTable();
    const result = suitplayTable(layouts,
      layoutWeights(hand('AT98'), hand('K432'), layouts), SOUTH, Infinity);
    expect(result.complete).toBe(true);
    expect(result.rows.map((row) => row.join(',')).sort())
      .toEqual(rows.map((row) => row.join(',')).sort());
  });
  it('also reproduces both AKT82|64 screenshot routes on all 64 physical distributions', () => {
    const { layouts, rows } = akt82ReferenceTable();
    const result = suitplayTable(layouts,
      layoutWeights(hand('AKT82'), hand('64'), layouts), SOUTH, Infinity);
    expect(result.complete).toBe(true);
    expect(result.rows.map((row) => row.join(',')).sort())
      .toEqual(rows.map((row) => row.join(',')).sort());
  });
  it.each([
    ['AT98', 'K432', Infinity, '765'],
    ['AKT82', '64', Infinity, '753'],
    ['AKT83', '52', Infinity, '764'],
    ['KT83', 'AJ74', Infinity, '9652'],
    ['AQJT987', '65', 0, '432'],
  ] as const)('reproduces the supplied x group for %s|%s', (n, s, entries, expected) => {
    const layouts = opponentLayouts(hand(n), hand(s));
    const result = suitplayTable(layouts, layoutWeights(hand(n), hand(s), layouts), SOUTH, entries,
      { maxMemoStates: 500_000, maxWitnessNodes: 1_000_000, maxMillis: 20_000 });
    expect(result.complete).toBe(true);
    const mask = hand(expected);
    const first = Math.log2(mask & -mask);
    expect(result.classes.get(first)?.split(',').map((c) => handText(1 << Number(c))).join(''))
      .toBe(expected);
    // Table rows are numeric, symmetric under renaming ranks inside one
    // consecutive defender run, and cover the original physical layouts.
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows.every((row) => row.length === layouts.length)).toBe(true);
  }, 30_000);

  it('preserves information about run counts while removing arbitrary Q/J identity', () => {
    const layouts = opponentLayouts(hand('AT98'), hand('K432'));
    const result = suitplayTable(layouts, layouts.map(() => 1), SOUTH, Infinity);
    expect(result.complete).toBe(true);
    const q = layouts.findIndex((h) => h[WEST] === hand('Q'));
    const j = layouts.findIndex((h) => h[WEST] === hand('J'));
    const qj = layouts.findIndex((h) => h[WEST] === hand('QJ'));
    expect(result.rows.every((row) => row[q] === row[j])).toBe(true);
    expect(result.rows.some((row) => row[q] !== row[qj])).toBe(true);
  });

  it('keeps named ranks when the full table cannot be completed', () => {
    const layouts: Hands[] = opponentLayouts(hand('AT98'), hand('K432'));
    const result = suitplayTable(layouts, layouts.map(() => 1), SOUTH, Infinity,
      { maxMemoStates: 1, maxWitnessNodes: 1000, maxMillis: 1000 });
    expect(result.complete).toBe(false);
    expect(result.rows).toEqual([]);
    expect(result.classes.get(3)).toBe('3');
  });
});

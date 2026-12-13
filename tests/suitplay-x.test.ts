import { describe, expect, it } from 'vitest';
import { cardsOf, hand } from '../src/core/cards';
import { WEST, type Hands } from '../src/core/dd';
import { opponentLayouts } from '../src/core/problem';
import { suitplayXClasses, suitplayXCutoff } from '../src/core/suitplay-x';
import { at98ReferenceTable as referenceTable } from './fixtures/suitplay-at98';

describe('SuitPlay x cutoff from complete trick-result rows', () => {
  it('reproduces x=765 from all six externally supplied AT98|K432 lines', () => {
    const { layouts, rows } = referenceTable();
    expect(suitplayXCutoff(layouts, rows)).toBe(6); // print ranks below 8 as x
    const groups = suitplayXClasses(layouts, rows);
    expect(groups.get(5)).toBe('5,4,3');
    expect(groups.get(9)).toBe('9');
    expect(groups.get(10)).toBe('10');
  });

  it('keeps a lower rank named when a second line differs in tricks but not success', () => {
    const { layouts, rows } = referenceTable();
    const distinguishesSeven = Int8Array.from(layouts.map((layout) =>
      layout[WEST] & hand('7') ? 4 : 3));
    // Both values reach three tricks; a success-only comparison loses this distinction.
    expect(suitplayXCutoff(layouts, [...rows, distinguishesSeven])).toBe(5);
    expect(suitplayXClasses(layouts, [...rows, distinguishesSeven]).get(5)).toBe('5');
    expect(suitplayXClasses(layouts, [...rows, distinguishesSeven]).get(4)).toBe('4,3');
  });

  it('produces one low prefix, not several disjoint low-card classes', () => {
    const layouts = opponentLayouts(hand('AKQJT'), hand('98'));
    const rows = [Int8Array.from(layouts.map((layout) =>
      layout[WEST] & hand('4') ? 4 : 3))];
    const groups = suitplayXClasses(layouts, rows);
    expect(groups.get(0)).toBe('1,0');
    expect(groups.get(1)).toBe('1,0');
    for (const card of cardsOf(hand('7654'))) expect(groups.get(card)).toBe(String(card));
  });

  it('never prints T as x even if all rows are constant', () => {
    const layouts = opponentLayouts(hand('AQJ763'), hand('95'));
    const groups = suitplayXClasses(layouts, [new Int8Array(layouts.length).fill(4)]);
    expect(groups.get(8)).toBe('8');
    expect(groups.get(0)).toBe('6,2,0');
  });

  it('conservatively keeps named cards if rows or canonical layouts are missing', () => {
    const { layouts, rows } = referenceTable();
    expect(suitplayXClasses(layouts, []).get(5)).toBe('5');
    const partial: Hands[] = [layouts.find((l) => l[WEST] === hand('7'))!];
    expect(suitplayXClasses(partial, [Int8Array.of(4)]).get(5)).toBe('5');
    expect(() => suitplayXCutoff(layouts, [rows[0].slice(1)]))
      .toThrow('result row');
  });
});

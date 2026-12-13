import { describe, expect, it } from 'vitest';
import { countOf, hand } from '../src/core/cards';
import { NORTH, SOUTH, type Hands } from '../src/core/dd';
import { opponentLayouts } from '../src/core/problem';
import { LineSolver } from '../src/core/line';
import { legalLayoutsAt, proveMechanicalContinuation, provenTrivialDefence,
  type TrivialityPosition } from '../src/core/triviality';

const ample = { maxNodes: 100_000, maxMillis: 2_000 };
function position(north: string, south: string, leader = SOUTH,
  trick: (number | null)[] = [3]): TrivialityPosition {
  return { north: hand(north), south: hand(south), leader, trick,
    westPlayed: 0, eastPlayed: 0, entries: 0, tricks: [] };
}

describe('mechanical completion proved over legality alone', () => {
  it('proves West K makes AQJT987|65 cashable, but does not call a low card trivial', () => {
    const layouts = opponentLayouts(hand('AQJT987'), hand('65'));
    const result = provenTrivialDefence(layouts, position('AQJT987', '6'), [11, 0], ample);
    expect(result.cards).toEqual([11]);
  });

  it('proves Q under A in AKJT9|8765 from either defender', () => {
    const layouts = opponentLayouts(hand('AKJT9'), hand('8765'));
    expect(provenTrivialDefence(layouts, position('AKJT9', '876'), [10], ample).cards).toEqual([10]);
    expect(provenTrivialDefence(layouts, position('KJT9', '8765', NORTH, [12]), [10], ample).cards)
      .toEqual([10]);
  });

  it('proves repeated onside finesse after East shows void, with zero North entries', () => {
    const layouts = opponentLayouts(hand('AKJT9'), hand('8765'));
    const result = provenTrivialDefence(layouts, position('KJT9', '8765', NORTH, [12]), [null], ample);
    expect(result.cards).toEqual([null]);
  });

  it('does not stop at the obvious A and K in AKT83|5 after West Q/J', () => {
    const layouts = opponentLayouts(hand('AKT83'), hand('5'));
    const state = position('AKT83', '');
    expect(provenTrivialDefence(layouts, { ...state, entries: Infinity }, [10, 9], ample).cards).toEqual([]);
  });

  it('does not import a physically unproved location from narrowed rational support H', () => {
    const layouts = opponentLayouts(hand('AKJT9'), hand('8765'));
    const state: TrivialityPosition = { ...position('KJT9', '87', SOUTH, [4]),
      westPlayed: hand('2'), eastPlayed: hand('3'),
      tricks: [{ leader: SOUTH, cards: [3, 0, 12, 1] }] };
    const narrowedH = layouts.filter(h => h[1] === hand('Q42') && h[3] === hand('3'));
    expect(narrowedH).toHaveLength(1);
    // This tempting certificate is valid ONLY if the caller incorrectly uses H.
    expect(provenTrivialDefence(narrowedH, state, [2], ample).cards).toEqual([2]);
    expect(provenTrivialDefence(layouts, state, [2], ample).cards).toEqual([]);
    expect(legalLayoutsAt(layouts, state).length).toBeGreaterThan(1);
  });

  it('remembers a physical void observed in a completed trick', () => {
    const layouts = opponentLayouts(hand('AKJT9'), hand('8765'));
    const state: TrivialityPosition = { ...position('KJT9', '87', SOUTH, [4]),
      westPlayed: hand('2'), tricks: [{ leader: NORTH, cards: [12, null, 3, 0] }] };
    const legal = legalLayoutsAt(layouts, state);
    expect(legal).toHaveLength(1);
    expect(legal[0][3]).toBe(0);
    expect(provenTrivialDefence(layouts, state, [2], ample).cards).toEqual([2]);
  });

  it('respects entries even if every remaining NS card is higher than every defender card', () => {
    const layouts: Hands[] = [[hand('A'), hand('3'), hand('KQ'), hand('2')]];
    const start = { leader: NORTH, trick: [], entries: 0 };
    expect(proveMechanicalContinuation(layouts, start, ample).proven).toBe(false);
    expect(proveMechanicalContinuation(layouts, { ...start, entries: 1 }, ample).proven).toBe(true);
  });

  it('never treats an empty legal set or an exhausted budget as a proof', () => {
    expect(proveMechanicalContinuation([], { leader: NORTH, trick: [], entries: 0 }, ample).proven).toBe(false);
    const layouts = opponentLayouts(hand('AQJT987'), hand('65'));
    const result = provenTrivialDefence(layouts, position('AQJT987', '6'), [11], { maxNodes: 0, maxMillis: 0 });
    expect(result.cards).toEqual([]);
    expect(result.exhausted).toBe(true);
  });

  it('independently checks positive certificates against the shared-belief line solver on small suits', () => {
    let positives = 0;
    for (let north = 1; north < 16; north++) for (let south = 1; south < 16; south++) {
      if (north & south || countOf(north | south) > 3) continue;
      const missing = 15 & ~(north | south);
      const layouts: Hands[] = [];
      for (let west = missing; ; west = (west - 1) & missing) {
        layouts.push([south, west, north, missing & ~west]);
        if (west === 0) break;
      }
      for (const leader of [NORTH, SOUTH]) for (const entries of [0, 1]) {
        if (!proveMechanicalContinuation(layouts, { leader, trick: [], entries }, ample).proven) continue;
        positives++;
        const target = Math.max(countOf(north), countOf(south));
        const line = new LineSolver(layouts, layouts.map(() => 1), target, entries, 'adversarial', leader);
        expect(line.probabilityFor(layouts.map((_, i) => i), { north, south, westPlayed: 0,
          eastPlayed: 0, leader, trick: [], entries, tricksNS: 0 })).toBe(1);
      }
    }
    expect(positives).toBeGreaterThan(10);
  });
});

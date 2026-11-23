import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { DoubleDummySolver, EAST, Hands, NORTH, SOUTH, WEST, solveTricks } from '../src/core/dd';
import { opponentLayouts } from '../src/core/problem';

function hands(n: string, s: string, e: string, w: string): Hands {
  return [hand(s), hand(w), hand(n), hand(e)];
}

describe('double dummy single-suit solver', () => {
  it('takes a sure trick with ace over king', () => {
    const h = hands('A', 'K', 'Q', 'J');
    expect(solveTricks(h, SOUTH)).toBe(1);
    const solved = new DoubleDummySolver().solve({ hands: h, leader: SOUTH });
    expect(solved.tricks).toBe(1);
    expect(solved.bestCards).toEqual([11]); // king
  });

  it('loses when opponents hold both honours', () => {
    const h = hands('Q', 'J', 'K', 'A');
    expect(solveTricks(h, SOUTH)).toBe(0);
  });

  it('does not let East cash the king twice', () => {
    // East can duck the first round, keeping the king as the second-round
    // winner; the defence therefore holds North/South to one trick.
    const h = hands('A2', 'Q3', 'K4', '765');
    expect(solveTricks(h, SOUTH)).toBe(1);
  });

  it('cashes two top tricks when the defence cannot interfere', () => {
    const h = hands('AK', 'QJ', 'T9', '8765432');
    expect(solveTricks(h, SOUTH)).toBe(2);
  });

  it('plays a two-way guess optimally with full information', () => {
    const h = hands('AQ', 'KJ', 'T9', '8765432');
    expect(solveTricks(h, SOUTH)).toBe(2);
  });

  it('reports the trick value for every legal card', () => {
    const h = hands('A', 'K', 'Q', 'J');
    const solver = new DoubleDummySolver();
    const values = solver.values({ hands: h, leader: SOUTH });
    expect(values.get(11)).toBe(1); // king
    expect(values.size).toBe(1);
  });

  it('allows North to lead after a South trick when an entry is available', () => {
    const h = hands('A2', 'KQ', 'JT9', '876543');
    // South wins the first trick, then may spend an entry to let North lead.
    expect(solveTricks(h, SOUTH, 0)).toBeGreaterThanOrEqual(1);
    expect(solveTricks(h, SOUTH, 1)).toBeGreaterThanOrEqual(
      solveTricks(h, SOUTH, 0),
    );
  });

  it('never reports more tricks than remaining rounds', () => {
    const h = hands('AKQ', 'JT9', '87654', '32');
    expect(solveTricks(h, SOUTH)).toBeLessThanOrEqual(3);
    expect(solveTricks(h, NORTH)).toBeLessThanOrEqual(3);
  });

  it('analyses a 5-4 fit over five rounds, like SuitPlay', () => {
    // North AKJT7 opposite South 9632: opponents hold Q,8,5,4.
    // Four tricks are always available; five need the queen to be caught.
    const north = hand('AKJT7');
    const south = hand('9632');
    const values = opponentLayouts(north, south).map((layout) => solveTricks(layout, SOUTH, 1));
    expect(Math.min(...values)).toBe(4);
    expect(values.filter((v) => v === 5).length).toBe(12);
  });

  it('keeps the lead in the partnership when a hand has run out', () => {
    // North is the long hand, South runs out after two rounds and discards.
    const h = hands('AKQJ', 'T9', '876', '5432');
    expect(solveTricks(h, SOUTH)).toBeGreaterThanOrEqual(4);
  });

  it('is invariant under a 180° rotation when no entry is involved', () => {
    const h = hands('A', 'K', 'Q', 'J');
    const rotated: Hands = [h[NORTH], h[EAST], h[SOUTH], h[WEST]];
    expect(solveTricks(rotated, NORTH)).toBe(solveTricks(h, SOUTH));
  });

  it('handles a defender who is void in the suit', () => {
    const h = hands('AKQ', 'JT9', '87', '65432');
    // East has only two cards, so East discards on the third round.
    expect(solveTricks(h, SOUTH)).toBe(3);
  });
});

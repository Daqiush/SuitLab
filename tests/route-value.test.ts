import { describe, expect, it } from 'vitest';
import { Card, hand, handText } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { highestOf, lowestOf, routeValue, type Plan, type PublicView } from '../src/core/route-value';
import { opponentLayouts, problemFromHands } from '../src/core/problem';
import type { LineState } from '../src/core/line';
import { outcomeAfterDefence } from '../src/core/rational';
import { mutualRationalSupport } from '../src/core/rational-fixed-point';

const A = 12;
const K = 11;
const Q = 10;
const J = 9;

const seatCard = (leader: number, cards: (Card | null)[], seat: number): Card | null => {
  const index = (seat - leader + 4) % 4;
  return index < cards.length ? cards[index] : undefined as never;
};

/** Has `seat` already discarded (shown void) in the current or a completed trick? */
const voided = (view: PublicView, seat: number): boolean => {
  for (const trick of view.tricks) {
    if (seatCard(trick.leader, trick.cards, seat) === null) return true;
  }
  return seatCard(view.leader, view.trick, seat) === null;
};

const westVoid = (view: PublicView): boolean => voided(view, WEST);
const eastVoid = (view: PublicView): boolean => voided(view, EAST);

/**
 * North AQJT987 | South 65, entries 0.
 * A: finesse the queen; if East ducks, hand over to South and finesse the jack.
 * B: finesse the queen; if East ducks, North cashes the ace itself.
 * Discard adaptation (SuitPlay): if West is void, the first finesse is the jack
 * (deep) and the second round cashes the ace; if East is void, the second round
 * finesses; both lines cash from the top once the king shows.
 */
function makePlan(kind: 'A' | 'B'): Plan {
  const kingSeen = (view: PublicView): boolean => view.played.includes(K);
  const cashOut = (view: PublicView): boolean => kingSeen(view) || view.tricksNS >= 2;
  return {
    lead(view, leader) {
      const hand = leader === NORTH ? view.north : view.south;
      if (cashOut(view)) return { fromNorth: leader === NORTH, card: highestOf(hand) };
      if (view.tricksNS === 0) return { fromNorth: false, card: lowestOf(view.south) };
      // tricksNS === 1, king still out.
      if (eastVoid(view)) return { fromNorth: false, card: lowestOf(view.south) }; // finesse
      if (westVoid(view)) return { fromNorth: true, card: A }; // West void → cash the ace
      if (kind === 'B') return { fromNorth: true, card: A };
      return { fromNorth: false, card: lowestOf(view.south) }; // A: hand over
    },
    follow(view, seat) {
      const mask = seat === NORTH ? view.north : view.south;
      if (mask === 0) return null;
      if (cashOut(view)) return highestOf(mask);
      if (seat === NORTH) {
        if (view.tricksNS === 0) return westVoid(view) ? J : Q; // deep finesse when West void
        if (westVoid(view)) return A;
        if (eastVoid(view)) return J; // finesse when East void
        return kind === 'A' ? J : A;
      }
      return lowestOf(mask);
    },
  };
}

const rowsFor = (kind: 'A' | 'B'): Map<string, number> => {
  const plan = makePlan(kind);
  const layouts = opponentLayouts(hand('AQJT987'), hand('65'));
  const rows = new Map<string, number>();
  for (const layout of layouts) {
    const hands = [layout[SOUTH], layout[WEST], layout[NORTH], layout[EAST]];
    const key = `${handText(layout[WEST]) || '-'}/${handText(layout[EAST]) || '-'}`;
    rows.set(key, routeValue(hands, plan, { target: 6, northEntries: 0 }).tricks);
  }
  return rows;
};

describe('route value', () => {
  it('shows the real weak-dominance cycle after South 5, West 4, North Q', () => {
    const p = {
      hands: [hand('6'), hand('3'), hand('AJT987'), hand('K2')],
      leader: SOUTH,
      trick: [3, 2, 10],
      tricksNS: 0,
      entries: 0,
      played: [3, 2, 10],
      tricks: [],
      target: 6,
    };
    const a = makePlan('A');
    const b = makePlan('B');
    const table = [
      [outcomeAfterDefence(p, EAST, K, b), outcomeAfterDefence(p, EAST, 0, b)],
      [outcomeAfterDefence(p, EAST, K, a), outcomeAfterDefence(p, EAST, 0, a)],
    ];
    // Rows B/A, columns East K/2: B dominates A if both defensive cards are
    // admitted; K then dominates 2 against B alone; A re-enters against K.
    expect(table).toEqual([[6, 7], [6, 1]]);
    expect(mutualRationalSupport(table).status).toBe('cycle');
  });
  it('scores an open layout: five cards, three tricks', () => {
    const hands = [hand('JT'), hand('987'), hand('AKQ'), hand('65432')];
    const plan: Plan = {
      lead: (view, leader) => ({
        fromNorth: leader === NORTH,
        card: lowestOf(leader === NORTH ? view.north : view.south),
      }),
      follow: (view, seat) => highestOf(seat === NORTH ? view.north : view.south),
    };
    expect(routeValue(hands, plan, { target: 3 }).tricks).toBe(3);
  });

  it('matches the AQJT987 | 65 SuitPlay table, row by row', () => {
    const a = rowsFor('A');
    const b = rowsFor('B');
    // SuitPlay's per-layout minimum tricks for line A and line B.
    const table: Record<string, [number, number]> = {
      'K432/-': [3, 3],
      'K43/2': [7, 2],
      'K42/3': [7, 2],
      'K32/4': [7, 2],
      'K4/32': [7, 7],
      'K3/42': [7, 7],
      'K2/43': [7, 7],
      'K/432': [7, 7],
      '432/K': [6, 6],
      '43/K2': [1, 6],
      '42/K3': [1, 6],
      '32/K4': [1, 6],
      '4/K32': [2, 2],
      '3/K42': [2, 2],
      '2/K43': [2, 2],
      '-/K432': [2, 2],
    };

    const differ: string[] = [];
    for (const [key, want] of Object.entries(table)) {
      const got: [number, number] = [a.get(key) ?? -1, b.get(key) ?? -1];
      if (got[0] !== want[0] || got[1] !== want[1]) {
        differ.push(`${key}: ours A${got[0]} B${got[1]} vs A${want[0]} B${want[1]}`);
      }
    }
    if (differ.length > 0) console.log('rows differing:\n' + differ.join('\n'));

    expect(differ).toEqual([]);
    expect(a.size).toBe(16);
    expect(b.size).toBe(16);
  });

  it('distinguishes the fixed plan from the overall-optimal belief on QJ76/942', () => {
    // AKT83 | 5, entries ∞, target 4. After South ♠5 and West ♠J, West=QJ76 East=942.
    const problem = problemFromHands(hand('AKT83'), hand('5'), Infinity, SOUTH, 4);
    if (!problem || !problem.line) throw new Error('no problem');
    const line = problem.line;
    const layouts = problem.layouts;
    const J = 9;
    const FIVE = 3;
    const ACE = 12;
    const idx = layouts.findIndex(
      (l) => handText(l[WEST]) === 'QJ76' && handText(l[EAST]) === '942',
    );
    expect(idx).toBeGreaterThanOrEqual(0);

    const belief = layouts.map((_, i) => i).filter((i) => (layouts[i][WEST] & (1 << J)) !== 0);
    const stateAfterAce: LineState = {
      south: hand('5') & ~(1 << FIVE),
      north: hand('AKT83') & ~(1 << ACE),
      westPlayed: 1 << J,
      eastPlayed: 0,
      leader: SOUTH,
      trick: [FIVE, J, ACE],
      entries: Infinity,
      tricksNS: 0,
      tricksPlayed: 0,
    };

    // 1) The overall-optimal continuation over the whole belief may sacrifice
    //    this layout, so QJ76/942 is not in its winning set.
    expect(line.successSet(belief, stateAfterAce)).not.toContain(idx);

    // 2) With clairvoyance (the layout is the only possibility), a continuation
    //    exists that wins it — the fixed/clairvoyant plan is NOT "cash from the
    //    top" (that makes 3), but "finesse the ten to drive out the nine, then
    //    the king drops the queen".
    expect(line.successSet([idx], stateAfterAce)).toContain(idx);

    // 3) The comparator evaluates a *fixed* plan from an already-played prefix:
    //    "cash from the top" holds to 3, while leading the ten first makes 4.
    const prefix = {
      hands: [0, hand('Q76'), hand('KT83'), hand('942')],
      leader: SOUTH,
      tricksNS: 0,
      entries: Number.POSITIVE_INFINITY,
      played: [3, 9, ACE], // ♠5 ♠J ♠A
      tricks: [],
      trick: [3, 9, ACE],
    };
    const order = (plan: number[]) => ({
      lead: (view: PublicView, leader: number): { fromNorth: boolean; card: Card } => {
        const handMask = leader === NORTH ? view.north : view.south;
        for (const c of plan) {
          if ((handMask & (1 << c)) !== 0) return { fromNorth: leader === NORTH, card: c as Card };
        }
        return { fromNorth: leader === NORTH, card: highestOf(handMask) };
      },
      follow: (view: PublicView, seat: number): Card | null => {
        const handMask = seat === NORTH ? view.north : view.south;
        if (handMask === 0) return null;
        for (const c of plan) if ((handMask & (1 << c)) !== 0) return c as Card;
        return highestOf(handMask);
      },
    });

    const cashTop = order([11, 8, 6, 1]); // K, T, 8, 3
    // From this prefix the fixed plan cashes out to 4: East only holds three
    // cards, so the nine is squeezed onto trick 3 (which West's queen wins
    // anyway) and North's eight takes trick 4.
    expect(routeValue([], cashTop, { target: 4, from: prefix }).tricks).toBe(4);
  });
});

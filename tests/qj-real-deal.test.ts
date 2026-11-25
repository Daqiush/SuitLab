import { describe, expect, it } from 'vitest';
import { hand, handText, type Card } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { opponentLayouts } from '../src/core/problem';
import { highestOf, routeValue, type Plan } from '../src/core/route-value';

/**
 * Q/J acceptance baseline (HANDOFF §13.27–13.28).
 *
 * Deal: North AT98 / South K432, target 4, unlimited entries. South leads its
 * four cards K,2,3,4. North's answer must be a *complete conditional route*:
 * West plays before North, so when West has shown an honour North covers it
 * with the ace; otherwise North climbs 8→9→T, keeping the ace back.
 *
 * A fixed sequence such as (8,9,T,A) is wrong — it cannot cover West's jack and
 * scores only 3. With the conditional route the full legal defence gives:
 *   飞     → 4 / 4 / 3  = 5.66
 *   击落   → 3 / 3 / 4  = 3.39
 */
const Q = 10;
const J = 9;
const T = 8;
const K = 11;
const A = 12;
const N9 = 7;
const N8 = 6;

type Branch = 'finesse' | 'drop';

/** North's answer when no honour has shown yet on this trick. */
function climb(mask: number, preference: Card[]): Card {
  for (const card of preference) if ((mask & (1 << card)) !== 0) return card;
  return highestOf(mask);
}

const route = (onQueen: Branch, onJack: Branch): Plan => {
  const southSeq = [K, 0, 1, 2]; // K, 2, 3, 4
  const trickIndex = (view: { tricks: unknown[] }): number => Math.min(view.tricks.length, 3);
  return {
    lead: (view) => ({ fromNorth: false, card: southSeq[trickIndex(view)] as Card }),
    follow: (view, seat) => {
      const mask = seat === NORTH ? view.north : view.south;
      if (mask === 0) return null;
      if (seat !== NORTH) return southSeq[trickIndex(view)] as Card;

      // West plays before North when South leads.
      const westCard = view.leader === SOUTH && view.trick.length >= 2 ? view.trick[1] : null;
      if ((westCard === Q || westCard === J) && (mask & (1 << A)) !== 0) return A as Card;

      const sawQueen = view.played.includes(Q);
      const sawJack = view.played.includes(J);
      if (sawQueen || sawJack) {
        const branch = sawQueen ? onQueen : onJack;
        // "finesse" keeps the ace for later; "drop" spends it now.
        const preference = branch === 'finesse' ? [N8, N9, T, A] : [A, N9, T, N8];
        return climb(mask, preference);
      }
      return climb(mask, [N8, N9, T, A]);
    },
  };
};

const layouts = opponentLayouts(hand('AT98'), hand('K432'));
const layoutIndex = (west: string, east: string): number =>
  layouts.findIndex((l) => handText(l[WEST]) === west && handText(l[EAST]) === east);

const RELEVANT: [string, string, number][] = [
  ['J765', 'Q', 2.83],
  ['Q765', 'J', 2.83],
  ['765', 'QJ', 3.39],
];

function weightedScore(plan: Plan): { score: number; results: boolean[] } {
  let score = 0;
  const results: boolean[] = [];
  for (const [west, east, weight] of RELEVANT) {
    const i = layoutIndex(west, east);
    if (i < 0) throw new Error(`layout ${west}|${east} missing`);
    const reached = routeValue(
      [layouts[i][SOUTH], layouts[i][WEST], layouts[i][NORTH], layouts[i][EAST]],
      plan,
      { target: 4, northEntries: Number.POSITIVE_INFINITY },
    ).reached;
    results.push(reached);
    if (reached) score += weight;
  }
  return { score, results };
}

describe('Q/J complete routes on AT98 | K432 (full legal defence)', () => {
  it('飞 (keep the ace) scores 5.66', () => {
    const { score, results } = weightedScore(route('finesse', 'finesse'));
    expect(results).toEqual([true, true, false]);
    expect(score).toBeCloseTo(5.66, 5);
  });

  it('击落 (spend the ace) scores 3.39', () => {
    const { score, results } = weightedScore(route('drop', 'drop'));
    expect(score).toBeCloseTo(3.39, 5);
    expect(results[2]).toBe(true);
  });

  it('hybrids score 2.83 — combining the branches is what finds 5.66', () => {
    expect(weightedScore(route('finesse', 'drop')).score).toBeCloseTo(2.83, 5);
    expect(weightedScore(route('drop', 'finesse')).score).toBeCloseTo(2.83, 5);
  });
});

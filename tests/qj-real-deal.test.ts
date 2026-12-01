import { describe, expect, it } from 'vitest';
import { cardsOf, hand, handText, type Card } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { opponentLayouts } from '../src/core/problem';
import { highestOf, routeValue, type Plan } from '../src/core/route-value';
import { outcomeAfterDefence } from '../src/core/rational';
import { extractPlan } from '../src/core/plan-extract';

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
  const prefix = { leader: SOUTH, trick: [K, 3, N8], tricksNS: 0, entries: Infinity,
    played: [K, 3, N8], tricks: [] };
  const conditionalLayouts = [
    { hands: [hand('432'), hand('76'), hand('AT9'), hand('QJ')], weight: 1 },
    { hands: [hand('432'), hand('Q7'), hand('AT9'), hand('J6')], weight: 1 },
    { hands: [hand('432'), hand('J7'), hand('AT9'), hand('Q6')], weight: 1 },
  ];

  it('keeps distinct East-card profiles when the three worst trick counts all equal three', () => {
    const qf = route('finesse', 'drop');
    const jf = route('drop', 'finesse');
    const profile = (plan: Plan) => conditionalLayouts.map(({ hands }) => {
      const position = { hands, ...prefix, target: 3 };
      return cardsOf(hands[EAST]).map((card) => outcomeAfterDefence(position, EAST, card, plan));
    });
    const qfProfile = profile(qf);
    const jfProfile = profile(jf);
    expect(qfProfile).toEqual([[4, 3], [3, 3], [3, 4]]);
    expect(jfProfile).toEqual([[3, 4], [3, 4], [3, 3]]);
    expect(qfProfile.map((row) => Math.min(...row))).toEqual([3, 3, 3]);
    expect(jfProfile.map((row) => Math.min(...row))).toEqual([3, 3, 3]);
    const extracted = extractPlan({ layouts: conditionalLayouts, start: prefix, target: 3,
      conditionalFrontier: true });
    expect(extracted.frontierSize).toBeGreaterThan(1);
    const profiles = extracted.conditionalProfiles ?? [];
    expect(profiles[0]?.cards).toEqual([J, Q, 4]); // East J, Q, 6
    const signatures = new Set(profiles.map((p) => p.outcomes.join(',')));
    expect(signatures.has('4,3,-1,3,-1,4,-1,3,3')).toBe(true); // finesse Q, drop J
    expect(signatures.has('3,4,-1,4,-1,3,-1,3,3')).toBe(true); // drop Q, finesse J

    // Every retained profile must have a complete, independently replayable
    // route. The one selected by the root score is not sufficient evidence.
    for (const entry of profiles) {
      for (let action = 0; action < entry.cards.length; action++) {
        const card = entry.cards[action];
        if (card === null) continue;
        for (let layout = 0; layout < conditionalLayouts.length; layout++) {
          const hands = conditionalLayouts[layout].hands;
          const expected = entry.outcomes[action * conditionalLayouts.length + layout];
          if ((hands[EAST] & (1 << card)) === 0) {
            expect(expected).toBe(-1);
            continue;
          }
          expect(outcomeAfterDefence({ hands, ...prefix, target: 3 }, EAST, card, entry.plan))
            .toBe(expected);
        }
      }
    }
  });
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

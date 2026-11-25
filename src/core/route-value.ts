/**
 * Exact per-layout comparator for a *complete* declarer plan (HANDOFF §13.2):
 *
 *   v_pi(D) = min_delta T(pi, delta, D)
 *
 * The plan sees only `PublicView` (including the completed-trick history, so it
 * can react to a defender discarding). On lead it chooses which hand leads
 * (North may lead on, or hand over to South for free). The defence sees the
 * whole layout and minimises the declarer's result. Trick resolution and the
 * lead model are the shared `resolveTrick` / `nextLead`.
 */

import { Card, cardsOf } from './cards';
import { NORTH, SOUTH, type Seat } from './dd';
import { nextLead, resolveTrick } from './rules';

export interface PublicView {
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  north: number;
  south: number;
  /** Every card played so far, in order (the plan may not see the defenders' holdings). */
  played: number[];
  /** Completed tricks, oldest first (null = that seat discarded / was void). */
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}

export interface Plan {
  /** North/South on lead: which hand leads, and with what. */
  lead(view: PublicView, leader: Seat): { fromNorth: boolean; card: Card };
  /** Following: the card this declarer seat plays (null when void). */
  follow(view: PublicView, seat: Seat): Card | null;
}

export interface ComparatorOptions {
  target: number;
  northEntries?: number;
  leader?: Seat;
}

export interface RouteValue {
  tricks: number;
  reached: boolean;
}

interface Position {
  hands: number[];
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  entries: number;
  played: number[];
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}

const viewOf = (pos: Position): PublicView => ({
  leader: pos.leader,
  trick: [...pos.trick],
  tricksNS: pos.tricksNS,
  north: pos.hands[NORTH],
  south: pos.hands[SOUTH],
  played: [...pos.played],
  tricks: pos.tricks.map((t) => ({ leader: t.leader, cards: [...t.cards] })),
});

function search(pos: Position, plan: Plan, memo: Map<string, number>): number {
  if (pos.trick.length === 4) {
    const resolved = resolveTrick(pos.leader, pos.trick)!;
    const tricksNS = pos.tricksNS + resolved.nsTrick;
    const tricks = [...pos.tricks, { leader: pos.leader, cards: [...pos.trick] }];
    const lead = nextLead(resolved.winner, pos.hands[NORTH], pos.hands[SOUTH], pos.entries);
    if (lead.stuck) return tricksNS;
    return search(
      { ...pos, leader: lead.leader, entries: lead.entries, trick: [], tricksNS, tricks },
      plan,
      memo,
    );
  }
  if (pos.trick.length === 0 && pos.hands[NORTH] === 0 && pos.hands[SOUTH] === 0) {
    return pos.tricksNS;
  }

  const seat = ((pos.leader + pos.trick.length) % 4) as Seat;
  // The plan may read the full observable history (`played` order and completed
  // tricks with their voids), so the memo key must capture it: two different
  // histories reaching the same remaining cards are different decisions.
  const key =
    `${pos.hands.join(',')}|${pos.leader}|${pos.trick.join(',')}|${pos.tricksNS}|${pos.entries}` +
    `|${pos.played.join(',')}|${pos.tricks.map((t) => `${t.leader}:${t.cards.join(',')}`).join(';')}`;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;

  const play = (hand: Seat, card: Card | null, leader: Seat): number => {
    const hands = [...pos.hands];
    if (card !== null) hands[hand] &= ~(1 << card);
    const next: Position = {
      ...pos,
      hands,
      leader,
      trick: [...pos.trick, card],
      played: card === null ? pos.played : [...pos.played, card],
    };
    return search(next, plan, memo);
  };

  let result: number;
  if (pos.trick.length === 0 && (seat === NORTH || seat === SOUTH)) {
    const choice = plan.lead(viewOf(pos), seat);
    const hand: Seat = choice.fromNorth ? NORTH : SOUTH;
    result = play(hand, choice.card, hand); // the hand-over sets the leader
  } else if (seat === NORTH || seat === SOUTH) {
    const mask = pos.hands[seat];
    result = play(seat, mask === 0 ? null : plan.follow(viewOf(pos), seat), pos.leader);
  } else {
    const mask = pos.hands[seat];
    const options: (Card | null)[] = mask !== 0 ? cardsOf(mask) : [null];
    let worst = Number.POSITIVE_INFINITY;
    for (const card of options) worst = Math.min(worst, play(seat, card, pos.leader));
    result = worst;
  }

  memo.set(key, result);
  return result;
}

/** Worst defensive continuation for one layout under one complete plan. */
export function routeValue(
  hands: number[],
  plan: Plan,
  options: ComparatorOptions,
): RouteValue {
  const start: Position = {
    hands: [...hands],
    leader: options.leader ?? SOUTH,
    trick: [],
    tricksNS: 0,
    entries: options.northEntries ?? Number.POSITIVE_INFINITY,
    played: [],
    tricks: [],
  };
  const tricks = search(start, plan, new Map());
  return { tricks, reached: tricks >= options.target };
}

export const highestOf = (mask: number): Card => cardsOf(mask).at(-1)!;
export const lowestOf = (mask: number): Card => cardsOf(mask)[0];

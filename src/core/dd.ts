/**
 * Double-dummy solver for a single suit, with the entry rule used by the
 * trainer:
 *
 *  - South's entries are unlimited.
 *  - North has a finite number of "external entries". When South wins a
 *    trick, North may be asked to lead the next trick, which spends one of
 *    them. When North wins a trick, North leads for free.
 *
 * The solver is exact (minimax over all legal cards). A hand that is void in
 * the suit simply discards, which is represented by a `null` slot in the
 * current trick.
 *
 * Trick model (same as SuitPlay): the suit is played until *both* North and
 * South have run out. The short hand discards on the later rounds, so a 5-4
 * fit is analysed over five rounds, not four.
 *
 * Seats are ordered clockwise: 0 = South, 1 = West, 2 = North, 3 = East.
 */

import { Card, cardsOf, countOf } from './cards';
import { nextLead, resolveTrick } from './rules';

export type Seat = 0 | 1 | 2 | 3;
export const SOUTH: Seat = 0;
export const WEST: Seat = 1;
export const NORTH: Seat = 2;
export const EAST: Seat = 3;
export const SEAT_ORDER: readonly Seat[] = [SOUTH, WEST, NORTH, EAST];
export const SEAT_LABELS: readonly string[] = ['South', 'West', 'North', 'East'];

/** Hands indexed by seat: [South, West, North, East]. */
export type Hands = [number, number, number, number];

export interface SolveResult {
  /** Maximum number of tricks North/South can still take. */
  tricks: number;
  /** Cards that attain `tricks` for the player on turn. */
  bestCards: Card[];
}

export interface SolveInput {
  hands: Hands;
  leader: Seat;
  /** Cards already played in the current trick, in play order (null = void). */
  trick?: readonly (Card | null)[];
  /** Remaining North entries (only relevant when South wins a trick). */
  northEntries?: number;
}

const TRICK_PASS = 'x';

function isNorthSouth(seat: Seat): boolean {
  return seat === SOUTH || seat === NORTH;
}

/** Public helper for the game/UI layer. */
export function isNorthSouthSeat(seat: Seat): boolean {
  return isNorthSouth(seat);
}

/**
 * Exact double-dummy value of a single-suit position.
 *
 * `trick` is the partial trick (0..3 slots) and must be consistent with the
 * hands: those cards have already been removed from `hands`.
 */
export class DoubleDummySolver {
  private memo = new Map<string, number>();
  private readonly maxNorthEntries: number;
  private work = 0;
  private keyUnits = 0;

  constructor(maxNorthEntries = 3, private readonly checkBudget?: () => void) {
    this.maxNorthEntries = maxNorthEntries;
  }

  get memoSize(): number { return this.memo.size; }
  get workItems(): number { return this.work; }
  get memoKeyUnits(): number { return this.keyUnits; }

  /** Exact scalar value when a caller does not need the list of tied cards.
   * Unlike solve(), this caches the root too and avoids collecting bestCards. */
  solveValue(input: SolveInput): number {
    return this.value(input.hands, input.leader, input.trick ?? [],
      Math.min(input.northEntries ?? 0, this.maxNorthEntries));
  }

  solve(input: SolveInput): SolveResult {
    const { hands, leader } = input;
    const trick = input.trick ?? [];
    const entries = Math.min(input.northEntries ?? 0, this.maxNorthEntries);

    const seat = ((leader + trick.length) % 4) as Seat;

    // The caller may hand us a complete trick (e.g. when evaluating the last
    // card of a trick); resolve it instead of asking for another card.
    if (trick.length === 4) {
      return { tricks: this.value(hands, leader, trick, entries), bestCards: [] };
    }

    const cards = cardsOf(hands[seat]);
    if (cards.length === 0) {
      // The seat due to play is void: resolve the rest of the trick (and the
      // following ones) with the normal discard logic.
      return { tricks: this.value(hands, leader, trick, entries), bestCards: [] };
    }

    const values = new Map<Card, number>();
    for (const card of cards) {
      values.set(card, this.childValue(hands, leader, trick, entries, seat, card));
    }

    const maximizing = isNorthSouth(seat);
    const best = maximizing
      ? Math.max(...values.values())
      : Math.min(...values.values());
    const bestCards = [...values.entries()].filter(([, v]) => v === best).map(([c]) => c);
    return { tricks: best, bestCards };
  }

  /** Value of every legal card for the player on turn, for teaching/feedback. */
  values(input: SolveInput): Map<Card, number> {
    const { hands, leader } = input;
    const trick = input.trick ?? [];
    const entries = Math.min(input.northEntries ?? 0, this.maxNorthEntries);
    const seat = ((leader + trick.length) % 4) as Seat;
    const out = new Map<Card, number>();
    if (trick.length === 4) return out;
    for (const card of cardsOf(hands[seat])) {
      out.set(card, this.childValue(hands, leader, trick, entries, seat, card));
    }
    return out;
  }

  private childValue(
    hands: Hands,
    leader: Seat,
    trick: readonly (Card | null)[],
    entries: number,
    seat: Seat,
    card: Card,
  ): number {
    const nextHands: Hands = [...hands] as Hands;
    nextHands[seat] &= ~(1 << card);
    return this.value(nextHands, leader, [...trick, card], entries);
  }

  private value(
    hands: Hands,
    leader: Seat,
    trick: readonly (Card | null)[],
    entries: number,
    allowSwitch = true,
  ): number {
    this.work += 1;
    if ((this.work & 255) === 0) this.checkBudget?.();
    if (trick.length === 4) return this.finishTrick(hands, leader, trick, entries);

    // The suit is played until both North and South are out of cards.
    if (trick.length === 0 && hands[NORTH] === 0 && hands[SOUTH] === 0) return 0;

    // SuitPlay's entry model: when North is on lead, South may take over for
    // free; when South is on lead, North may lead for one entry.
    if (trick.length === 0 && allowSwitch) {
      if (leader === NORTH && hands[SOUTH] !== 0) {
        return Math.max(
          this.value(hands, NORTH, [], entries, false),
          this.value(hands, SOUTH, [], entries, false),
        );
      }
      if (leader === SOUTH && entries > 0 && hands[NORTH] !== 0) {
        return Math.max(
          this.value(hands, SOUTH, [], entries, false),
          this.value(hands, NORTH, [], entries - 1, false),
        );
      }
    }

    const key = this.key(hands, leader, trick, entries);
    const cached = this.memo.get(key);
    if (cached !== undefined) return cached;

    const seat = ((leader + trick.length) % 4) as Seat;
    let best: number;

    if (hands[seat] === 0) {
      // Void in the suit: a discard cannot win the trick.
      best = this.value(hands, leader, [...trick, null], entries);
    } else {
      const maximizing = isNorthSouth(seat);
      best = maximizing ? -1 : 14;
      for (const card of cardsOf(hands[seat])) {
        const nextHands: Hands = [...hands] as Hands;
        nextHands[seat] &= ~(1 << card);
        const v = this.value(nextHands, leader, [...trick, card], entries);
        if (maximizing ? v > best : v < best) best = v;
        // Zero is the exact lower bound on future NS tricks. A minimizing
        // defender cannot improve it; solve() still checks all root cards.
        if (!maximizing && best === 0) break;
      }
    }

    this.memo.set(key, best);
    this.keyUnits += key.length;
    return best;
  }

  private finishTrick(
    hands: Hands,
    leader: Seat,
    trick: readonly (Card | null)[],
    entries: number,
  ): number {
    const resolved = resolveTrick(leader, trick);
    if (!resolved) return 0;
    const { winner, nsTrick } = resolved;

    if (hands[NORTH] === 0 && hands[SOUTH] === 0) return nsTrick;

    const next = nextLead(winner, hands[NORTH], hands[SOUTH], entries);
    if (next.stuck) return nsTrick;
    return nsTrick + this.value(hands, next.leader, [], next.entries);
  }

  private key(
    hands: Hands,
    leader: Seat,
    trick: readonly (Card | null)[],
    entries: number,
  ): string {
    const trickKey = trick.map((c) => (c == null ? TRICK_PASS : c.toString(36))).join('.');
    return `${hands[0]},${hands[1]},${hands[2]},${hands[3]}|${leader}|${entries}|${trickKey}`;
  }
}

/** Convenience: exact value with a fresh cache. */
export function solveTricks(hands: Hands, leader: Seat, northEntries = 0): number {
  return new DoubleDummySolver().solve({ hands, leader, northEntries }).tricks;
}

/** Rounds available in the suit: the longer North/South hand sets the limit. */
export function roundsLeft(hands: Hands): number {
  return Math.max(countOf(hands[SOUTH]), countOf(hands[NORTH]));
}

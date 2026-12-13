/**
 * Shared single-suit lead / entry rules (SuitPlay's model).
 *
 *  - the defenders never lead the next trick; the lead returns to South;
 *  - a North win may be followed by North or by South, both free;
 *  - a void South must buy one North entry to lead, and with no entry left
 *    every remaining trick is lost ("stuck").
 *
 * Double-dummy, the line solver and the game all go through here so their
 * numbers can never disagree.
 */

import { Card } from './cards';
import { isNorthSouthSeat, NORTH, Seat, SOUTH } from './dd';

export interface TrickResolution {
  winner: Seat;
  nsTrick: 0 | 1;
}

export function resolveTrick(
  leader: Seat,
  trick: readonly (Card | null)[],
): TrickResolution | null {
  let winningIndex = -1;
  let winningCard = -1;
  for (let i = 0; i < trick.length && i < 4; i++) {
    const card = trick[i];
    if (card != null && card > winningCard) {
      winningCard = card;
      winningIndex = i;
    }
  }
  if (winningIndex < 0) return null;
  const winner = ((leader + winningIndex) % 4) as Seat;
  return { winner, nsTrick: isNorthSouthSeat(winner) ? 1 : 0 };
}

export interface NextLead {
  leader: Seat;
  entries: number;
  /** No entry left while South is void: the rest of the suit is lost. */
  stuck: boolean;
}

/** Choose the declarer hand leading an empty trick. Switching from South to
 * North spends an entry immediately, before North's card is exposed. Staying
 * in the same hand or handing over from North to South is free. */
export function leadFromHand(
  leader: Seat,
  hand: Seat,
  entries: number,
): { leader: Seat; entries: number } {
  if (leader === SOUTH && hand === NORTH) {
    if (entries <= 0) throw new Error('North lead requires an entry');
    return { leader: hand, entries: entries - 1 };
  }
  return { leader: hand, entries };
}

export function nextLead(
  winner: Seat,
  northCards: number,
  southCards: number,
  entries: number,
): NextLead {
  if (winner === NORTH && northCards !== 0) {
    return { leader: NORTH, entries, stuck: false };
  }
  if (southCards === 0 && northCards !== 0) {
    if (entries <= 0) return { leader: NORTH, entries: 0, stuck: true };
    return { leader: NORTH, entries: entries - 1, stuck: false };
  }
  return { leader: SOUTH, entries, stuck: false };
}

/**
 * One-suit card model.
 *
 * A card is an integer 0..12, where 0 = deuce and 12 = ace. Hands are
 * 13-bit masks (bit i = card i). Only one suit is ever modelled, which is
 * exactly the scoped problem this trainer deals with.
 */

export type Card = number;

export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;
export const ALL_CARDS: Card[] = Array.from({ length: 13 }, (_, i) => i);
export const FULL_MASK = (1 << 13) - 1;

export function rankOf(card: Card): number {
  return card + 2;
}

export function labelOf(card: Card): string {
  return RANKS[card];
}

export function maskOf(cards: readonly Card[]): number {
  let mask = 0;
  for (const card of cards) mask |= 1 << card;
  return mask;
}

export function cardsOf(mask: number): Card[] {
  const out: Card[] = [];
  for (let card = 0; card < 13; card++) if (mask & (1 << card)) out.push(card);
  return out;
}

export function countOf(mask: number): number {
  let n = 0;
  let m = mask;
  while (m) {
    m &= m - 1;
    n++;
  }
  return n;
}

/** Shared shorthand used by tests and the UI. */
export function hand(spec: string): number {
  let mask = 0;
  for (const ch of spec.toUpperCase()) {
    if (ch === ' ' || ch === '-') continue;
    const idx = RANKS.indexOf(ch as (typeof RANKS)[number]);
    if (idx < 0) throw new Error(`unknown card ${ch}`);
    mask |= 1 << idx;
  }
  return mask;
}

export function handText(mask: number, separator = ''): string {
  return cardsOf(mask)
    .sort((a, b) => b - a)
    .map(labelOf)
    .join(separator);
}

/** Defender rank runs and SuitPlay-style low-card x groups. */

import { Card, countOf } from './cards';
import { EAST, NORTH, SOUTH, Hands, type Seat, WEST } from './dd';
import type { LineState } from './line';
import type { ExtractInput } from './plan-extract';
import { suitplayTable } from './suitplay-table';

/** Swap the ownership of two cards between the two defenders. */
export function swapDefenderOwnership(layouts: readonly Hands[], a: Card, b: Card): Hands[] {
  return layouts.map(([s, w, n, e]) => {
    const westHasA = (w & (1 << a)) !== 0;
    const westHasB = (w & (1 << b)) !== 0;
    if (westHasA === westHasB) return [s, w, n, e] as Hands;
    const west = westHasA ? (w & ~(1 << a)) | (1 << b) : (w & ~(1 << b)) | (1 << a);
    const east = westHasA ? (e & ~(1 << b)) | (1 << a) : (e & ~(1 << a)) | (1 << b);
    return [s, west, n, east] as Hands;
  });
}

/** Cards the defenders can still hold in this position. */
export function defenderCards(layouts: readonly Hands[], state: LineState): Card[] {
  const mask = layouts.reduce((all, layout) => {
    const west = layout[WEST] & ~state.westPlayed;
    const east = layout[EAST] & ~state.eastPlayed;
    return all | west | east;
  }, 0);
  return ([...Array(13).keys()] as Card[]).filter((card) => ((mask >> card) & 1) === 1);
}

export interface EquivalenceOptions {
  /** Retained for callers; x now uses all relevant trick-result rows together. */
  targets?: readonly number[];
  budget?: NonNullable<ExtractInput['budget']>;
}

/**
 * Map each defender card to a class id: the class members' card indices in
 * descending order, comma separated.
 */
export function defenderEquivalenceClasses(
  layouts: readonly Hands[],
  weights: readonly number[],
  state: LineState,
  options: EquivalenceOptions = {},
): Map<Card, string> {
  const cards = defenderCards(layouts, state);
  // Opening display classes cannot silently reinterpret an observed prefix.
  // Live branch equivalence is checked against that node's conditional table.
  if (state.trick.length || state.westPlayed || state.eastPlayed || state.tricksNS ||
      layouts.some((h) => h[NORTH] !== state.north || h[SOUTH] !== state.south)) {
    return new Map(cards.map((card) => [card, String(card)]));
  }
  return suitplayTable(layouts, weights, state.leader, state.entries, options.budget).classes;
}

/** Class members of `card`, descending. */
export function classOf(classes: Map<Card, string>, card: Card): number[] {
  const id = classes.get(card);
  return id === undefined ? [] : id.split(',').map(Number);
}

/** Adjacent ranks in the same defender's hand are interchangeable on play. */
export function sameHandEqualRank(
  layouts: readonly Hands[], seat: Seat, a: Card, b: Card,
  allowed?: readonly (readonly (Card | null)[])[],
): boolean {
  if (seat !== WEST && seat !== EAST) return false;
  if (a === b) return true;
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  const run = ((1 << (high - low + 1)) - 1) << low;
  let present = false;
  for (let i = 0; i < layouts.length; i++) {
    const hand = layouts[i][seat];
    const hasA = (hand & (1 << a)) !== 0;
    const hasB = (hand & (1 << b)) !== 0;
    if (hasA !== hasB || (hasA && (hand & run) !== run)) return false;
    if (allowed && allowed[i].includes(a) !== allowed[i].includes(b)) return false;
    present ||= hasA;
  }
  return present;
}

/** Keep one observation per proven same-hand consecutive-rank run. */
export function distinctEqualValueObservations(
  layouts: readonly Hands[], seat: Seat, candidates: readonly (Card | null)[],
  allowed?: readonly (readonly (Card | null)[])[],
): (Card | null)[] {
  if (allowed && allowed.length !== layouts.length) {
    throw new Error('equal-rank support shape differs from layouts');
  }
  const representatives: (Card | null)[] = [];
  for (const card of candidates) {
    if (card !== null && representatives.some((other) => other !== null &&
      sameHandEqualRank(layouts, seat, card, other, allowed))) continue;
    if (!representatives.includes(card)) representatives.push(card);
  }
  return representatives;
}

/**
 * A table class alone does not make two observed plays interchangeable. A
 * declarer card still held between their ranks can distinguish their trick
 * outcomes (e.g. South 9 between defender T and 8). As cards are played,
 * that rank boundary can disappear (North 3 between defender 4 and 2).
 */
export function defensiveActionClassKey(
  tableClasses: ReadonlyMap<Card, readonly Card[]> | undefined,
  card: Card,
  north: number,
  south: number,
): string {
  const members = tableClasses?.get(card);
  if (!members || members.length === 0) return String(card);
  const tableKey = [...members].sort((a, b) => a - b).join(',');
  const lowerDeclarerCards = countOf((north | south) & ((1 << card) - 1));
  return `${tableKey}|${lowerDeclarerCards}`;
}

/**
 * Defender ownership-swap grouping, as observed in SuitPlay's West-East table.
 *
 * A provisional approximation to SuitPlay's West-East x groups. SuitPlay
 * explicitly caps its x cutoff at T: T and higher are always named. For lower
 * cards we currently compare root results; SuitPlay compares every reported
 * line's result row, so these low-card groups still need a fuller oracle.
 *
 * That is *not* "the swap keeps the score the same" — swapping two cards only
 * permutes the layout space, so scores are preserved for free. The test has to
 * be per layout, and it is enough to look at the base line's outcomes once:
 * if `win(σ(l)) !== win(l)` for some layout `l`, the two cards genuinely
 * distinguish a line and must stay separate.
 *
 * Cost: one solve per goal, then pure index arithmetic per candidate pair.
 */

import { Card, countOf } from './cards';
import { EAST, Hands, type Seat, WEST } from './dd';
import { LineSolver, type LineState } from './line';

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

const layoutKey = (hands: Hands): string => hands.join('|');

function winningSet(
  layouts: Hands[],
  weights: readonly number[],
  target: number,
  state: LineState,
): boolean[] {
  const solver = new LineSolver(layouts, weights, target, state.entries, 'low', state.leader);
  const wins = new Set(
    solver.successSet(
      layouts.map((_, index) => index),
      state,
    ),
  );
  return layouts.map((_, index) => wins.has(index));
}

export interface EquivalenceOptions {
  /** Every goal the table reports; invariance must hold for all of them. */
  targets: readonly number[];
}

/**
 * Map each defender card to a class id: the class members' card indices in
 * descending order, comma separated.
 */
export function defenderEquivalenceClasses(
  layouts: readonly Hands[],
  weights: readonly number[],
  state: LineState,
  options: EquivalenceOptions,
): Map<Card, string> {
  const cards = defenderCards(layouts, state);
  const indexByKey = new Map(layouts.map((layout, index) => [layoutKey(layout), index]));
  const outcomes = options.targets
    .filter((target) => target >= 1)
    .map((target) => winningSet([...layouts], weights, target, state));

  const parent = new Map<Card, Card>(cards.map((card) => [card, card]));
  const root = (card: Card): Card => {
    let current = card;
    while (parent.get(current) !== current) current = parent.get(current) as Card;
    return current;
  };

  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      // SuitPlay's display cutoff is at most T (FUN_0048b294): all cards
      // at or above T remain named, even if a result row is invariant.
      if (cards[i] >= 8 || cards[j] >= 8) continue;
      const swapped = swapDefenderOwnership(layouts, cards[i], cards[j]);
      const permutation = swapped.map((layout) => indexByKey.get(layoutKey(layout)) ?? -1);
      const invariant = outcomes.every((win) =>
        permutation.every((targetIndex, index) => targetIndex >= 0 && win[targetIndex] === win[index]),
      );
      if (invariant) parent.set(root(cards[i]), root(cards[j]));
    }
  }

  const groups = new Map<Card, Card[]>();
  for (const card of cards) {
    const key = root(card);
    const list = groups.get(key) ?? [];
    list.push(card);
    groups.set(key, list);
  }
  const ids = new Map<Card[], string>();
  for (const list of groups.values()) {
    ids.set(list, [...list].sort((a, b) => b - a).join(','));
  }

  const result = new Map<Card, string>();
  for (const card of cards) result.set(card, ids.get(groups.get(root(card)) as Card[]) as string);
  return result;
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

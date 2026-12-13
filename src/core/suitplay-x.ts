/** Numeric port of SuitPlay's low-card display rule.
 *
 * FUN_00481d0c canonicalises defender ranks through a candidate boundary by
 * preserving West's count and packing those cards at the low end. FUN_004887dc
 * lowers the boundary until every entry of every displayed route row agrees
 * with its canonical distribution. FUN_0048b294 caps the print cutoff at T;
 * FUN_0047d69c prints only ranks strictly below that cutoff as x.
 *
 * Rows must contain final tricks, not thresholded success flags. This module
 * ports the table rule; the caller remains responsible for supplying its rows.
 */
import { cardsOf, countOf, type Card } from './cards';
import { EAST, WEST, type Hands } from './dd';

export function suitplayXCutoff(
  layouts: readonly Hands[], rows: readonly ArrayLike<number>[],
): Card {
  if (rows.some((row) => row.length !== layouts.length)) {
    throw new Error('SuitPlay result row length differs from layout count');
  }
  if (rows.some((row) => Array.from(row).some((value) =>
    !Number.isInteger(value) || value < 0 || value > 13))) {
    throw new Error('SuitPlay result row must contain final trick counts');
  }
  if (layouts.length === 0 || rows.length === 0) return 0;
  const mask = layouts.reduce((all, h) => all | h[WEST] | h[EAST], 0);
  const cards = cardsOf(mask);
  const byLayout = new Map(layouts.map((h, index) => [h.join(','), index]));
  if (byLayout.size !== layouts.length) throw new Error('duplicate SuitPlay layout');

  // Descending candidate scan matches the original. A single low card needs
  // no x group; retaining it as named also covers incomplete layout domains.
  for (let last = cards.length - 1; last >= 1; last--) {
    const lowCards = cards.slice(0, last + 1);
    const lowMask = lowCards.reduce((all, c) => all | (1 << c), 0);
    const permutation = layouts.map((h) => {
      const count = countOf(h[WEST] & lowMask);
      const west = lowCards.slice(0, count).reduce((all, c) => all | (1 << c), 0);
      const canonical: Hands = [...h];
      canonical[WEST] = (h[WEST] & ~lowMask) | west;
      canonical[EAST] = (h[EAST] & ~lowMask) | (lowMask & ~west);
      return byLayout.get(canonical.join(',')) ?? -1;
    });
    if (permutation.some((index) => index < 0)) continue;
    if (rows.every((row) => permutation.every((j, i) => row[i] === row[j]))) {
      return Math.min(cards[last] + 1, 8);
    }
  }
  return 0;
}

/** Exactly one x class below the cutoff; every named rank has its own id. */
export function suitplayXClasses(
  layouts: readonly Hands[], rows: readonly ArrayLike<number>[],
): Map<Card, string> {
  const cutoff = suitplayXCutoff(layouts, rows);
  const cards = cardsOf(layouts.reduce((all, h) => all | h[WEST] | h[EAST], 0));
  const low = cards.filter((c) => c < cutoff).reverse().join(',');
  return new Map(cards.map((c) => [c, c < cutoff ? low : String(c)]));
}

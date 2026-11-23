/**
 * Problem generation for the single-suit trainer.
 *
 * The North/South cards are visible to the player; every possible East/West
 * division of the remaining cards is a "layout". The target number of tricks
 * is chosen from the distribution of double-dummy values across those
 * layouts, so that the problem has a non-zero but non-trivial chance of
 * success:
 *
 *  - "push": the largest target that at least half of the layouts can make;
 *  - "safe": a target that every layout can make (a safety play).
 */

import { ALL_CARDS, FULL_MASK, countOf } from './cards';
import { Hands, SOUTH, Seat, solveTricks } from './dd';

export type TargetKind = 'push' | 'safe';

export interface Problem {
  north: number;
  south: number;
  northEntries: number;
  roundLimit: number;
  target: number;
  targetKind: TargetKind;
  /** Share of layouts on which `target` is makeable. */
  successRate: number;
  layoutCount: number;
  /** East/West layouts, in the order used by `ddValues`. */
  layouts: Hands[];
  ddValues: number[];
}

export type Rng = () => number;

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** All East/West divisions of the cards North/South do not hold. */
export function opponentLayouts(north: number, south: number): Hands[] {
  const remaining = FULL_MASK & ~(north | south);
  const cards: number[] = [];
  for (let c = 0; c < 13; c++) if (remaining & (1 << c)) cards.push(c);

  const layouts: Hands[] = [];
  const total = 1 << cards.length;
  for (let subset = 0; subset < total; subset++) {
    let east = 0;
    for (let i = 0; i < cards.length; i++) {
      if (subset & (1 << i)) east |= 1 << cards[i];
    }
    const west = remaining & ~east;
    layouts.push([south, west, north, east]);
  }
  return layouts;
}

export function ddValues(
  layouts: readonly Hands[],
  northEntries: number,
  leader: Seat = SOUTH,
): number[] {
  return layouts.map((hands) => solveTricks(hands, leader, northEntries));
}

function rateAt(values: readonly number[], target: number): number {
  if (values.length === 0) return 0;
  let makeable = 0;
  for (const v of values) if (v >= target) makeable++;
  return makeable / values.length;
}

function highestTarget(values: readonly number[], predicate: (rate: number) => boolean): number {
  const max = Math.max(...values);
  for (let target = max; target >= 1; target--) {
    if (predicate(rateAt(values, target))) return target;
  }
  return 0;
}

/**
 * Deal one problem. Returns `null` when the deal is degenerate (e.g. the
 * opponents own every honour); callers retry with the same Rng.
 */
export function createProblem(rng: Rng = Math.random): Problem | null {
  const totalNs = 8 + Math.floor(rng() * 2); // 8 or 9 visible cards
  const minNorth = Math.max(2, totalNs - 5);
  const maxNorth = Math.min(5, totalNs - 2);
  const northCount = minNorth + Math.floor(rng() * (maxNorth - minNorth + 1));

  const deck = shuffled(ALL_CARDS, rng);
  const northCards = deck.slice(0, northCount);
  const southCards = deck.slice(northCount, totalNs);
  const north = northCards.reduce((m, c) => m | (1 << c), 0);
  const south = southCards.reduce((m, c) => m | (1 << c), 0);

  const roundLimit = Math.min(countOf(north), countOf(south));
  if (roundLimit === 0) return null;

  const northEntries = 1 + Math.floor(rng() * 2); // 1 or 2
  const layouts = opponentLayouts(north, south);
  const dd = ddValues(layouts, northEntries);

  const safeTarget = highestTarget(dd, (r) => r >= 1);
  const pushTarget = highestTarget(dd, (r) => r >= 0.5);
  if (pushTarget === 0) return null;

  // Mix "make the contract" problems with "safety play" problems.
  const targetKind: TargetKind = safeTarget > 0 && rng() < 0.45 ? 'safe' : 'push';
  const target = targetKind === 'safe' ? safeTarget : pushTarget;
  const successRate = rateAt(dd, target);
  if (target <= 0 || successRate <= 0) return null;

  return {
    north,
    south,
    northEntries,
    roundLimit,
    target,
    targetKind,
    successRate,
    layoutCount: layouts.length,
    layouts,
    ddValues: dd,
  };
}

/** Retry until a usable problem is produced. */
export function generateProblem(rng: Rng = Math.random, attempts = 200): Problem {
  for (let i = 0; i < attempts; i++) {
    const problem = createProblem(rng);
    if (problem) return problem;
  }
  throw new Error('could not generate a non-degenerate single-suit problem');
}

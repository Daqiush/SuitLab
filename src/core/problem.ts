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

import { ALL_CARDS, Card, FULL_MASK, cardsOf, countOf } from './cards';
import {
  DoubleDummySolver,
  Hands,
  NORTH,
  SOUTH,
  Seat,
  solveTricks,
} from './dd';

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
 * Best survival rate for each target, measured over the *first* North/South
 * move only. This is the number the UI reports, so that "题目成功率" matches
 * the "当前最优" figure shown on the first turn.
 *
 * Index `t` of the result is the best fraction of layouts a single lead can
 * keep alive for a target of `t` tricks.
 */
function firstMoveCoverage(
  north: number,
  south: number,
  northEntries: number,
  layouts: readonly Hands[],
): number[] {
  const solver = new DoubleDummySolver();
  const valuesByMove: number[][] = [];

  const addMove = (fromNorth: boolean, card: Card) => {
    const south2 = fromNorth ? south : south & ~(1 << card);
    const north2 = fromNorth ? north & ~(1 << card) : north;
    const leader: Seat = fromNorth ? NORTH : SOUTH;
    const entries = fromNorth ? northEntries - 1 : northEntries;
    const values: number[] = [];
    for (const layout of layouts) {
      const hands: Hands = [south2, layout[1], north2, layout[3]];
      values.push(
        solver.solve({ hands, leader, trick: [card], northEntries: entries }).tricks,
      );
    }
    valuesByMove.push(values);
  };

  // The opening lead is always South's: North entries may only be spent after
  // South has won a trick, so they do not enter the first-move statistics.
  for (const card of cardsOf(south)) addMove(false, card);
  void northEntries;

  const maxTarget = Math.max(0, ...valuesByMove.flat());
  const coverage: number[] = new Array(maxTarget + 1).fill(0);
  for (let target = 0; target <= maxTarget; target++) {
    let best = 0;
    for (const values of valuesByMove) {
      let wins = 0;
      for (const value of values) if (value >= target) wins++;
      if (wins > best) best = wins;
    }
    coverage[target] = layouts.length === 0 ? 0 : best / layouts.length;
  }
  return coverage;
}

function highestCoverageTarget(coverage: readonly number[], floor: number): number {
  for (let target = coverage.length - 1; target >= 1; target--) {
    if (coverage[target] >= floor) return target;
  }
  return 0;
}

/**
 * Deal one problem. Returns `null` when the deal is degenerate (e.g. the
 * opponents own every honour); callers retry with the same Rng.
 */
/** Visible N/S card counts and their relative frequency. 7-9 dominate. */
const NS_TOTALS = [6, 7, 8, 9, 10] as const;
const NS_WEIGHTS = [1, 3, 5, 4, 2] as const;

function pickNsTotal(rng: Rng): number {
  const totalWeight = NS_WEIGHTS.reduce((a, b) => a + b, 0);
  let roll = rng() * totalWeight;
  for (let i = 0; i < NS_TOTALS.length; i++) {
    roll -= NS_WEIGHTS[i];
    if (roll < 0) return NS_TOTALS[i];
  }
  return NS_TOTALS[NS_TOTALS.length - 1];
}

export function createProblem(rng: Rng = Math.random): Problem | null {
  const totalNs = pickNsTotal(rng);
  const minNorth = Math.max(2, totalNs - 5);
  const maxNorth = Math.min(6, totalNs - 2);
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
  const coverage = firstMoveCoverage(north, south, northEntries, layouts);

  const safeTarget = highestCoverageTarget(coverage, 1);
  const pushTarget = highestCoverageTarget(coverage, 0.25);
  if (pushTarget === 0) return null;

  // Mix "make the contract" problems with "safety play" problems.
  let target = pushTarget;
  if (safeTarget >= 2 && rng() < 0.5) target = safeTarget;
  const targetKind: TargetKind = (coverage[target] ?? 0) >= 1 ? 'safe' : 'push';
  const successRate = coverage[target] ?? 0;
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

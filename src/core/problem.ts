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
import { DoubleDummySolver, Hands, NORTH, SOUTH, Seat, solveTricks } from './dd';
import { LineSolver, layoutWeights, type LineState } from './line';
import { defenderEquivalenceClasses } from './equivalence';
import type { ProblemPayload } from './solver-protocol';

/** Honest probability that the best line takes `target` tricks. */
function lineSolverFor(
  layouts: readonly Hands[],
  north: number,
  south: number,
  northEntries: number,
  openingLeader: Seat,
  target: number,
): LineSolver {
  return new LineSolver(
    layouts,
    layoutWeights(north, south, layouts),
    target,
    northEntries,
    'low',
    openingLeader,
  );
}

function lineRate(
  layouts: readonly Hands[],
  north: number,
  south: number,
  northEntries: number,
  openingLeader: Seat,
  target: number,
): number {
  return lineSolverFor(layouts, north, south, northEntries, openingLeader, target).probability();
}

export type TargetKind = 'push' | 'safe';

export interface Problem {
  north: number;
  south: number;
  northEntries: number;
  /** North or South leads the first trick (chosen at random when dealing). */
  openingLeader: Seat;
  roundLimit: number;
  target: number;
  targetKind: TargetKind;
  /** Share of layouts on which `target` is makeable. */
  successRate: number;
  layoutCount: number;
  /** East/West layouts, in the order used by `ddValues`. */
  layouts: Hands[];
  ddValues: number[];
  /** Pre-warmed honest line solver, shared with the game (see `line`). */
  line?: LineSolver;
  /**
   * Defensive cards that are interchangeable for this deal (the West-East
   * table's `x` grouping), keyed by card.
   */
  defenderClasses?: Map<Card, number[]>;
  /** Worker handle for measuring the exposed line while the deal is played. */
  solverId?: number;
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
 * move only, plus the raw per-move double-dummy values (used to reject
 * trivial deals).
 *
 * Index `t` of `coverage` is the best fraction of layouts a single lead can
 * keep alive for a target of `t` tricks.
 */
function firstMoveAnalysis(
  north: number,
  south: number,
  northEntries: number,
  layouts: readonly Hands[],
  leader: Seat,
): { coverage: number[]; valuesByMove: number[][] } {
  const solver = new DoubleDummySolver();
  const valuesByMove: number[][] = [];

  const addMove = (leadSeat: Seat, fromNorth: boolean, card: Card, entryLead: boolean) => {
    const south2 = fromNorth ? south : south & ~(1 << card);
    const north2 = fromNorth ? north & ~(1 << card) : north;
    const values: number[] = [];
    for (const layout of layouts) {
      const hands: Hands = [south2, layout[1], north2, layout[3]];
      values.push(
        solver.solve({
          hands,
          leader: leadSeat,
          trick: [card],
          northEntries: entryLead ? northEntries - 1 : northEntries,
        }).tricks,
      );
    }
    valuesByMove.push(values);
  };

  if (leader === NORTH) {
    for (const card of cardsOf(north)) addMove(NORTH, true, card, false);
    // South's entries are unlimited, so South may take the lead for free.
    for (const card of cardsOf(south)) addMove(SOUTH, false, card, false);
  } else {
    for (const card of cardsOf(south)) addMove(SOUTH, false, card, false);
    // North may be asked to lead for the price of one entry.
    if (northEntries > 0) {
      for (const card of cardsOf(north)) addMove(NORTH, true, card, true);
    }
  }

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
  return { coverage, valuesByMove };
}

function highestCoverageTarget(coverage: readonly number[], floor: number): number {
  for (let target = coverage.length - 1; target >= 1; target--) {
    if (coverage[target] >= floor) return target;
  }
  return 0;
}

/**
 * A deal is trivial when there is nothing to decide:
 *  - the target is one trick or less, or
 *  - every legal opening lead keeps the target alive in every layout.
 */
function isTrivialTarget(
  target: number,
  valuesByMove: readonly number[][],
  layoutCount: number,
): boolean {
  if (target <= 1) return true;
  const wins = valuesByMove.map((values) => values.filter((v) => v >= target).length);
  const best = Math.max(0, ...wins);
  if (best === 0) return true;
  if (best === layoutCount && wins.every((w) => w === best)) return true;
  return false;
}

/**
 * Deal one problem. Returns `null` when the deal is degenerate (e.g. the
 * opponents own every honour); callers retry with the same Rng.
 */
/** Visible N/S card counts and their relative frequency. 7-9 dominate. */
const NS_TOTALS = [6, 7, 8, 9, 10] as const;
const NS_WEIGHTS = [1, 3, 5, 4, 2] as const;

/** The top goal is only offered when a single line still covers this much. */
const MIN_TOP_RATE = 0.2;

function pickNsTotal(rng: Rng): number {
  const totalWeight = NS_WEIGHTS.reduce((a, b) => a + b, 0);
  let roll = rng() * totalWeight;
  for (let i = 0; i < NS_TOTALS.length; i++) {
    roll -= NS_WEIGHTS[i];
    if (roll < 0) return NS_TOTALS[i];
  }
  return NS_TOTALS[NS_TOTALS.length - 1];
}

/**
 * North entries: 0, 1, 2 or unlimited. Unlimited ("North can always be
 * reached") has weight 1/2; the three finite values share the other half.
 */
export function pickNorthEntries(rng: Rng): number {
  if (rng() < 0.5) return Number.POSITIVE_INFINITY;
  return Math.min(2, Math.floor(rng() * 3));
}

/** Display helper: `∞` for unlimited entries. */
export function formatEntries(entries: number): string {
  return Number.isFinite(entries) ? String(entries) : '∞';
}

/** Parse the entries field: `∞`, `inf`, `*` or a small integer. */
export function parseEntries(text: string, fallback = 1): number {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  if (/^(∞|inf(inity)?|\*)$/i.test(trimmed)) return Number.POSITIVE_INFINITY;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(13, Math.trunc(value)));
}

interface Analysis {
  roundLimit: number;
  layouts: Hands[];
  dd: number[];
  coverage: number[];
  valuesByMove: number[][];
}

function analyse(
  north: number,
  south: number,
  northEntries: number,
  openingLeader: Seat,
): Analysis {
  // SuitPlay's trick model: the suit is played until the *longer* N/S hand
  // runs out, so a 5-4 fit is analysed over five rounds (the short hand
  // discards on the last round).
  const layouts = opponentLayouts(north, south);
  const dd = ddValues(layouts, northEntries, openingLeader);
  const { coverage, valuesByMove } = firstMoveAnalysis(
    north,
    south,
    northEntries,
    layouts,
    openingLeader,
  );
  return {
    roundLimit: Math.max(countOf(north), countOf(south)),
    layouts,
    dd,
    coverage,
    valuesByMove,
  };
}

function toProblem(
  north: number,
  south: number,
  northEntries: number,
  openingLeader: Seat,
  analysis: Analysis,
  target: number,
  precomputed?: LineSolver,
): Problem | null {
  const line =
    precomputed ?? lineSolverFor(analysis.layouts, north, south, northEntries, openingLeader, target);
  // The headline rate is the best opening move, so it can never disagree with
  // the "当前最优" figure the game shows on the first turn.
  const moves = line.openingMoves();
  const successRate = moves.length > 0 ? Math.max(...moves.map((move) => move.probability)) : 0;
  if (target <= 0 || successRate <= 0) return null;

  // Defender cards that never distinguish a line (SuitPlay renders them as x);
  // 下一分支 and the exposed-line metric both need them.
  const targets = [target - 1, target, target + 1].filter(
    (value) => value >= 1 && value <= analysis.roundLimit,
  );
  const weights = layoutWeights(north, south, analysis.layouts);
  const state: LineState = {
    south,
    north,
    westPlayed: 0,
    eastPlayed: 0,
    leader: openingLeader,
    trick: [],
    entries: northEntries,
    tricksNS: 0,
    tricksPlayed: 0,
  };
  const classIds = defenderEquivalenceClasses(analysis.layouts, weights, state, { targets });
  const defenderClasses = new Map<Card, number[]>();
  for (const [card, id] of classIds) {
    defenderClasses.set(
      card,
      id.split(',').map((value) => Number(value)),
    );
  }

  return {
    north,
    south,
    northEntries,
    openingLeader,
    roundLimit: analysis.roundLimit,
    target,
    targetKind: successRate >= 1 ? 'safe' : 'push',
    successRate,
    layoutCount: analysis.layouts.length,
    layouts: analysis.layouts,
    ddValues: analysis.dd,
    defenderClasses,
    line,
  };
}

/**
 * Build a problem for a specific visible holding (used by the `?n=&s=` URL
 * hook and by tests). The goal is the highest one a single line still covers.
 */
export function problemFromHands(
  north: number,
  south: number,
  northEntries = 1,
  openingLeader?: Seat,
  wantedTarget?: number,
): Problem | null {
  if (countOf(north | south) > 13) return null;
  const leader: Seat = openingLeader ?? (Math.random() < 0.5 ? NORTH : SOUTH);
  const analysis = analyse(north, south, northEntries, leader);
  if (analysis.roundLimit <= 1) return null;

  if (wantedTarget !== undefined) {
    // An explicit goal is honoured as typed: no triviality filter.
    const target = Math.max(1, Math.min(analysis.roundLimit, Math.trunc(wantedTarget)));
    return toProblem(north, south, northEntries, leader, analysis, target);
  }

  const top = highestCoverageTarget(analysis.coverage, MIN_TOP_RATE);
  if (top === 0) return null;
  for (let target = top; target >= 2; target--) {
    if (isTrivialTarget(target, analysis.valuesByMove, analysis.layouts.length)) continue;
    const line = lineSolverFor(analysis.layouts, north, south, northEntries, leader, target);
    if (line.probability() >= MIN_TOP_RATE) {
      return toProblem(north, south, northEntries, leader, analysis, target, line);
    }
  }
  return null;
}

function layoutsOf(analysis: Analysis): Hands[] {
  return analysis.layouts;
}

/** Highest goal this holding can still reach, for UI hints. */
export function bestTargetFor(
  north: number,
  south: number,
  northEntries = 1,
  openingLeader?: Seat,
): number {
  const leader: Seat = openingLeader ?? (Math.random() < 0.5 ? NORTH : SOUTH);
  const analysis = analyse(north, south, northEntries, leader);
  return Math.max(0, ...analysis.valuesByMove.map((values) => Math.max(0, ...values)));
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

  const northEntries = pickNorthEntries(rng);
  const openingLeader: Seat = rng() < 0.5 ? NORTH : SOUTH;
  const analysis = analyse(north, south, northEntries, openingLeader);
  if (analysis.roundLimit <= 1) return null;

  const safeTarget = highestCoverageTarget(analysis.coverage, 1);
  const topTarget = highestCoverageTarget(analysis.coverage, MIN_TOP_RATE);
  if (topTarget === 0) return null;

  // Score the candidate goals with the honest line solver: the highest one
  // that still clears the floor wins.
  const start = rng() < 0.3 && safeTarget >= 2 ? Math.max(safeTarget, topTarget) : topTarget;
  for (let target = start; target >= 2; target--) {
    if (isTrivialTarget(target, analysis.valuesByMove, analysis.layouts.length)) continue;
    const line = lineSolverFor(analysis.layouts, north, south, northEntries, openingLeader, target);
    if (line.probability() >= MIN_TOP_RATE) {
      return toProblem(north, south, northEntries, openingLeader, analysis, target, line);
    }
  }
  return null;
}

/** Retry until a usable problem is produced. */
export function generateProblem(rng: Rng = Math.random, attempts = 200): Problem {
  for (let i = 0; i < attempts; i++) {
    const problem = createProblem(rng);
    if (problem) return problem;
  }
  throw new Error('could not generate a non-degenerate single-suit problem');
}

/**
 * Serializable form of a problem: the class instance is replaced by its
 * snapshot, so the whole payload survives `structuredClone` on the way back
 * from the solver worker.
 */
export function problemToPayload(problem: Problem): ProblemPayload {
  const line =
    problem.line ??
    new LineSolver(
      problem.layouts,
      layoutWeights(problem.north, problem.south, problem.layouts),
      problem.target,
      problem.northEntries,
      'low',
      problem.openingLeader,
    );
  return {
    north: problem.north,
    south: problem.south,
    northEntries: problem.northEntries,
    openingLeader: problem.openingLeader,
    roundLimit: problem.roundLimit,
    target: problem.target,
    targetKind: problem.targetKind,
    successRate: problem.successRate,
    layoutCount: problem.layoutCount,
    layouts: problem.layouts.map((hands) => [...hands] as Hands),
    ddValues: [...problem.ddValues],
    defenderClasses: problem.defenderClasses
      ? [...problem.defenderClasses.entries()].map(([card, members]) => [card, [...members]])
      : undefined,
    lineSnapshot: line.snapshot(),
  };
}

/** Rebuild a problem, with its pre-warmed line solver, from a payload. */
export function problemFromPayload(payload: ProblemPayload): Problem {
  return {
    north: payload.north,
    south: payload.south,
    northEntries: payload.northEntries,
    openingLeader: payload.openingLeader,
    roundLimit: payload.roundLimit,
    target: payload.target,
    targetKind: payload.targetKind,
    successRate: payload.successRate,
    layoutCount: payload.layoutCount,
    layouts: payload.layouts,
    ddValues: payload.ddValues,
    defenderClasses: payload.defenderClasses
      ? new Map(payload.defenderClasses.map(([card, members]) => [card, [...members]]))
      : undefined,
    line: LineSolver.fromSnapshot(payload.lineSnapshot),
  };
}

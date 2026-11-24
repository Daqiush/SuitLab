/**
 * Honest "line" solver: the SuitPlay model.
 *
 * North/South must commit to a policy *without* seeing the East/West cards;
 * they only know their own holding and the cards that have already been
 * played. East/West, on the other hand, defend with full knowledge of the
 * layout (double-dummy optimal).
 *
 * The value computed here is the probability that the best such policy takes
 * at least `target` tricks. Layouts are weighted by their true a-priori
 * probability (vacant places), not uniformly.
 */

import { Card, cardsOf, countOf } from './cards';
import {
  INACTIVE_OUTCOME,
  adversarialMerge,
  pruneFrontier,
  scoreTarget,
  unionFrontiers,
  type StrategyEval,
} from './frontier';
import { nextLead, resolveTrick } from './rules';
import {
  EAST,
  Hands,
  NORTH,
  SOUTH,
  Seat,
  WEST,
  isNorthSouthSeat,
} from './dd';

export interface LineState {
  south: number;
  north: number;
  westPlayed: number;
  eastPlayed: number;
  leader: Seat;
  trick: (Card | null)[];
  entries: number;
  tricksNS: number;
  /** Tricks already completed; used to match an exposed line's decisions. */
  tricksPlayed?: number;
  /** South is void and no North entry is left: every remaining trick is lost. */
  stuck?: boolean;
}

export interface LineMoveValue {
  card: Card;
  fromNorth: boolean;
  entryLead: boolean;
  /** Probability that this move still reaches the target with best play. */
  probability: number;
}

/**
 * One card the player has already committed to, together with the defensive
 * cards that count as the same observation. Forcing applies to the whole class:
 * a defender who played an equivalent card is indistinguishable, so the player
 * would have made the same choice.
 */
export interface ForcedStep {
  /** Tricks completed when the decision was made. */
  trick: number;
  /** Cards already in the trick when the decision was made. */
  length: number;
  fromNorth: boolean;
  card: Card;
  /** Defensive cards (played in that trick) that count as the same observation. */
  classMembers: Card[];
}

/**
 * Plain-data form of a pre-warmed solver. Everything here survives
 * `structuredClone`, so the solver worker can hand a solved problem back to
 * the main thread without re-running the root search.
 */
export interface LineSolverSnapshot {
  layouts: Hands[];
  weights: number[];
  target: number;
  northEntries: number;
  tieBreak: TieBreak;
  openingLeader: Seat;
  /** Serialised frontier memo: [state key, pruned strategy frontier]. */
  frontierMemo: [string, StrategyEval[]][];
}

export type TieBreak = 'low' | 'adversarial';

const COMB: number[][] = (() => {
  const table: number[][] = [];
  for (let n = 0; n <= 26; n++) {
    table[n] = [1];
    for (let k = 1; k <= n; k++) {
      table[n][k] = (table[n - 1]?.[k - 1] ?? 0) + (table[n - 1]?.[k] ?? 0);
    }
  }
  return table;
})();

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  return COMB[n]?.[k] ?? 0;
}

/**
 * A-priori probability of each layout: a specific division where West holds
 * `j` of the missing suit cards has C(26 - missing, 13 - j) completions, out
 * of C(26, 13) possible East/West deals.
 */
export function layoutWeights(
  north: number,
  south: number,
  layouts: readonly Hands[],
): number[] {
  const missing = 13 - countOf(north) - countOf(south);
  const other = 26 - missing;
  return layouts.map((hands) => choose(other, 13 - countOf(hands[WEST])));
}

export function totalLayoutWeight(weights: readonly number[]): number {
  return weights.reduce((a, b) => a + b, 0);
}

export class LineSolver {
  private readonly weights: number[];
  private readonly total: number;
  private readonly frontierMemo = new Map<string, StrategyEval[]>();
  /** Cards the exposed line has already committed to (see `rateAlongPath`). */
  private forcedPath: readonly ForcedStep[] = [];

  constructor(
    private readonly layouts: readonly Hands[],
    weights: readonly number[],
    private readonly target: number,
    private readonly northEntries = 1,
    private readonly tieBreak: TieBreak = 'low',
    private readonly openingLeader: Seat = SOUTH,
  ) {
    this.weights = [...weights];
    this.total = totalLayoutWeight(this.weights);
  }

  static fromHands(
    north: number,
    south: number,
    layouts: readonly Hands[],
    northEntries: number,
    target: number,
    tieBreak: TieBreak = 'low',
    openingLeader: Seat = SOUTH,
  ): LineSolver {
    return new LineSolver(
      layouts,
      layoutWeights(north, south, layouts),
      target,
      northEntries,
      tieBreak,
      openingLeader,
    );
  }

  probability(): number {
    if (this.total === 0) return 0;
    const belief = this.layouts.map((_, i) => i);
    const value = this.frontierValue(belief, this.initialState());
    return value / this.total;
  }

  /**
   * Global success rate of "the exposed path already played, then optimal play",
   * measured over *every* layout and against best defence. An empty path is the
   * problem's own rate, and a path that only contains optimal cards keeps it.
   */
  rateAlongPath(path: readonly ForcedStep[], state?: LineState): number {
    if (this.total === 0) return 0;
    const belief = this.layouts.map((_, i) => i);
    this.forcedPath = path;
    try {
      const frontier = this.frontierSearch(belief, state ?? this.initialState());
      let best = 0;
      for (const evaluation of frontier) {
        best = Math.max(best, scoreTarget(evaluation, this.weights, 1));
      }
      return best / this.total;
    } finally {
      this.forcedPath = [];
    }
  }

  /**
   * Per-layout outcome (1 = target reached) of the exposed line, evaluated from
   * `state` with optimal play everywhere the line is silent. Layouts outside
   * `belief` are inactive (-1); see `rateAlongPath` for the scalar form.
   */
  outcomesAlongPath(
    path: readonly ForcedStep[],
    belief: readonly number[],
    state?: LineState,
  ): Int8Array {
    const list = belief.slice();
    if (list.length === 0) {
      const empty = new Int8Array(this.layouts.length);
      empty.fill(INACTIVE_OUTCOME);
      return empty;
    }
    this.forcedPath = path;
    try {
      const frontier = this.frontierSearch(list, state ?? this.initialState());
      let best: StrategyEval | null = null;
      let bestScore = -1;
      for (const evaluation of frontier) {
        const score = scoreTarget(evaluation, this.weights, 1);
        if (score > bestScore) {
          bestScore = score;
          best = evaluation;
        }
      }
      if (best) return best.outcomes;
      const empty = new Int8Array(this.layouts.length);
      empty.fill(INACTIVE_OUTCOME);
      return empty;
    } finally {
      this.forcedPath = [];
    }
  }

  /** The card this node must play, when the exposed path pins it. */
  private forcedCard(state: LineState, seat: Seat): Card | null {
    if (this.forcedPath.length === 0) return null;
    const observed = this.observedDefenderCard(state);
    const fromNorth = seat === NORTH;
    for (const step of this.forcedPath) {
      if (step.trick !== (state.tricksPlayed ?? 0) || step.length !== state.trick.length) continue;
      if (step.fromNorth !== fromNorth) continue;
      if (observed !== null && !step.classMembers.includes(observed)) continue;
      return step.card;
    }
    return null;
  }

  /** Stable signature of the forced path, so the memo cannot mix forcings. */
  private forcedSignature(): string {
    if (this.forcedPath.length === 0) return '';
    return this.forcedPath
      .map(
        (step) =>
          `${step.trick}.${step.length}.${step.fromNorth ? 'N' : 'S'}.${step.card}.` +
          `${[...step.classMembers].sort((a, b) => a - b).join('-')}`,
      )
      .join('_');
  }

  /** The defensive card already in this trick, if any (same observation). */  private observedDefenderCard(state: LineState): Card | null {
    let found: Card | null = null;
    for (let index = 0; index < state.trick.length; index++) {
      const card = state.trick[index];
      if (card === null) continue;
      const seat = ((state.leader + index) % 4) as Seat;
      if (!isNorthSouthSeat(seat)) found = card;
    }
    return found;
  }

  /** Plain-data snapshot of the warmed solver, safe to send to another thread. */
  snapshot(): LineSolverSnapshot {
    return {
      layouts: this.layouts.map((hands) => [...hands] as Hands),
      weights: [...this.weights],
      target: this.target,
      northEntries: this.northEntries,
      tieBreak: this.tieBreak,
      openingLeader: this.openingLeader,
      frontierMemo: [...this.frontierMemo.entries()],
    };
  }

  /** Rebuild a solver from a snapshot, keeping its warmed frontier memo. */
  static fromSnapshot(snapshot: LineSolverSnapshot): LineSolver {
    const solver = new LineSolver(
      snapshot.layouts,
      snapshot.weights,
      snapshot.target,
      snapshot.northEntries,
      snapshot.tieBreak,
      snapshot.openingLeader,
    );
    for (const [key, frontier] of snapshot.frontierMemo) {
      solver.frontierMemo.set(key, frontier);
    }
    return solver;
  }

  /** Honest success probability from a belief set and a position (game hook). */
  probabilityFor(belief: readonly number[], state: LineState): number {
    if (belief.length === 0) return 0;
    const list = belief.slice();
    const total = this.weightOf(list);
    if (total === 0) return 0;
    return this.frontierValue(list, state) / total;
  }

  /**
   * Layouts in `belief` that the optimal policy wins from this position.
   * This is what decides whether the hidden distribution cooperates (the
   * chosen line wins that layout) or betrays (it does not).
   */
  successSet(belief: readonly number[], state: LineState): number[] {
    if (belief.length === 0) return [];
    const list = belief.slice();
    const frontier = this.frontierSearch(list, state);
    let best: StrategyEval | null = null;
    let bestScore = 0;
    for (const evaluation of frontier) {
      let score = 0;
      for (const index of list) {
        if (evaluation.outcomes[index] >= 1) score += this.weights[index];
      }
      if (best === null || score > bestScore) {
        best = evaluation;
        bestScore = score;
      }
    }
    if (best === null || bestScore <= 0) return [];
    const winner: StrategyEval = best;
    return list.filter((index) => winner.outcomes[index] >= 1);
  }


  /** Probability of each legal opening lead (for the opening leader's side). */
  openingMoves(): LineMoveValue[] {
    const belief = this.layouts.map((_, i) => i);
    const state = this.initialState();
    const moves: LineMoveValue[] = [];
    const seat = this.openingLeader;
    if (!isNorthSouthSeat(seat)) return moves;

    const rate = (next: LineState): number => this.frontierValue(belief, next) / this.total;

    const hand = seat === NORTH ? state.north : state.south;
    for (const card of cardsOf(hand)) {
      moves.push({
        card,
        fromNorth: seat === NORTH,
        entryLead: false,
        probability: rate(this.push(state, seat, card)),
      });
    }

    // North is on lead: South may take over for free, so South's leads count too.
    if (seat === NORTH && state.south !== 0) {
      for (const card of cardsOf(state.south)) {
        moves.push({
          card,
          fromNorth: false,
          entryLead: false,
          probability: rate(this.push({ ...state, leader: SOUTH }, SOUTH, card)),
        });
      }
    }

    // South is on lead: North may lead for the price of one entry.
    if (seat === SOUTH && state.entries > 0 && state.north !== 0) {
      for (const card of cardsOf(state.north)) {
        moves.push({
          card,
          fromNorth: true,
          entryLead: true,
          probability: rate(this.entryLead(state, card)),
        });
      }
    }
    return moves;
  }

  private initialState(): LineState {
    return {
      south: this.layouts[0][SOUTH],
      north: this.layouts[0][NORTH],
      westPlayed: 0,
      eastPlayed: 0,
      leader: this.openingLeader,
      trick: [],
      entries: this.northEntries,
      tricksNS: 0,
      tricksPlayed: 0,
    };
  }

  private weightOf(belief: readonly number[]): number {
    let sum = 0;
    for (const index of belief) sum += this.weights[index];
    return sum;
  }

  private frontierValue(belief: number[], state: LineState): number {
    const frontier = this.frontierSearch(belief, state);
    let best = 0;
    for (const evaluation of frontier) {
      best = Math.max(best, scoreTarget(evaluation, this.weights, 1));
    }
    return best;
  }

  private frontierSearch(belief: number[], state: LineState): StrategyEval[] {
    if (belief.length === 0) return [];
    if (state.tricksNS >= this.target) return [this.terminalEvaluation(belief, 1)];
    if (state.stuck) return [this.terminalEvaluation(belief, 0)];
    if (state.trick.length === 4) return this.frontierSearch(belief, this.finishTrick(state));
    if (state.trick.length === 0 && state.south === 0 && state.north === 0) {
      return [this.terminalEvaluation(belief, 0)];
    }

    const normalised = this.normaliseLead(state);
    const key = `f${this.forcedSignature()}|${this.key(belief, normalised)}`;
    const cached = this.frontierMemo.get(key);
    if (cached) return cached;

    const seat = ((normalised.leader + normalised.trick.length) % 4) as Seat;
    const result = isNorthSouthSeat(seat)
      ? this.frontierNorthSouth(belief, normalised, seat)
      : this.frontierDefender(belief, normalised, seat);

    if (this.frontierMemo.size > 200_000) this.frontierMemo.clear();
    this.frontierMemo.set(key, result);
    return result;
  }

  private terminalEvaluation(belief: readonly number[], outcome: 0 | 1): StrategyEval {
    const outcomes = new Int8Array(this.layouts.length);
    outcomes.fill(INACTIVE_OUTCOME);
    for (const index of belief) outcomes[index] = outcome;
    return { outcomes, constraint: '' };
  }

  private frontierNorthSouth(belief: number[], state: LineState, seat: Seat): StrategyEval[] {
    // An exposed line pins this node: play the card the player committed to,
    // even if it is not optimal, so the rate reflects the line as played.
    const forced = this.forcedCard(state, seat);
    if (forced !== null && ((seat === NORTH ? state.north : state.south) & (1 << forced)) !== 0) {
      return this.frontierSearch(belief, this.push(state, seat, forced));
    }

    const alternatives: StrategyEval[][] = [];
    const hand = seat === NORTH ? state.north : state.south;
    if (hand === 0) alternatives.push(this.frontierSearch(belief, this.push(state, seat, null)));
    else {
      for (const card of cardsOf(hand)) {
        alternatives.push(this.frontierSearch(belief, this.push(state, seat, card)));
      }
    }

    if (state.trick.length === 0 && state.leader === SOUTH && state.entries > 0 && state.north !== 0) {
      for (const card of cardsOf(state.north)) {
        alternatives.push(this.frontierSearch(belief, this.entryLead(state, card)));
      }
    }
    if (state.trick.length === 0 && state.leader === NORTH && state.south !== 0) {
      for (const card of cardsOf(state.south)) {
        alternatives.push(
          this.frontierSearch(belief, this.push({ ...state, leader: SOUTH }, SOUTH, card)),
        );
      }
    }
    return unionFrontiers(...alternatives);
  }

  private frontierDefender(belief: number[], state: LineState, seat: Seat): StrategyEval[] {
    const observations = new Map<string, { card: Card | null; belief: number[] }>();
    for (const index of belief) {
      const hand = this.handsFor(index, state)[seat];
      const cards: (Card | null)[] = hand === 0 ? [null] : cardsOf(hand);
      for (const card of cards) {
        const key = card === null ? 'x' : card.toString(36);
        const observation = observations.get(key);
        if (observation) observation.belief.push(index);
        else observations.set(key, { card, belief: [index] });
      }
    }

    const ordered = [...observations.values()].sort(
      (left, right) => (left.card ?? -1) - (right.card ?? -1),
    );
    let policies: StrategyEval[] = [];
    for (const observation of ordered) {
      const branch = this.frontierSearch(
        observation.belief,
        this.push(state, seat, observation.card),
      );
      if (policies.length === 0) {
        policies = branch;
        continue;
      }

      const combined: StrategyEval[] = [];
      for (const policy of policies) {
        for (const continuation of branch) {
          combined.push(adversarialMerge(policy, continuation, ''));
        }
      }
      policies = pruneFrontier(combined);
    }
    return policies;
  }

  private handsFor(index: number, state: LineState): Hands {
    const layout = this.layouts[index];
    return [
      state.south,
      layout[WEST] & ~state.westPlayed,
      state.north,
      layout[EAST] & ~state.eastPlayed,
    ];
  }

  private normaliseLead(state: LineState): LineState {
    if (state.trick.length !== 0) return state;
    if (state.leader !== NORTH && state.leader !== SOUTH) return state;
    const hand = state.leader === NORTH ? state.north : state.south;
    if (hand !== 0) return state;
    return { ...state, leader: state.leader === NORTH ? SOUTH : NORTH };
  }

  private push(state: LineState, seat: Seat, card: Card | null): LineState {
    const next: LineState = {
      ...state,
      trick: [...state.trick, card],
    };
    if (card === null) return next;
    if (seat === NORTH) next.north &= ~(1 << card);
    else if (seat === SOUTH) next.south &= ~(1 << card);
    else if (seat === WEST) next.westPlayed |= 1 << card;
    else next.eastPlayed |= 1 << card;
    return next;
  }

  private entryLead(state: LineState, card: Card): LineState {
    const next = this.push({ ...state, leader: NORTH, entries: state.entries - 1 }, NORTH, card);
    return next;
  }

  private finishTrick(state: LineState): LineState {
    const resolved = resolveTrick(state.leader, state.trick);
    if (!resolved) return { ...state, trick: [] };
    const { winner, nsTrick } = resolved;
    const tricksNS = state.tricksNS + nsTrick;

    const next = nextLead(winner, state.north, state.south, state.entries);
    return {
      ...state,
      leader: next.leader,
      trick: [],
      entries: next.entries,
      tricksNS,
      tricksPlayed: (state.tricksPlayed ?? 0) + 1,
      stuck: state.stuck || next.stuck,
    };
  }

  private key(belief: readonly number[], state: LineState): string {
    let signature = '';
    for (let i = 0; i < belief.length; i += 8) {
      let word = 0;
      for (let j = 0; j < 8 && i + j < belief.length; j++) word = word * 131 + belief[i + j] + 1;
      signature += `${word.toString(36)}.`;
    }
    const trick = state.trick.map((c) => (c == null ? 'x' : c.toString(36))).join('');
    return `${signature}|${state.south},${state.north},${state.westPlayed},${state.eastPlayed}|${state.leader}|${trick}|${state.entries}|${state.tricksNS}`;
  }
}

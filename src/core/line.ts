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
  DoubleDummySolver,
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
  private readonly solver = new DoubleDummySolver();
  private readonly memo = new Map<string, number>();
  private readonly weights: number[];
  private readonly total: number;
  private readonly frontierMemo = new Map<string, StrategyEval[]>();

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
    this.resetBudgets();
    return this.winSet(belief.slice(), state);
  }

  private readonly winMemo = new Map<string, number[]>();
  /** Defence policy selected when evaluating a belief, indexed by layout. */
  private readonly defenderPolicies = new Map<string, Map<number, Card | null>>();
  /** Work budget for the exhaustive defender tie-break, reset per entry call. */
  private localSearchBudget = 20000;
  private exactPartitionBudget = 20000;
  private readonly exactBudget = 20000;

  private winSet(belief: number[], state: LineState): number[] {
    if (belief.length === 0) return [];
    if (state.tricksNS >= this.target) return belief;
    if (state.trick.length === 4) return this.winSet(belief, this.finishTrick(state));
    if (state.trick.length === 0 && state.south === 0 && state.north === 0) return [];

    const normalised = this.normaliseLead(state);
    const key = `w${this.key(belief, normalised)}`;
    const cached = this.winMemo.get(key);
    if (cached) return cached;

    const seat = ((normalised.leader + normalised.trick.length) % 4) as Seat;
    let result: number[];

    if (isNorthSouthSeat(seat)) {
      const hand = seat === NORTH ? normalised.north : normalised.south;
      let bestValue = -1;
      let bestState: LineState | null = null;
      const consider = (candidate: LineState) => {
        const value = this.search(belief, candidate);
        if (value > bestValue) {
          bestValue = value;
          bestState = candidate;
        }
      };

      if (hand === 0) consider(this.push(normalised, seat, null));
      else for (const card of cardsOf(hand)) consider(this.push(normalised, seat, card));

      if (
        normalised.trick.length === 0 &&
        normalised.leader === SOUTH &&
        normalised.entries > 0 &&
        normalised.north !== 0
      ) {
        for (const card of cardsOf(normalised.north)) consider(this.entryLead(normalised, card));
      }
      if (normalised.trick.length === 0 && normalised.leader === NORTH && normalised.south !== 0) {
        for (const card of cardsOf(normalised.south)) {
          consider(this.push({ ...normalised, leader: SOUTH }, SOUTH, card));
        }
      }

      result = bestState ? this.winSet(belief, bestState as LineState) : [];
    } else {
      const policyKey = this.key(belief, normalised);
      if (!this.defenderPolicies.has(policyKey)) this.defenderValue(belief, normalised, seat);
      const policy = this.defenderPolicies.get(policyKey);
      const groups = new Map<string, number[]>();
      for (const index of belief) {
        const card = policy?.get(index) ?? this.defenderOptions(index, normalised, seat)[0] ?? null;
        const groupKey = card === null ? 'x' : String(card);
        const list = groups.get(groupKey);
        if (list) list.push(index);
        else groups.set(groupKey, [index]);
      }
      result = [];
      for (const [groupKey, indices] of groups) {
        const card = groupKey === 'x' ? null : Number(groupKey);
        result.push(...this.winSet(indices, this.push(normalised, seat, card)));
      }
    }

    if (this.winMemo.size > 200_000) this.winMemo.clear();
    this.winMemo.set(key, result);
    return result;
  }

  /** Probability of each legal opening lead (for the opening leader's side). */
  openingMoves(): LineMoveValue[] {
    this.resetBudgets();
    const belief = this.layouts.map((_, i) => i);
    const state = this.initialState();
    const moves: LineMoveValue[] = [];
    const seat = this.openingLeader;
    const hand = seat === NORTH ? state.north : state.south;
    if (!isNorthSouthSeat(seat)) return moves;
    for (const card of cardsOf(hand)) {
      const value = this.frontierValue(belief, this.push(state, seat, card));
      moves.push({
        card,
        fromNorth: seat === NORTH,
        entryLead: false,
        probability: value / this.total,
      });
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
    };
  }

  private weightOf(belief: readonly number[]): number {
    let sum = 0;
    for (const index of belief) sum += this.weights[index];
    return sum;
  }

  private resetBudgets(): void {
    this.localSearchBudget = this.exactBudget;
    this.exactPartitionBudget = this.exactBudget;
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
    const key = `f${this.key(belief, normalised)}`;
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

  private search(belief: number[], state: LineState): number {
    if (state.stuck) {
      return state.tricksNS >= this.target ? this.weightOf(belief) : 0;
    }
    if (state.tricksNS >= this.target) return this.weightOf(belief);

    if (state.trick.length === 4) {
      return this.search(belief, this.finishTrick(state));
    }
    if (state.trick.length === 0 && state.south === 0 && state.north === 0) return 0;

    const normalised = this.normaliseLead(state);
    const key = this.key(belief, normalised);
    const cached = this.memo.get(key);
    if (cached !== undefined) return cached;

    const seat = ((normalised.leader + normalised.trick.length) % 4) as Seat;
    let result: number;

    if (isNorthSouthSeat(seat)) {
      result = this.northSouthValue(belief, normalised, seat);
    } else {
      result = this.defenderValue(belief, normalised, seat);
    }

    if (this.memo.size > 400_000) this.memo.clear();
    this.memo.set(key, result);
    return result;
  }

  private northSouthValue(belief: number[], state: LineState, seat: Seat): number {
    const hand = seat === NORTH ? state.north : state.south;
    if (hand === 0) return this.search(belief, this.push(state, seat, null));

    let best = 0;
    for (const card of cardsOf(hand)) {
      best = Math.max(best, this.search(belief, this.push(state, seat, card)));
    }

    // South is on lead: North may be asked to lead for the price of one entry.
    if (state.trick.length === 0 && state.leader === SOUTH && state.entries > 0 && state.north !== 0) {
      for (const card of cardsOf(state.north)) {
        best = Math.max(best, this.search(belief, this.entryLead(state, card)));
      }
    }

    // North is on lead: South's entries are unlimited, so South may lead instead.
    if (state.trick.length === 0 && state.leader === NORTH && state.south !== 0) {
      for (const card of cardsOf(state.south)) {
        best = Math.max(
          best,
          this.search(belief, this.push({ ...state, leader: SOUTH }, SOUTH, card)),
        );
      }
    }
    return best;
  }

  private defenderValue(belief: number[], state: LineState, seat: Seat): number {
    const options = belief.map((index) => this.defenderOptions(index, state, seat));
    const keyOf = (card: Card | null): string => (card === null ? 'x' : String(card));
    const valueOf = (card: Card | null, indices: number[]): number =>
      this.search(indices, this.push(state, seat, card));

    // Fast path: every layout has a single double-dummy optimal card, so the
    // defence has no choice and nothing can leak.
    let hasTie = false;
    for (const list of options) {
      if (list.length > 1) {
        hasTie = true;
        break;
      }
    }

    const assign: (Card | null)[] = options.map((list) => list[0] ?? null);
    const remember = (choices: readonly (Card | null)[]): void => {
      if (this.defenderPolicies.size > 400_000) this.defenderPolicies.clear();
      this.defenderPolicies.set(
        this.key(belief, state),
        new Map(belief.map((index, i) => [index, choices[i]])),
      );
    };
    const groups = new Map<string, { card: Card | null; indices: number[] }>();
    assign.forEach((card, i) => {
      const key = keyOf(card);
      const group = groups.get(key);
      if (group) group.indices.push(belief[i]);
      else groups.set(key, { card, indices: [belief[i]] });
    });
    const values = new Map<string, number>();
    for (const [key, group] of groups) values.set(key, valueOf(group.card, group.indices));
    let current = 0;
    for (const value of values.values()) current += value;
    if (!hasTie) {
      remember(assign);
      return current;
    }

    // Double-dummy equal cards need not be information-equivalent: the card
    // shown partitions the hidden layouts, changing declarer's later policy.
    // For small decision sets compare complete observable partitions, since
    // changing two layouts together can help even when neither change alone
    // does. Bound the number of partitions to keep interactive searches fast.
    let partitions = 1;
    for (const list of options) {
      partitions *= list.length;
      if (partitions > 64) break;
    }
    if (partitions <= 64 && partitions <= this.exactPartitionBudget) {
      this.exactPartitionBudget -= partitions;
      const partition = new Map<string, number[]>();
      let minimum = current;
      const candidate = assign.slice();
      let bestAssignment = assign.slice();
      const visit = (position: number): void => {
        if (position === belief.length) {
          let sum = 0;
          for (const [card, indices] of partition) {
            sum += valueOf(card === 'x' ? null : Number(card), indices);
            if (sum >= minimum) return;
          }
          minimum = sum;
          bestAssignment = candidate.slice();
          return;
        }
        for (const card of options[position]) {
          candidate[position] = card;
          const key = keyOf(card);
          let group = partition.get(key);
          if (!group) {
            group = [];
            partition.set(key, group);
          }
          group.push(belief[position]);
          visit(position + 1);
          group.pop();
          if (group.length === 0) partition.delete(key);
        }
      };
      visit(0);
      remember(bestAssignment);
      return minimum;
    }

    // Larger decisions use local search. Only the two touched observable
    // branches are re-evaluated for each candidate reassignment.
    let trials = 0;
    const budget = this.localSearchBudget;
    for (let pass = 0; pass < 3 && trials < budget; pass++) {
      let improved = false;
      for (let i = 0; i < belief.length && trials < budget; i++) {
        const from = assign[i];
        const fromKey = keyOf(from);
        for (const alt of options[i]) {
          if (alt === from || trials >= budget) continue;
          trials++;
          const toKey = keyOf(alt);
          const fromGroup = groups.get(fromKey);
          if (!fromGroup) break;
          const toGroup = groups.get(toKey);
          const restFrom = fromGroup.indices.filter((index) => index !== belief[i]);
          const nextTo = toGroup ? [...toGroup.indices, belief[i]] : [belief[i]];
          const vFrom = restFrom.length > 0 ? valueOf(fromGroup.card, restFrom) : 0;
          const vTo = valueOf(alt, nextTo);
          const before = (values.get(fromKey) ?? 0) + (toGroup ? values.get(toKey) ?? 0 : 0);
          const after = vFrom + vTo;
          if (after < before - 1e-9) {
            fromGroup.indices = restFrom;
            if (toGroup) toGroup.indices = nextTo;
            else groups.set(toKey, { card: alt, indices: nextTo });
            if (restFrom.length > 0) values.set(fromKey, vFrom);
            else {
              values.delete(fromKey);
              groups.delete(fromKey);
            }
            values.set(toKey, vTo);
            current += after - before;
            assign[i] = alt;
            improved = true;
            break;
          }
        }
      }
      if (!improved) break;
    }
    this.localSearchBudget = Math.max(0, budget - trials);
    remember(assign);
    return current;
  }

  private defenderOptions(index: number, state: LineState, seat: Seat): (Card | null)[] {
    const hands = this.handsFor(index, state);
    const remaining = hands[seat];
    if (remaining === 0) return [null];

    const values = this.solver.values({
      hands,
      leader: state.leader,
      trick: state.trick,
      northEntries: state.entries,
    });

    let best = Infinity;
    const options: Card[] = [];
    for (const [card, value] of values) {
      if (value < best) {
        best = value;
        options.length = 0;
        options.push(card);
      } else if (value === best) {
        options.push(card);
      }
    }
    options.sort((a, b) => a - b);
    return options;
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

/**
 * Game engine for the single-suit trainer.
 *
 * The East/West cards are never fixed up front. The engine keeps the set of
 * layouts that are still consistent with every card the defenders have shown,
 * and judges each North/South card by how many of those layouts it keeps
 * alive. An optimal card makes the engine continue from a winning layout;
 * a suboptimal card is immediately refuted by a layout in which it cannot
 * reach the target.
 *
 * The default legacy mode selects East/West cards synchronously. The opt-in
 * dynamic mode pauses before each defender action so a worker can supply the
 * rational choices frozen at that public decision.
 */

import { Card, cardsOf, countOf } from './cards';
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
import { Problem } from './problem';
import { LineSolver, LineState, layoutWeights, type ForcedStep } from './line';
import { mulberry32 } from './rng';
import { defensiveActionClassKey, distinctEqualValueObservations } from './equivalence';
import { RationalHistory, type DefensiveAction } from './rational-history';
import { fineRouteKey } from './plan-recover';

export type GameStatus = 'playing' | 'success' | 'failed' | 'halted';

export interface MoveOption {
  fromNorth: boolean;
  /** True when North is asked to lead after South won, spending an entry. */
  entryLead: boolean;
  /** True when North is on lead and South takes over for free. */
  freeLeadFromSouth: boolean;
  card: Card;
  /** Layouts (among the currently possible ones) where this move keeps the target alive. */
  wins: number;
  total: number;
  winRate: number;
  optimal: boolean;
}

export interface GameView {
  north: number;
  south: number;
  eastPlayed: number;
  westPlayed: number;
  leader: Seat;
  trick: readonly (Card | null)[];
  tricksNS: number;
  tricksPlayed: number;
  target: number;
  northEntries: number;
  possibleLayouts: number;
  status: GameStatus;
  message: string;
  bestWinRate: number;
  awaitingClear: boolean;
  /** Set when the player left the best line (rate vs best rate). */
  deviation: { rate: number; bestRate: number } | null;
  /** Completed tricks, oldest first. */
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}

interface MoveContext {
  south: number;
  north: number;
  leader: Seat;
  entries: number;
  trick: (Card | null)[];
}

/** Everything needed to put the deal back to the start of a trick. */
interface GameSnapshot {
  rationalHistory: RationalHistory;
  north: number;
  south: number;
  eastPlayed: number;
  westPlayed: number;
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  tricksPlayed: number;
  northEntries: number;
  possible: number[];
  consistent: number[];
  status: GameStatus;
  message: string;
  refutation: number | null;
  deviation: { rate: number; bestRate: number } | null;
  awaitingClear: boolean;
  stuckAfterClear: boolean;
  trickLeader: Seat;
  tricks: { leader: Seat; cards: (Card | null)[] }[];
  measuredRate: number | null;
  ledger: number | null;
  branchPlan: number[];
  branchChoices: number[];
  postponedChoices: number[][];
  tieCursor: number;
}

/** Small deterministic PRNG, used to shuffle tie branches reproducibly. */
export class Game {
  readonly problem: Problem;
  readonly solver = new DoubleDummySolver();

  north: number;
  south: number;
  eastPlayed = 0;
  westPlayed = 0;
  leader: Seat = SOUTH;
  trick: (Card | null)[] = [];
  tricksNS = 0;
  tricksPlayed = 0;
  northEntries: number;
  /**
   * Legacy scripted belief, or historical rational support in dynamic mode.
   * It drives the actual defensive cards, never the already-booked rate.
   */
  possible: number[];
  private rationalHistory: RationalHistory;
  /**
   * Belief narrowed *only* by the cards actually played (what a follow proves
   * impossible). 当前最优 and 可能分布 are computed over this set, so neither
   * the engine's cooperation nor the player's slips edit the statistics.
   */
  consistent: number[];
  status: GameStatus = 'playing';
  message = '';

  /** Layout pinned by the legacy engine after a suboptimal declarer card. */
  refutation: number | null = null;

  /** First suboptimal card played: its rate versus the best rate. */
  deviation: { rate: number; bestRate: number } | null = null;

  /** A finished trick stays on the table until the player clears it. */
  awaitingClear = false;
  /** A stuck entry position settles only after its completed trick is collected. */
  private stuckAfterClear = false;

  /** Seat that led the trick currently shown on the table. */
  trickLeader: Seat = SOUTH;

  /** Position before each North/South card, so 回退 can step back. */
  private history: GameSnapshot[] = [];

  /** Completed tricks, in order (leader plus the four cards actually played). */
  tricks: { leader: Seat; cards: (Card | null)[] }[] = [];

  /**
   * Cards North/South have already committed to, in order. The 当前最优 metric
   * is the global rate of "this exposed line, then optimal play": layouts the
   * observations have ruled out are scored as if we had played them ideally,
   * and they stay in the denominator.
   */
  private exposedPath: ForcedStep[] = [];
  private priorWins: Set<number> | null = null;
  private layoutWeightsCache: number[] | null = null;
  private bestRateCache: { key: string; value: number } | null = null;
  /** Bumped whenever the scripted belief changes, so caches key on it. */
  private beliefVersion = 0;
  /**
   * Bumped whenever the *position* moves on (a card is played, or state is
   * restored). An asynchronous route answer is tagged with the version it was
   * requested for and ignored once this moves past it (HANDOFF §13.54).
   */
  private positionVersion = 0;
  /**
   * Unique per `Game` object. A new deal also starts at version 0, so an answer
   * must be matched on the instance as well as the version (HANDOFF §13.65).
   */
  private static nextInstanceId = 1;
  readonly instanceId: number = Game.nextInstanceId++;
  /** Last `options()` result, keyed by belief version plus visible state. */
  private optionsCache: { key: string; value: MoveOption[] } | null = null;
  /** Last measured exposed-line rate (set by the worker result or locally). */
  measuredRate: number | null = null;
  /** Rate the current move started from, for the deviation message. */
  private pendingRateBase: number | null = null;
  /**
   * Cumulative proportional ledger: each mistake scales the whole previous
   * rate by `chosen / best` under the current belief. Thus already-excluded
   * layouts lose the same proportion as layouts still in play. Tied-optimal
   * cards leave the ledger unchanged; observations alone never change it.
   */
  private ledger: number | null = null;

  /**
   * Tie-branch bookkeeping. Whenever the defence (or the resulting
   * distribution) has several equally good choices, one is picked at random
   * and remembered here, so the player can walk the other branches later.
   */
  branchPlan: number[] = [];
  branchChoices: number[] = [];
  /** Indices in the ORIGINAL node shuffle; classification never renumbers it. */
  private postponedChoices: number[][] = [];
  /** Unvisited alternatives discovered on already played public paths. */
  private pendingBranchPlans: number[][] = [];
  private postponedBranchPlans = new Set<string>();
  private seenBranchPlans = new Set<string>();
  private observedBranchPrefixes = new Set<string>();
  private branchRng: () => number;
  private tieCursor = 0;
  private randomiseTies = true;

  /** Tests flip this off to make tie-breaking deterministic. */
  static randomiseTiesByDefault = true;

  constructor(problem: Problem) {
    this.problem = problem;
    const branchSeed = (
      Math.imul(problem.north, 2654435761) ^
      Math.imul(problem.south, 2246822519) ^
      Math.imul(problem.target, 3266489917)
    ) >>> 0;
    this.branchRng = mulberry32(branchSeed);
    this.randomiseTies = Game.randomiseTiesByDefault;
    this.north = problem.north;
    this.south = problem.south;
    this.northEntries = problem.northEntries;
    this.leader = problem.openingLeader;
    this.possible = problem.layouts.map((_, i) => i);
    this.rationalHistory = new RationalHistory(this.possible);
    this.beliefVersion += 1;
    this.consistent = problem.layouts.map((_, i) => i);
  }

  /** Restart the deal, replaying the same tie choices given by `plan`. */
  restart(plan: number[] = []): void {
    this.positionVersion += 1;
    this.north = this.problem.north;
    this.south = this.problem.south;
    this.eastPlayed = 0;
    this.westPlayed = 0;
    this.leader = this.problem.openingLeader;
    this.trick = [];
    this.tricksNS = 0;
    this.tricksPlayed = 0;
    this.northEntries = this.problem.northEntries;
    this.possible = this.problem.layouts.map((_, i) => i);
    this.rationalHistory = new RationalHistory(this.possible);
    this.beliefVersion += 1;
    this.consistent = this.problem.layouts.map((_, i) => i);
    this.status = 'playing';
    this.message = '';
    this.refutation = null;
    this.deviation = null;
    this.ledger = this.problem.successRate;
    this.awaitingClear = false;
    this.stuckAfterClear = false;
    this.trickLeader = this.problem.openingLeader;
    this.tricks = [];
    this.exposedPath.length = 0;
    this.priorWins = null;
    this.bestRateCache = null;
    this.measuredRate = null;
    this.branchPlan = [...plan];
    this.branchChoices = [];
    this.postponedChoices = [];
    this.tieCursor = 0;
    this.history = [];
    this.randomiseTies = plan.length === 0 && Game.randomiseTiesByDefault;
  }

  /** Step back over the last North/South card (East/West replies included). */
  undoCard(): boolean {
    const snapshot = this.history.pop();
    if (!snapshot) return false;
    this.restore(snapshot);
    return true;
  }

  private capture(): GameSnapshot {
    return {
      rationalHistory: this.rationalHistory,
      north: this.north,
      south: this.south,
      eastPlayed: this.eastPlayed,
      westPlayed: this.westPlayed,
      leader: this.leader,
      trick: [...this.trick],
      tricksNS: this.tricksNS,
      tricksPlayed: this.tricksPlayed,
      northEntries: this.northEntries,
      possible: [...this.possible],
      consistent: [...this.consistent],
      status: this.status,
      message: this.message,
      refutation: this.refutation,
      deviation: this.deviation ? { ...this.deviation } : null,
      awaitingClear: this.awaitingClear,
      stuckAfterClear: this.stuckAfterClear,
      trickLeader: this.trickLeader,
      tricks: this.tricks.map((trick) => ({ leader: trick.leader, cards: [...trick.cards] })),
      measuredRate: this.measuredRate,
      ledger: this.ledger,
      branchPlan: [...this.branchPlan],
      branchChoices: [...this.branchChoices],
      postponedChoices: this.postponedChoices.map(choices => [...choices]),
      tieCursor: this.tieCursor,
    };
  }

  private restore(snapshot: GameSnapshot): void {
    this.rationalHistory = snapshot.rationalHistory;
    this.north = snapshot.north;
    this.south = snapshot.south;
    this.eastPlayed = snapshot.eastPlayed;
    this.westPlayed = snapshot.westPlayed;
    this.leader = snapshot.leader;
    this.trick = [...snapshot.trick];
    this.tricksNS = snapshot.tricksNS;
    this.tricksPlayed = snapshot.tricksPlayed;
    this.northEntries = snapshot.northEntries;
    this.possible = [...snapshot.possible];
    this.beliefVersion += 1;
    this.positionVersion += 1;
    this.consistent = [...snapshot.consistent];
    this.status = snapshot.status;
    this.message = snapshot.message;
    this.refutation = snapshot.refutation;
    this.deviation = snapshot.deviation ? { ...snapshot.deviation } : null;
    this.awaitingClear = snapshot.awaitingClear;
    this.stuckAfterClear = snapshot.stuckAfterClear;
    this.trickLeader = snapshot.trickLeader;
    this.tricks = snapshot.tricks.map((trick) => ({ leader: trick.leader, cards: [...trick.cards] }));
    this.measuredRate = snapshot.measuredRate;
    this.ledger = snapshot.ledger;
    this.bestRateCache = null;
    this.branchPlan = [...snapshot.branchPlan];
    this.branchChoices = [...snapshot.branchChoices];
    this.postponedChoices = snapshot.postponedChoices.map(choices => [...choices]);
    this.tieCursor = snapshot.tieCursor;
  }

  /** True when some recorded tie still has an unvisited alternative. */
  hasMoreBranches(): boolean {
    return this.pendingBranchPlans.length > 0 || this.branchAlternatives().length > 0;
  }

  /** Vary the earliest discovered tie first; shuffle alternatives at that tie. */
  nextBranch(): boolean {
    this.positionVersion += 1;
    this.seenBranchPlans.add(this.branchKey(this.branchPlan));
    // Only branchChoices have actually been visited; a longer branchPlan can
    // still be a requested replay prefix. Remember every observed prefix so a
    // short replay does not repeat an already-seen early reaction.
    for (let length = 1; length <= Math.min(this.branchPlan.length, this.branchChoices.length); length++) {
      this.observedBranchPrefixes.add(this.branchKey(this.branchPlan.slice(0, length)));
    }
    this.pendingBranchPlans = this.pendingBranchPlans.filter(
      (plan) => !this.observedBranchPrefixes.has(this.branchKey(plan)),
    );
    for (const plan of this.branchAlternatives()) {
      this.pendingBranchPlans.push(plan);
      const key = this.branchKey(plan);
      this.seenBranchPlans.add(key);
      const node = plan.length - 1;
      if (this.postponedChoices[node]?.includes(plan[node])) this.postponedBranchPlans.add(key);
    }
    if (this.pendingBranchPlans.length === 0) return false;
    let earliest = Infinity;
    let tier = Infinity;
    const candidates: number[] = [];
    for (let i = 0; i < this.pendingBranchPlans.length; i++) {
      const length = this.pendingBranchPlans[i].length;
      const priority = Number(this.postponedBranchPlans.has(this.branchKey(this.pendingBranchPlans[i])));
      if (priority < tier || (priority === tier && length < earliest)) {
        tier = priority;
        earliest = length;
        candidates.length = 0;
      }
      if (priority === tier && length === earliest) candidates.push(i);
    }
    const index = candidates[Math.floor(this.branchRng() * candidates.length)];
    const [plan] = this.pendingBranchPlans.splice(index, 1);
    this.restart(plan);
    return true;
  }

  /** A preferred reaction may be nonzero after shuffling: never erase a choice. */
  private branchKey(plan: readonly number[]): string {
    return plan.join(',');
  }

  private branchAlternatives(): number[][] {
    const alternatives: number[][] = [];
    const queued = new Set<string>();
    for (let index = 0; index < this.branchChoices.length && index < this.branchPlan.length; index++) {
      const total = this.branchChoices[index];
      for (let choice = 0; choice < total; choice++) {
        if (choice === this.branchPlan[index]) continue;
        const plan = this.branchPlan.slice(0, index + 1);
        plan[index] = choice;
        const key = this.branchKey(plan);
        if (this.seenBranchPlans.has(key) || this.observedBranchPrefixes.has(key) || queued.has(key)) continue;
        queued.add(key);
        alternatives.push(plan);
      }
    }
    return alternatives;
  }

  private pickTie<T>(options: T[], preferred?: readonly T[], postponed: readonly T[] = []): T {
    if (options.length === 0) throw new Error('no tie options');
    const index = this.tieCursor++;
    // Shuffle alternatives deterministically per node. When some rational
    // actions are better for the current defence aim, start with one of those.
    const seed =
      (this.problem.north * 2654435761 +
        this.problem.south * 40503 +
        index * 2246822519 +
        this.tricksPlayed * 3266489917 +
        this.leader * 668265263) >>>
      0;
    const rng = mulberry32(seed);
    const shuffled = options.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    this.branchChoices[index] = shuffled.length;
    // Keep this exact option order for saved numerical replay plans, even if
    // a previously unproved class gets a certificate on a later request.
    this.postponedChoices[index] = shuffled.flatMap((item, slot) => postponed.includes(item) ? [slot] : []);
    let choice = this.branchPlan[index];
    if (choice === undefined || choice < 0 || choice >= shuffled.length) {
      let preferredIndices = preferred === undefined ? [] : shuffled.flatMap(
        (item, slot) => preferred.includes(item) ? [slot] : [],
      );
      if (preferredIndices.length === 0) preferredIndices = shuffled.map((_, slot) => slot);
      const ordinary = preferredIndices.filter(slot => !this.postponedChoices[index].includes(slot));
      if (ordinary.length > 0) preferredIndices = ordinary;
      choice = preferredIndices.length > 0
        ? preferredIndices[this.randomiseTies
          ? Math.floor(Math.random() * preferredIndices.length) : 0]
        : this.randomiseTies ? Math.floor(Math.random() * shuffled.length) : 0;
    }
    this.branchPlan[index] = choice;
    return shuffled[choice];
  }

  get currentSeat(): Seat {
    return ((this.leader + this.trick.length) % 4) as Seat;
  }

  get northSouthToPlay(): boolean {
    if (this.awaitingClear) return false;
    if (this.status !== 'playing' || !isNorthSouthSeat(this.currentSeat)) return false;
    const hand = this.currentSeat === NORTH ? this.north : this.south;
    return hand !== 0;
  }

  get canLeadFromNorth(): boolean {
    return (
      this.status === 'playing' &&
      this.trick.length === 0 &&
      this.leader === SOUTH &&
      this.northEntries > 0 &&
      countOf(this.north) > 0
    );
  }

  /** North is on lead and may hand the lead to South for free. */
  get canLeadFromSouth(): boolean {
    return (
      this.status === 'playing' &&
      this.trick.length === 0 &&
      this.leader === NORTH &&
      countOf(this.south) > 0
    );
  }

  /**
   * All legal North/South moves, with the survival count for each.
   *
   * One frontier evaluation per card: expensive, so the result is cached per
   * decision (see `optionsCache`) and the UI reads `legalMoves()` for rendering.
   */
  options(): MoveOption[] {
    if (!this.northSouthToPlay || this.awaitingClear) return [];
    const key = `${this.beliefVersion}|${this.nodeSignature()}`;
    if (this.optionsCache !== null && this.optionsCache.key === key) {
      return this.optionsCache.value;
    }

    const seat = this.currentSeat;
    const raw: { fromNorth: boolean; entryLead: boolean; freeLeadFromSouth: boolean; card: Card }[] = [];
    const handMask = seat === NORTH ? this.north : this.south;
    for (const card of cardsOf(handMask)) {
      raw.push({ fromNorth: seat === NORTH, entryLead: false, freeLeadFromSouth: false, card });
    }

    // South is on lead: North may be asked to lead for the price of one entry.
    if (this.canLeadFromNorth) {
      for (const card of cardsOf(this.north)) {
        raw.push({ fromNorth: true, entryLead: true, freeLeadFromSouth: false, card });
      }
    }

    // North is on lead: South's entries are unlimited, so South may lead instead.
    if (this.canLeadFromSouth) {
      for (const card of cardsOf(this.south)) {
        raw.push({ fromNorth: false, entryLead: false, freeLeadFromSouth: true, card });
      }
    }

    const options: MoveOption[] = raw.map(
      ({ fromNorth, entryLead, freeLeadFromSouth, card }) => {
        const { wins, total } = this.evaluateNsMove(fromNorth, entryLead, freeLeadFromSouth, card);
        return {
          fromNorth,
          entryLead,
          freeLeadFromSouth,
          card,
          wins,
          total,
          winRate: total === 0 ? 0 : wins / total,
          optimal: false,
        };
      },
    );

    const best = Math.max(...options.map((o) => o.wins), 0);
    const tolerance = 1e-9 * Math.max(1, Math.abs(best));
    for (const option of options) option.optimal = option.wins >= best - tolerance;
    this.optionsCache = { key, value: options };
    return options;
  }

  /**
   * The cards the player may play right now, with no rate computation at all:
   * this is what the UI renders, so a click never waits for the solver.
   */
  legalMoves(): { fromNorth: boolean; card: Card; entryLead: boolean }[] {
    if (!this.northSouthToPlay || this.awaitingClear) return [];
    const seat = this.currentSeat;
    const moves: { fromNorth: boolean; card: Card; entryLead: boolean }[] = [];
    for (const card of cardsOf(seat === NORTH ? this.north : this.south)) {
      moves.push({ fromNorth: seat === NORTH, card, entryLead: false });
    }
    if (this.canLeadFromNorth) {
      for (const card of cardsOf(this.north)) {
        moves.push({ fromNorth: true, card, entryLead: true });
      }
    }
    if (this.canLeadFromSouth) {
      for (const card of cardsOf(this.south)) {
        moves.push({ fromNorth: false, card, entryLead: false });
      }
    }
    return moves;
  }

  /**
   * Best attainable rate for the decision on the table. One memoised frontier
   * evaluation covers every alternative at once, so `play()` no longer has to
   * enumerate (and rate) each candidate card.
   */
  bestRate(): number {
    if (!this.northSouthToPlay) return 0;
    return this.line.probabilityFor(this.currentBelief(), this.currentNodeState());
  }

  private currentBelief(): readonly number[] {
    return this.dynamicDefence ? this.rationalHistory.layouts : this.consistent;
  }

  /** The state of the decision now on the table. */
  private currentNodeState(): LineState {
    return {
      south: this.south,
      north: this.north,
      westPlayed: this.westPlayed,
      eastPlayed: this.eastPlayed,
      leader: this.leader,
      trick: [...this.trick],
      entries: this.northEntries,
      tricksNS: this.tricksNS,
      tricksPlayed: this.tricksPlayed,
    };
  }

  /** Visible-state signature of the decision on the table (cache key). */
  private nodeSignature(): string {
    return this.line.visibleSignature(this.currentNodeState(), this.defenderClassOf());
  }

  /**
   * When true, `play()` leaves distribution pinning entirely to the verified
   * route answer (HANDOFF §13.54, protection 1). The old `successSet` narrowing
   * runs first otherwise, and its deletions can never be recovered later.
   */
  routeAuthoritative = false;
  /** Pause at defence nodes until a pre-play rational support answer arrives. */
  dynamicDefence = false;

  play(fromNorth: boolean, card: Card): void {
    if (this.status !== 'playing' || this.awaitingClear) return;    const seat = this.currentSeat;
    const hand = fromNorth ? this.north : this.south;
    if (!isNorthSouthSeat(seat) || (hand & (1 << card)) === 0) {
      throw new Error(`illegal North/South card: ${card}`);
    }
    const entryLead = fromNorth && seat === SOUTH && this.canLeadFromNorth;
    const freeLeadFromSouth = !fromNorth && seat === NORTH && this.canLeadFromSouth;
    if (fromNorth !== (seat === NORTH) && !entryLead && !freeLeadFromSouth) {
      throw new Error(`illegal North/South card: ${card}`);
    }

    this.history.push(this.capture());
    const rateBefore = this.measureRate();
    const decision = this.currentNodeState();
    const observed = this.observedDefenderCardInTrick();
    this.exposedPath.push({
      signature: this.line.visibleSignature(decision, this.defenderClassOf()),
      fromNorth,
      card,
      classMembers: observed === null ? [] : [observed],
    });

    const { wins } = this.evaluateNsMove(fromNorth, entryLead, freeLeadFromSouth, card);
    const belief = this.currentBelief();
    const bestWins = this.bestRate() * Math.max(belief.length, 1);
    // Scale both surviving and previously excluded contributions by the same
    // relative loss in the current belief (e.g. 6/10 × (1/4)/(2/4) = 3/10).
    const scale = Math.max(belief.length, 1);
    const best = bestWins / scale;
    const chosen = wins / scale;
    const factor = best <= 0 ? 1 : Math.max(0, Math.min(1, chosen / best));
    this.ledger = (this.ledger ?? this.problem.successRate) * factor;
    // Even when no layout can still reach the target the deal is played out:
    // the verdict is only given once the suit is finished (or North runs out
    // of entries with a void South), never on a single intermediate card.

    const ctx = this.contextFor(fromNorth, entryLead, freeLeadFromSouth, card);
    const afterState: LineState = {
      south: ctx.south,
      north: ctx.north,
      westPlayed: this.westPlayed,
      eastPlayed: this.eastPlayed,
      leader: ctx.leader,
      trick: ctx.trick,
      entries: ctx.entries,
      tricksNS: this.tricksNS,
    };
    const winning = this.routeAuthoritative || this.dynamicDefence
      ? []
      : this.line.successSet(this.possible, afterState);

    if (wins < bestWins - 1e-9 && !this.routeAuthoritative && !this.dynamicDefence) {
      // Record the slip and play on: the deal is pinned to a layout that this
      // line cannot win, and the verdict is given after the last trick. The
      // rates themselves come from the exposed-line metric after the move.
      const losers = this.possible.filter((index) => !winning.includes(index));
      if (losers.length > 0) {
        this.refutation = losers[Math.floor(Math.random() * losers.length)];
      } else {
        // Cooperative play narrows `possible` to the layouts this line wins, so
        // the layout that punishes a late slip may already be gone from it. The
        // legality-only set still holds it, and punishing there is what makes a
        // slip visible instead of silently cooperating.
        const fallback =
          this.losingLayoutFor(fromNorth, entryLead, freeLeadFromSouth, card, this.possible) ??
          this.losingLayoutFor(fromNorth, entryLead, freeLeadFromSouth, card, this.consistent);
        if (fallback != null) this.refutation = fallback;
      }
    } else if (!this.routeAuthoritative && !this.dynamicDefence) {
      // Cooperate: only the layouts this line actually wins stay possible.
      this.possible = winning.length > 0 ? winning : this.possible;
    }
    if (this.refutation != null) this.possible = [this.refutation];
    this.beliefVersion += 1;

    if (entryLead) {
      this.leader = NORTH;
      this.northEntries -= 1;
    } else if (freeLeadFromSouth) {
      this.leader = SOUTH;
    }
    this.pushCard(fromNorth ? NORTH : SOUTH, card);

    this.advance();
    this.positionVersion += 1;

    // Remember the ledger before this move so the next display sync can mark
    // the first rate drop without treating defensive observations as a slip.
    this.pendingRateBase = rateBefore;
  }

  /**
   * Apply the *route* answer for the state it was requested from (HANDOFF
   * §13.59). It MUST be applied **before** `game.play()`.
   *
   * Whether the player erred is decided by the **weighted success rate under the
   * same pre-play belief**, never by "did they play the card the extractor
   * picked": different routes can be tied-optimal while winning different
   * layouts (e.g. South's 2 and K on AT98|K432).
   *
   * - stale answer (position moved on) → ignored, returns false;
   * - `playedRate` ties `bestRate` → cooperate, narrowing `possible` to the
   *   layouts won by the route **the player actually chose** (`forcedReached`);
   * - strictly worse → betray: pin a layout the best route wins and the player's
   *   route loses, taken from the legal, historically plausible set.
   */
  applyRouteAnswer(answer: {
    /** The instance the request was made for; a new deal starts at version 0 too. */
    instanceId: number;
    version: number;
    route: { fromNorth: boolean; card: Card };
    played: { fromNorth: boolean; card: Card };
    reached: boolean[];
    forcedReached?: boolean[];
    bestRate: number;
    playedRate: number;
    indices: number[];
  }): boolean {
    if (answer.instanceId !== this.instanceId) return false;
    if (answer.version !== this.positionVersion) return false;
    // In the dynamic mode a declarer choice never pins or narrows the hidden
    // layout. Only an observed defensive card may reduce historical support.
    if (this.dynamicDefence) return true;

    // The route the player actually committed to (equal to the best one when the
    // cards match, or when a different card is still tied-optimal).
    const mine = answer.forcedReached ?? answer.reached;
    const own = new Set<number>();
    for (let i = 0; i < mine.length && i < answer.indices.length; i++) {
      if (mine[i]) own.add(answer.indices[i]);
    }

    if (answer.playedRate >= answer.bestRate - 1e-9) {
      const narrowed = this.possible.filter((index) => own.has(index));
      if (narrowed.length > 0 && narrowed.length < this.possible.length) {
        this.possible = narrowed;
        this.beliefVersion += 1;
      }
      return true;
    }

    // Strictly worse *and* still winnable somewhere: only then is there anything
    // to betray. If the player's action already makes the target unreachable
    // under every remaining layout (e.g. North's T losing a trick when the target
    // is four tricks), the deal fails on its own and no layout needs pinning
    // (HANDOFF §13.61).
    if (answer.playedRate <= 0) return true;

    // Strictly worse: betray on a layout the best route wins and this one loses.
    const losers = this.possible.filter((index) => {
      const slot = answer.indices.indexOf(index);
      return slot >= 0 && answer.reached[slot] === true && mine[slot] === false;
    });
    if (losers.length > 0) {
      this.refutation = losers[0];
      this.possible = [this.refutation];
      this.beliefVersion += 1;
    }
    return true;
  }

  /** The version to tag a route request with: the state it will be applied to. */
  get routeVersion(): number {
    return this.positionVersion;
  }

  /**
   * The current public position, shaped for the worker's `optimal-route` request
   * (everything except `solverId`). `instanceId` + `version` are the cache
   * identity: an answer is only usable for exactly this state (HANDOFF §13.66).
   */
  routeInput(): {
    instanceId: number;
    version: number;
    possible: number[];
    north: number;
    south: number;
    westPlayed: number;
    eastPlayed: number;
    leader: Seat;
    trick: (Card | null)[];
    tricksNS: number;
    entries: number;
    played: Card[];
    tricks: { leader: Seat; cards: (Card | null)[] }[];
  } {
    return {
      instanceId: this.instanceId,
      version: this.positionVersion,
      possible: [...this.currentBelief()],
      north: this.north,
      south: this.south,
      westPlayed: this.westPlayed,
      eastPlayed: this.eastPlayed,
      leader: this.leader,
      trick: [...this.trick],
      tricksNS: this.tricksNS,
      entries: this.northEntries,
      played: [
        ...this.tricks.flatMap((trick) => trick.cards),
        ...this.trick,
      ].filter((card): card is Card => card !== null),
      tricks: this.tricks.map((trick) => ({ leader: trick.leader, cards: [...trick.cards] })),
    };
  }

  /** The same public state, with the historically rational support as belief. */
  rationalInput(): ReturnType<Game['routeInput']> {
    if (this.status !== 'playing' || this.awaitingClear ||
        (this.currentSeat !== WEST && this.currentSeat !== EAST)) {
      throw new Error('not at a defensive decision');
    }
    return { ...this.routeInput(), possible: [...this.rationalHistory.layouts] };
  }

  rationalLayouts(): number[] {
    return [...this.rationalHistory.layouts];
  }

  get defenceAim(): 'cooperate' | 'betray' {
    return this.measureRate() < this.problem.successRate - 1e-9
      ? 'betray'
      : 'cooperate';
  }

  rationalEvents(): RationalHistory['events'] {
    return [...this.rationalHistory.events];
  }

  /** Apply one defensive observation using choices frozen before that card. */
  applyDefensiveObservation(answer: {
    instanceId: number;
    version: number;
    indices: number[];
    allowed: DefensiveAction[][];
    complete: boolean;
    card: DefensiveAction;
  }): boolean {
    if (!this.dynamicDefence || this.status !== 'playing' || this.awaitingClear) return false;
    if (answer.instanceId !== this.instanceId || answer.version !== this.positionVersion) return false;
    const seat = this.currentSeat;
    if (seat !== WEST && seat !== EAST) return false;
    const layouts = this.rationalHistory.layouts;
    if (answer.indices.length !== layouts.length ||
        answer.indices.some((index, slot) => index !== layouts[slot]) ||
        answer.allowed.length !== layouts.length) {
      throw new Error('rational answer does not match historical support');
    }
    const allowed = new Map<number, readonly DefensiveAction[]>();
    for (let slot = 0; slot < layouts.length; slot++) {
      const index = layouts[slot];
      const legal = cardsOf(this.defenderRemaining(index, seat));
      const valid: DefensiveAction[] = legal.length === 0 ? [null] : legal;
      const choices = answer.complete ? answer.allowed[slot] : valid;
      if (choices.length === 0 || choices.some((card) => !valid.includes(card))) {
        throw new Error(`invalid rational choices for layout ${index}`);
      }
      allowed.set(index, choices);
    }
    const input = this.rationalInput();
    const beforeKey = fineRouteKey(input);
    const after = this.rationalHistory.observe(answer.card, allowed, beforeKey);
    this.rationalHistory = after;
    if (after.layouts.length === 0) {
      this.positionVersion += 1;
      this.haltIfNoContinuation([], []);
      return true;
    }
    this.possible = [...after.layouts];
    this.beliefVersion += 1;
    this.applyDefenceAction({ seat, card: answer.card });
    this.positionVersion += 1;
    this.advance();
    return true;
  }

  /** Apply the worker's best rational card, preserving tied branch choices. */
  applySuggestedDefence(answer: {
    instanceId: number;
    version: number;
    indices: number[];
    allowed: DefensiveAction[][];
    recommended: DefensiveAction[];
    branches?: DefensiveAction[];
    trivial?: DefensiveAction[];
    declarerSuccessRate: number;
    complete: boolean;
  }): boolean {
    if (answer.instanceId !== this.instanceId || answer.version !== this.positionVersion) return false;
    if (!this.dynamicDefence || this.status !== 'playing' || this.awaitingClear ||
        (this.currentSeat !== WEST && this.currentSeat !== EAST)) return false;
    if (answer.indices.length !== this.rationalHistory.layouts.length ||
        answer.indices.some((index, slot) => index !== this.rationalHistory.layouts[slot])) {
      throw new Error('rational answer does not match historical support');
    }
    if ((answer.complete && answer.recommended.length === 0) ||
        !Number.isFinite(answer.declarerSuccessRate) ||
        answer.declarerSuccessRate < 0 || answer.declarerSuccessRate > 1 ||
        answer.recommended.some((card) =>
      !answer.allowed.some((options) => options.includes(card)))) {
      throw new Error('worker recommended no historically supported defensive card');
    }
    const aim = this.defenceAim;
    // The worker supplies observation classes compatible with this training
    // aim. Frozen rational admissibility remains in allowed, even for a card
    // omitted from the explorer because it cannot serve cooperation/betrayal.
    const branches = answer.branches ?? answer.recommended;
    if (branches.some((card) => !answer.allowed.some((options) => options.includes(card)))) {
      throw new Error('worker supplied an unsupported defensive branch');
    }
    if (answer.recommended.some((card) => !branches.includes(card))) {
      throw new Error('worker omitted a preferred defensive branch');
    }
    if (answer.trivial?.some(card => !branches.includes(card))) {
      throw new Error('worker postponed an unknown defensive branch');
    }
    const card = branches.length > 0
      ? this.pickTie(branches, answer.recommended, answer.trivial)
      : this.choiceForDefence().card;
    const applied = this.applyDefensiveObservation({ ...answer, card });
    if (applied && answer.complete && this.status === 'playing' &&
        aim === 'cooperate' && answer.declarerSuccessRate <= 1e-12) {
      // Even the best declarer continuation cannot reach the target on this
      // non-empty historical support. A betrayal rate of one is not symmetric:
      // the player may still make a later mistake, so it proves no such warning.
      this.haltIfNoContinuation(this.rationalHistory.layouts, []);
    }
    return applied;
  }

  /**
   * LEGACY, versionless narrowing — NOT the version-protected route path.
   * Use `applyRouteAnswer()` (applied before `play()`) for the verified route;
   * this helper survives only for the older belief-narrowing tests and must not
   * be wired into the UI.
   *
   * `reached` is aligned to `indices`; layouts that route cannot win are
   * dropped. It only ever *narrows* `possible`.
   */
  applyOptimalRoute(reached: boolean[], indices: number[]): void {
    const keep = new Set<number>();
    for (let i = 0; i < reached.length && i < indices.length; i++) {
      if (reached[i]) keep.add(indices[i]);
    }
    const narrowed = this.possible.filter((index) => keep.has(index));
    if (narrowed.length > 0 && narrowed.length < this.possible.length) {
      this.possible = narrowed;
      this.beliefVersion += 1;
    }
  }

  /** Sync the display and the first-deviation marker from the ledger. */
  applyMeasuredRate(_legacyRate?: number): void {
    // Older callers may still supply the exposed-line rate. The ledger is the
    // sole display source; mixing the two measures would corrupt deviation.
    const rate = this.measureRate();
    if (
      this.pendingRateBase !== null &&
      this.deviation === null &&
      rate < this.pendingRateBase - 1e-9
    ) {
      this.deviation = { rate, bestRate: this.pendingRateBase };
    }
    this.measuredRate = rate;
    this.pendingRateBase = null;
  }

  /** Let the engine play out voids and East/West until North/South must act. */
  autoDefend(): void {
    this.advance();
  }

  /**
   * Stop only when a caller has established the rational history support and
   * the subset that can realize the intended actual result. This deliberately
   * does not infer either set from the old legality-only `consistent` belief.
   */
  haltIfNoContinuation(
    rationalLayouts: readonly number[],
    desiredLayouts: readonly number[],
  ): boolean {
    if (this.status !== 'playing') return false;
    if (rationalLayouts.length === 0) {
      this.status = 'halted';
      this.message = '无合理分布。';
      return true;
    }
    const supported = new Set(rationalLayouts);
    if (!desiredLayouts.some((index) => supported.has(index))) {
      this.status = 'halted';
      this.message = '分布无法继续题意。';
      return true;
    }
    return false;
  }

  advance(): void {
    while (this.status === 'playing') {
      if (this.awaitingClear) break;
      // A legal-history impossibility also rules out every rational history.
      // The converse is not true; the future rational-support evaluator must
      // supply that stronger empty set explicitly.
      if (this.consistent.length === 0) {
        this.haltIfNoContinuation([], []);
        break;
      }
      if (this.trick.length === 4) {
        this.finishTrick();
        if (this.awaitingClear) break; // wait for the player to collect the trick
        this.checkFinished();
        continue;
      }

      // A hand that is void on lead cannot lead the suit; the lead passes to
      // its partner (South has unlimited entries, so this is free).
      if (this.trick.length === 0 && (this.leader === NORTH || this.leader === SOUTH)) {
        const leaderHand = this.leader === NORTH ? this.north : this.south;
        if (leaderHand === 0) {
          this.leader = this.leader === NORTH ? SOUTH : NORTH;
        }
      }

      const seat = this.currentSeat;
      if (isNorthSouthSeat(seat)) {
        const hand = seat === NORTH ? this.north : this.south;
        if (hand !== 0) break; // the player has a decision to make
        this.pushCard(seat, null); // run out of the suit: discard
        continue;
      }

      if (this.dynamicDefence) break;

      if (this.possible.length === 0) {
        this.status = 'failed';
        this.message = '没有与已出牌一致的分布，对局中止。';
        break;
      }
      const action = this.choiceForDefence();
      this.applyDefenceAction(action);
    }
  }

  /** The defensive card already in this trick, if any. */
  private observedDefenderCardInTrick(): Card | null {
    for (let index = 0; index < this.trick.length; index++) {
      const card = this.trick[index];
      if (card === null) continue;
      const seat = ((this.leader + index) % 4) as Seat;
      if (!isNorthSouthSeat(seat)) return card;
    }
    return null;
  }

  private initialStateForLine(): LineState {
    return {
      south: this.problem.south,
      north: this.problem.north,
      westPlayed: 0,
      eastPlayed: 0,
      leader: this.problem.openingLeader,
      trick: [],
      entries: this.problem.northEntries,
      tricksNS: 0,
      tricksPlayed: 0,
    };
  }

  /** How defensive cards fold into equivalence classes for step matching. */
  private defenderClassOf(): (card: Card) => string {
    // The root distribution-table grouping does not prove equivalence of a
    // defensive observation at this point in the play.
    return this.dynamicDefence
      ? (card) => String(card)
      : (card) => defensiveActionClassKey(
        this.problem.defenderClasses, card, this.north, this.south);
  }

  /** Cards North/South have committed to so far (diagnostics and tests). */
  exposedSteps(): ForcedStep[] {
    return this.exposedPath.map((step) => ({ ...step, classMembers: [...step.classMembers] }));
  }

  /** Layouts still consistent with the cards played so far. */
  consistentLayouts(): number[] {
    return [...this.consistent];
  }

  /** Opening success rate, multiplied by each subsequent chosen/best ratio. */
  measureRate(): number {
    return this.ledger ?? this.problem.successRate;
  }

  view(): GameView {
    // The ledger stays fixed during observations and while a completed trick
    // waits on the table.
    const bestWinRate = this.measureRate();
    return {
      north: this.north,
      south: this.south,
      eastPlayed: this.eastPlayed,
      westPlayed: this.westPlayed,
      leader: this.leader,
      trick: this.trick.slice(),
      tricksNS: this.tricksNS,
      tricksPlayed: this.tricksPlayed,
      target: this.problem.target,
      northEntries: this.northEntries,
      possibleLayouts: this.currentBelief().length,
      status: this.status,
      message: this.message,
      bestWinRate,
      awaitingClear: this.awaitingClear,
      deviation: this.deviation,
      tricks: this.tricks.map((trick) => ({ leader: trick.leader, cards: [...trick.cards] })),
    };
  }

  // ---------------------------------------------------------------- internals

  private handsFor(layoutIndex: number): Hands {
    const layout = this.problem.layouts[layoutIndex];
    return [
      this.south,
      layout[WEST] & ~this.westPlayed,
      this.north,
      layout[EAST] & ~this.eastPlayed,
    ];
  }

  private contextFor(
    fromNorth: boolean,
    entryLead: boolean,
    freeLeadFromSouth: boolean,
    card: Card,
  ): MoveContext {
    const leader = entryLead ? NORTH : freeLeadFromSouth ? SOUTH : this.leader;
    return {
      south: fromNorth ? this.south : this.south & ~(1 << card),
      north: fromNorth ? this.north & ~(1 << card) : this.north,
      leader,
      entries: entryLead ? this.northEntries - 1 : this.northEntries,
      trick: [...this.trick, card],
    };
  }

  /** Honest line solver (created lazily, shared memo across decisions). */
  private lineSolver: LineSolver | null = null;

  private get line(): LineSolver {
    if (!this.lineSolver) {
      this.lineSolver =
        this.problem.line ??
        new LineSolver(
          this.problem.layouts,
          layoutWeights(this.problem.north, this.problem.south, this.problem.layouts),
          this.problem.target,
          this.problem.northEntries,
          'low',
          this.problem.openingLeader,
        );
    }
    return this.lineSolver;
  }

  private evaluateNsMove(
    fromNorth: boolean,
    entryLead: boolean,
    freeLeadFromSouth: boolean,
    card: Card,
  ): { wins: number; total: number } {
    const ctx = this.contextFor(fromNorth, entryLead, freeLeadFromSouth, card);
    const belief = this.currentBelief();
    const probability = this.line.probabilityFor(belief, {
      south: ctx.south,
      north: ctx.north,
      westPlayed: this.westPlayed,
      eastPlayed: this.eastPlayed,
      leader: ctx.leader,
      trick: ctx.trick,
      entries: ctx.entries,
      tricksNS: this.tricksNS,
    });
    // `wins` / `total` keep the old shape: wins is the weighted success
    // count scaled to the belief size, so rates stay comparable.
    const total = Math.max(belief.length, 1);
    return { wins: probability * total, total };
  }

  private nsMoveWins(layoutIndex: number, ctx: MoveContext): boolean {
    const layout = this.problem.layouts[layoutIndex];
    const hands: Hands = [
      ctx.south,
      layout[WEST] & ~this.westPlayed,
      ctx.north,
      layout[EAST] & ~this.eastPlayed,
    ];
    const value = this.solver.solve({
      hands,
      leader: ctx.leader,
      trick: ctx.trick,
      northEntries: ctx.entries,
    }).tricks;
    return this.tricksNS + value >= this.problem.target;
  }

  private layoutsWhereNsMoveWins(
    fromNorth: boolean,
    entryLead: boolean,
    freeLeadFromSouth: boolean,
    card: Card,
    from: readonly number[],
  ): number[] {
    const ctx = this.contextFor(fromNorth, entryLead, freeLeadFromSouth, card);
    return from.filter((layoutIndex) => this.nsMoveWins(layoutIndex, ctx));
  }

  private losingLayoutFor(
    fromNorth: boolean,
    entryLead: boolean,
    freeLeadFromSouth: boolean,
    card: Card,
    from: readonly number[],
  ): number | null {
    const ctx = this.contextFor(fromNorth, entryLead, freeLeadFromSouth, card);
    return from.find((layoutIndex) => !this.nsMoveWins(layoutIndex, ctx)) ?? null;
  }

  private choiceForDefence(): { seat: Seat; card: Card | null } {
    const seat = this.currentSeat;
    if (this.refutation != null) {
      return { seat, card: this.doubleDummyDefenceCard(this.refutation, seat) };
    }

    // Candidate actions are the union of cards the two hands can hold in the
    // remaining layouts, plus "void" when at least one layout has run out.
    const cards = new Set<Card>();
    let hasVoid = false;
    for (const layoutIndex of this.possible) {
      const remaining = this.defenderRemaining(layoutIndex, seat);
      if (remaining === 0) hasVoid = true;
      for (const card of cardsOf(remaining)) cards.add(card);
    }

    const actions: (Card | null)[] = [...cards];
    if (hasVoid) actions.push(null);

    const candidates: { card: Card | null; rate: number; held: number }[] = [];
    for (const action of actions) {
      let total = 0;
      let wins = 0;
      let tricks = 0;
      for (const layoutIndex of this.possible) {
        const remaining = this.defenderRemaining(layoutIndex, seat);
        if (action === null) {
          if (remaining !== 0) continue;
        } else if (!(remaining & (1 << action))) {
          continue;
        }
        total++;
        if (this.defenceKeepsTarget(layoutIndex, seat, action)) wins++;
        // Secondary measure: how many tricks the declarer still takes. A card
        // that cannot save the contract must at least not give one away.
        tricks += this.declarerTricksAfter(layoutIndex, seat, action);
      }
      if (total === 0) continue;
      candidates.push({ card: action, rate: wins / total, held: tricks / total });
    }

    if (candidates.length === 0) return { seat, card: null };

    const bestRate = Math.min(...candidates.map((candidate) => candidate.rate));
    const tied = candidates
      .filter((candidate) => candidate.rate === bestRate)
      .sort((a, b) => (a.card ?? -1) - (b.card ?? -1));
    // Among cards that are equally useless against the target, keep the ones
    // that cost the declarer the most tricks (e.g. hold on to a bare queen),
    // and only then let the shuffled tie-break pick a branch.
    const fewest = Math.min(...tied.map((candidate) => candidate.held));
    const strongest = tied.filter((candidate) => candidate.held <= fewest + 1e-9);

    return { seat, card: this.pickTie(this.dedupeByClass(strongest, seat)).card };
  }

  /** Tricks the declarer ends up with after this defensive card (one layout). */
  private declarerTricksAfter(layoutIndex: number, seat: Seat, action: Card | null): number {
    const hands = this.handsFor(layoutIndex);
    if (action !== null) hands[seat] &= ~(1 << action);
    const value = this.solver.solve({
      hands,
      leader: this.leader,
      trick: [...this.trick, action],
      northEntries: this.northEntries,
    }).tricks;
    return this.tricksNS + value;
  }

  /**
   * Collapse equally good defensive cards into one entry per equivalence class:
   * 7, 6 and 4 are the same card as far as the deal is concerned, so 下一分支
   * must not walk them as three separate branches.
   */
  private dedupeByClass<T extends { card: Card | null }>(
    tied: T[], seat: Seat, supportOf?: (candidate: T) => string,
  ): T[] {
    const equalRankCards = new Set(distinctEqualValueObservations(
      this.possible.map((index) => this.handsFor(index)), seat,
      tied.map((candidate) => candidate.card),
    ));
    tied = tied.filter((candidate) => equalRankCards.has(candidate.card));
    const classes = this.problem.defenderClasses;
    if (!classes) return tied;
    const seen = new Set<string>();
    const unique: T[] = [];
    for (const candidate of tied) {
      const actionKey = candidate.card === null ? 'void' :
        defensiveActionClassKey(classes, candidate.card, this.north, this.south);
      const key = `${actionKey}|${supportOf?.(candidate) ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(candidate);
    }
    return unique;
  }

  private defenderRemaining(layoutIndex: number, seat: Seat): number {
    const layout = this.problem.layouts[layoutIndex];
    if (seat === WEST) return layout[WEST] & ~this.westPlayed;
    if (seat === EAST) return layout[EAST] & ~this.eastPlayed;
    return 0;
  }

  private defenceKeepsTarget(layoutIndex: number, seat: Seat, action: Card | null): boolean {
    const hands = this.handsFor(layoutIndex);
    if (action !== null) hands[seat] &= ~(1 << action);
    const trick2 = [...this.trick, action];
    const value = this.solver.solve({
      hands,
      leader: this.leader,
      trick: trick2,
      northEntries: this.northEntries,
    }).tricks;
    return this.tricksNS + value >= this.problem.target;
  }

  private doubleDummyDefenceCard(layoutIndex: number, seat: Seat): Card | null {
    const hands = this.handsFor(layoutIndex);
    if (hands[seat] === 0) return null;
    const values = this.solver.values({
      hands,
      leader: this.leader,
      trick: this.trick,
      northEntries: this.northEntries,
    });
    let bestValue = Infinity;
    const best: Card[] = [];
    for (const [card, value] of values) {
      if (value < bestValue) {
        bestValue = value;
        best.length = 0;
        best.push(card);
      } else if (value === bestValue) {
        best.push(card);
      }
    }
    if (best.length === 0) return null;
    best.sort((a, b) => a - b);
    return this.pickTie(best);
  }

  private applyDefenceAction(action: { seat: Seat; card: Card | null }): void {
    const { seat, card } = action;
    if (card !== null) {
      const holds = (layoutIndex: number): boolean =>
        (this.defenderRemaining(layoutIndex, seat) & (1 << card)) !== 0;
      this.possible = this.possible.filter(holds);
      this.consistent = this.consistent.filter(holds);
      this.beliefVersion += 1;
      if (seat === WEST) this.westPlayed |= 1 << card;
      else this.eastPlayed |= 1 << card;
    } else {
      const isVoid = (layoutIndex: number): boolean =>
        this.defenderRemaining(layoutIndex, seat) === 0;
      this.possible = this.possible.filter(isVoid);
      this.consistent = this.consistent.filter(isVoid);
      this.beliefVersion += 1;
    }
    this.pushCard(seat, card);
  }

  /** Clear the finished trick and move on to the next one. */
  clearTrick(): boolean {
    this.positionVersion += 1;
    if (!this.awaitingClear) return false;
    this.awaitingClear = false;
    this.trick = [];
    if (this.stuckAfterClear) {
      this.stuckAfterClear = false;
      if (this.status === 'playing') {
        this.status = this.tricksNS >= this.problem.target ? 'success' : 'failed';
      }
    }
    // Collecting the last trick is what settles the deal.
    this.checkFinished();
    if (this.status === 'playing') this.advance();
    return true;
  }

  private pushCard(seat: Seat, card: Card | null): void {
    if (this.trick.length === 0) this.trickLeader = this.leader;
    this.trick.push(card);
    if (card === null) return;
    if (seat === NORTH) this.north &= ~(1 << card);
    else if (seat === SOUTH) this.south &= ~(1 << card);
    else if (seat === WEST) this.westPlayed |= 1 << card;
    else this.eastPlayed |= 1 << card;
  }

  private finishTrick(): void {
    let winIndex = -1;
    let winCard = -1;
    for (let i = 0; i < 4; i++) {
      const card = this.trick[i];
      if (card != null && card > winCard) {
        winCard = card;
        winIndex = i;
      }
    }
    if (winIndex < 0) return;
    const winner = ((this.leader + winIndex) % 4) as Seat;
    this.tricks.push({ leader: this.leader, cards: [...this.trick] });
    if (isNorthSouthSeat(winner)) this.tricksNS++;
    this.tricksPlayed++;

    // SuitPlay's lead model: North winning may lead on (or hand over to
    // South); otherwise the lead returns to South, and a void South must buy
    // one North entry — with none left the deal is lost.
    if (winner === NORTH && this.north !== 0) {
      this.leader = NORTH;
    } else if (this.south === 0 && this.north !== 0) {
      if (this.northEntries <= 0) {
        this.stuckAfterClear = true;
      } else {
        this.northEntries -= 1;
        this.leader = NORTH;
      }
    } else {
      this.leader = SOUTH;
    }
    // Keep the finished trick on the table — including the last one, whether it
    // reached the target or exhausted the suit. The verdict (and the next lead)
    // only happens when the player collects it.
    this.awaitingClear = true;
  }

  private checkFinished(): void {
    if (this.status !== 'playing') return;
    // A hand may play its last card before the trick is over; the outcome is
    // only known once all four seats have acted.
    if (this.trick.length > 0) return;
    // Reaching the target does not end the deal: the whole suit is played out,
    // and only then is the verdict given.
    if (this.north === 0 && this.south === 0) {
      if (this.tricksNS >= this.problem.target) {
        this.status = 'success';
        this.message = '';
      } else {
        this.status = 'failed';
        this.message = '';
      }
    }
  }
}

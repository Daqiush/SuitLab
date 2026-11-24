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
 * East/West defend by choosing the action that minimises North/South's
 * survival rate (and, once refuted, by double-dummy defence in the refuting
 * layout). This is the "probability over all possible divisions" model
 * requested for the demo.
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

export type GameStatus = 'playing' | 'success' | 'failed';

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
  /** Evaluation belief: consistent plus rational defensive play. */
  rational: number[];
  status: GameStatus;
  message: string;
  refutation: number | null;
  deviation: { rate: number; bestRate: number } | null;
  awaitingClear: boolean;
  trickLeader: Seat;
  tricks: { leader: Seat; cards: (Card | null)[] }[];
  measuredRate: number | null;
  branchPlan: number[];
  branchChoices: number[];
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
   * Scripted belief: narrowed by cooperation and by the refutation pinned after
   * a suboptimal card. It drives how the deal is played out, never a statistic.
   */
  possible: number[];
  /**
   * Belief narrowed *only* by the cards actually played (what a follow proves
   * impossible). 当前最优 and 可能分布 are computed over this set, so neither
   * the engine's cooperation nor the player's slips edit the statistics.
   */
  consistent: number[];
  status: GameStatus = 'playing';
  /**
   * Layouts that also fit *rational* defensive play, i.e. where the cards the
   * defenders chose were their best ones there. Evaluations (card values, the
   * deviation check) use this set; the displayed count keeps using `consistent`
   * so the player is not handed extra information.
   */
  private rational: number[] = [];
  message = '';

  /** Layout pinned by the engine after a suboptimal North/South card. */
  refutation: number | null = null;

  /** First suboptimal card played: its rate versus the best rate. */
  deviation: { rate: number; bestRate: number } | null = null;

  /** A finished trick stays on the table until the player clears it. */
  awaitingClear = false;

  /** Seat that led the trick currently shown on the table. */
  trickLeader: Seat = SOUTH;

  /** Position before each North/South card, so 回退一张牌 can step back. */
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
  /** Last `options()` result, keyed by belief version plus visible state. */
  private optionsCache: { key: string; value: MoveOption[] } | null = null;
  /** Last measured exposed-line rate (set by the worker result or locally). */
  measuredRate: number | null = null;
  /** Rate the current move started from, for the deviation message. */
  private pendingRateBase: number | null = null;

  /**
   * Tie-branch bookkeeping. Whenever the defence (or the resulting
   * distribution) has several equally good choices, one is picked at random
   * and remembered here, so the player can walk the other branches later.
   */
  branchPlan: number[] = [];
  branchChoices: number[] = [];
  private tieCursor = 0;
  private randomiseTies = true;

  /** Tests flip this off to make tie-breaking deterministic. */
  static randomiseTiesByDefault = true;

  constructor(problem: Problem) {
    this.problem = problem;
    this.north = problem.north;
    this.south = problem.south;
    this.northEntries = problem.northEntries;
    this.leader = problem.openingLeader;
    this.possible = problem.layouts.map((_, i) => i);
    this.beliefVersion += 1;
    this.consistent = problem.layouts.map((_, i) => i);
    this.rational = [...this.consistent];
  }

  /** Restart the deal, replaying the same tie choices given by `plan`. */
  restart(plan: number[] = []): void {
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
    this.beliefVersion += 1;
    this.consistent = this.problem.layouts.map((_, i) => i);
    this.rational = [...this.consistent];
    this.status = 'playing';
    this.message = '';
    this.refutation = null;
    this.deviation = null;
    this.awaitingClear = false;
    this.trickLeader = this.problem.openingLeader;
    this.tricks = [];
    this.exposedPath.length = 0;
    this.priorWins = null;
    this.bestRateCache = null;
    this.measuredRate = null;
    this.branchPlan = [...plan];
    this.branchChoices = [];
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
      rational: [...this.rational],
      status: this.status,
      message: this.message,
      refutation: this.refutation,
      deviation: this.deviation ? { ...this.deviation } : null,
      awaitingClear: this.awaitingClear,
      trickLeader: this.trickLeader,
      tricks: this.tricks.map((trick) => ({ leader: trick.leader, cards: [...trick.cards] })),
      measuredRate: this.measuredRate,
      branchPlan: [...this.branchPlan],
      branchChoices: [...this.branchChoices],
      tieCursor: this.tieCursor,
    };
  }

  private restore(snapshot: GameSnapshot): void {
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
    this.consistent = [...snapshot.consistent];
    this.rational = [...snapshot.rational];
    this.status = snapshot.status;
    this.message = snapshot.message;
    this.refutation = snapshot.refutation;
    this.deviation = snapshot.deviation ? { ...snapshot.deviation } : null;
    this.awaitingClear = snapshot.awaitingClear;
    this.trickLeader = snapshot.trickLeader;
    this.tricks = snapshot.tricks.map((trick) => ({ leader: trick.leader, cards: [...trick.cards] }));
    this.measuredRate = snapshot.measuredRate;
    this.bestRateCache = null;
    this.branchPlan = [...snapshot.branchPlan];
    this.branchChoices = [...snapshot.branchChoices];
    this.tieCursor = snapshot.tieCursor;
  }

  /** True when some recorded tie still has an unvisited alternative. */
  hasMoreBranches(): boolean {
    return this.branchPlan.some(
      (choice, index) => choice + 1 < (this.branchChoices[index] ?? 1),
    );
  }

  /**
   * Replay the deal taking the next alternative at the last tie that still
   * has one (odometer order). Returns false when every branch was visited.
   */
  nextBranch(): boolean {
    for (let index = this.branchPlan.length - 1; index >= 0; index--) {
      const total = this.branchChoices[index] ?? 1;
      const choice = this.branchPlan[index] ?? 0;
      if (choice + 1 < total) {
        const plan = this.branchPlan.slice(0, index + 1);
        plan[index] = choice + 1;
        this.restart(plan);
        return true;
      }
    }
    return false;
  }

  private pickTie<T>(options: T[]): T {
    if (options.length === 0) throw new Error('no tie options');
    const index = this.tieCursor++;
    // Shuffle the equally-good branches deterministically per node, so that
    // "下一分支" does not simply walk the cards in rank order.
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
    let choice = this.branchPlan[index];
    if (choice === undefined || choice < 0 || choice >= shuffled.length) {
      choice = this.randomiseTies ? Math.floor(Math.random() * shuffled.length) : 0;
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
    for (const option of options) option.optimal = option.wins === best;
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
    if (!this.northSouthToPlay || this.awaitingClear) return 0;
    return this.line.probabilityFor(this.rational, this.currentNodeState());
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

  play(fromNorth: boolean, card: Card): void {
    if (this.status !== 'playing' || this.awaitingClear) return;
    const seat = this.currentSeat;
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
    const rateBefore = this.measuredRate ?? this.measureRate();
    const decision = this.currentNodeState();
    const observed = this.observedDefenderCardInTrick();
    this.exposedPath.push({
      signature: this.line.visibleSignature(decision, this.defenderClassOf()),
      fromNorth,
      card,
      classMembers: observed === null ? [] : [observed],
    });

    const { wins } = this.evaluateNsMove(fromNorth, entryLead, freeLeadFromSouth, card);
    const bestWins = this.bestRate() * Math.max(this.rational.length, 1);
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
    const winning = this.line.successSet(this.possible, afterState);
    const reachableWinning = this.line.successSet(this.rational, afterState);

    if (wins < bestWins - 1e-9) {
      // Record the slip and play on: the deal is pinned to a layout that this
      // line cannot win, and the verdict is given after the last trick. The
      // rates themselves come from the exposed-line metric after the move.
      //
      // Punishment only uses layouts a rational defence could still be in, and
      // prefers one where the target is out of reach *with perfect play*, so it
      // survives whatever the declarer tries next.
      const doomed = (index: number): boolean =>
        this.problem.ddValues[index] < this.problem.target;
      const losers = this.rational.filter((index) => !reachableWinning.includes(index));
      const fatal = losers.filter(doomed);
      if (fatal.length > 0) {
        this.refutation = fatal[Math.floor(Math.random() * fatal.length)];
      } else if (losers.length > 0) {
        this.refutation = losers[Math.floor(Math.random() * losers.length)];
      } else {
        const fallback = this.losingLayoutFor(
          fromNorth,
          entryLead,
          freeLeadFromSouth,
          card,
          this.rational,
        );
        if (fallback != null) {
          this.refutation = fallback;
        } else {
          const reachable = this.rational.filter(doomed);
          if (reachable.length > 0) {
            this.refutation = reachable[Math.floor(Math.random() * reachable.length)];
          }
        }
      }
    } else {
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

    // The metric is measured asynchronously (worker): keep the last known value
    // on screen (never flash 0%) and remember the rate this move started from,
    // so `applyMeasuredRate` can judge the slip.
    this.pendingRateBase = rateBefore;
  }

  /**
   * Take the exposed-line rate computed elsewhere (the solver worker, or a
   * direct `measureRate()` call) and record a deviation when it dropped.
   */
  applyMeasuredRate(rate: number): void {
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

  advance(): void {
    while (this.status === 'playing') {
      if (this.awaitingClear) break;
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
    const classes = this.problem.defenderClasses;
    if (!classes) return (card) => String(card);
    return (card) => String(classes.get(card) ?? card);
  }

  /** Cards North/South have committed to so far (diagnostics and tests). */
  exposedSteps(): ForcedStep[] {
    return this.exposedPath.map((step) => ({ ...step, classMembers: [...step.classMembers] }));
  }

  /** Layouts still consistent with the cards played so far. */
  consistentLayouts(): number[] {
    return [...this.consistent];
  }

  /**
   * Global rate of the exposed line over *every* layout, so the denominator
   * never shrinks: on branches the observations ruled out, the exposed cards
   * simply do not apply and play continues optimally. Because forcing a card
   * only ever removes options, this value can only fall as more cards are
   * committed — it starts at the problem rate and never rises above it.
   *
   * The UI runs this in the solver worker; `measuredRate` caches the answer.
   */
  measureRate(): number {
    return this.line.rateAlongPath(
      this.exposedPath,
      this.initialStateForLine(),
      this.defenderClassOf(),
    );
  }

  view(): GameView {
    // The metric depends only on the exposed path and the surviving layouts, so
    // it stays valid while a finished trick waits to be collected.
    const bestWinRate = this.measuredRate ?? 0;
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
      possibleLayouts: this.consistent.length,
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
    const probability = this.line.probabilityFor(this.rational, {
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
    const total = Math.max(this.rational.length, 1);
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

    return { seat, card: this.pickTie(this.dedupeByClass(strongest)).card };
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
  private dedupeByClass<T extends { card: Card | null }>(tied: T[]): T[] {
    const classes = this.problem.defenderClasses;
    if (!classes) return tied;
    const seen = new Set<string>();
    const unique: T[] = [];
    for (const candidate of tied) {
      const members = candidate.card === null ? undefined : classes.get(candidate.card);
      const key = members && members.length > 0 ? [...members].sort((a, b) => a - b).join(',') : String(candidate.card);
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
      // Evaluations only keep layouts in which this card was the defence's best
      // one: a defender who would have preferred another card never produced
      // this position, so counting it would flatter the declarer's play.
      const rational = this.rational.filter(
        (layoutIndex) => holds(layoutIndex) && this.wasBestDefensiveCard(layoutIndex, seat, card),
      );
      if (rational.length > 0) this.rational = rational;
      else this.rational = this.rational.filter(holds);
      this.beliefVersion += 1;
      if (seat === WEST) this.westPlayed |= 1 << card;
      else this.eastPlayed |= 1 << card;
    } else {
      const isVoid = (layoutIndex: number): boolean =>
        this.defenderRemaining(layoutIndex, seat) === 0;
      this.possible = this.possible.filter(isVoid);
      this.consistent = this.consistent.filter(isVoid);
      const rational = this.rational.filter(isVoid);
      if (rational.length > 0) this.rational = rational;
      this.beliefVersion += 1;
    }
    this.pushCard(seat, card);
  }

  /**
   * True when playing `card` costs the declarer as much as any other legal card
   * of that defender in this layout. Discards are always accepted.
   */
  private wasBestDefensiveCard(layoutIndex: number, seat: Seat, card: Card): boolean {
    const hand = this.defenderRemaining(layoutIndex, seat);
    const chosen = this.declarerTricksAfter(layoutIndex, seat, card);
    for (const alternative of cardsOf(hand)) {
      if (alternative === card) continue;
      if (this.declarerTricksAfter(layoutIndex, seat, alternative) < chosen - 1e-9) {
        return false;
      }
    }
    return true;
  }

  /** Clear the finished trick and move on to the next one. */
  clearTrick(): boolean {
    if (!this.awaitingClear) return false;
    this.awaitingClear = false;
    this.trick = [];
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
        this.trick = [];
        this.status = 'failed';
        this.message = '';
        return;
      }
      this.northEntries -= 1;
      this.leader = NORTH;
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

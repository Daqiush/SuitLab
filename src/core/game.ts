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

export type GameStatus = 'playing' | 'success' | 'failed';

export interface MoveOption {
  fromNorth: boolean;
  /** True when North is asked to lead after South won, spending an entry. */
  entryLead: boolean;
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
}

interface MoveContext {
  south: number;
  north: number;
  leader: Seat;
  entries: number;
  trick: (Card | null)[];
}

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
  possible: number[];
  status: GameStatus = 'playing';
  message = '';

  /** Layout pinned by the engine after a suboptimal North/South card. */
  refutation: number | null = null;

  constructor(problem: Problem) {
    this.problem = problem;
    this.north = problem.north;
    this.south = problem.south;
    this.northEntries = problem.northEntries;
    this.possible = problem.layouts.map((_, i) => i);
  }

  get currentSeat(): Seat {
    return ((this.leader + this.trick.length) % 4) as Seat;
  }

  get northSouthToPlay(): boolean {
    if (this.status !== 'playing' || !isNorthSouthSeat(this.currentSeat)) return false;
    const hand = this.currentSeat === NORTH ? this.north : this.south;
    return hand !== 0;
  }

  get canLeadFromNorth(): boolean {
    return (
      this.status === 'playing' &&
      this.trick.length === 0 &&
      this.leader === SOUTH &&
      this.tricksPlayed > 0 &&
      this.northEntries > 0 &&
      countOf(this.north) > 0
    );
  }

  /** All legal North/South moves, with the survival count for each. */
  options(): MoveOption[] {
    if (!this.northSouthToPlay) return [];

    const seat = this.currentSeat;
    const raw: { fromNorth: boolean; entryLead: boolean; card: Card }[] = [];
    const handMask = seat === NORTH ? this.north : this.south;
    for (const card of cardsOf(handMask)) {
      raw.push({ fromNorth: seat === NORTH, entryLead: false, card });
    }

    // At the start of a trick South won, North may be asked to lead for the
    // price of one entry.
    if (this.canLeadFromNorth) {
      for (const card of cardsOf(this.north)) {
        raw.push({ fromNorth: true, entryLead: true, card });
      }
    }

    const options: MoveOption[] = raw.map(({ fromNorth, entryLead, card }) => {
      const { wins, total } = this.evaluateNsMove(fromNorth, entryLead, card);
      return {
        fromNorth,
        entryLead,
        card,
        wins,
        total,
        winRate: total === 0 ? 0 : wins / total,
        optimal: false,
      };
    });

    const best = Math.max(...options.map((o) => o.wins), 0);
    for (const option of options) option.optimal = option.wins === best;
    return options;
  }

  play(fromNorth: boolean, card: Card): void {
    if (this.status !== 'playing') return;
    const options = this.options();
    const option = options.find((o) => o.fromNorth === fromNorth && o.card === card);
    if (!option) throw new Error(`illegal North/South card: ${card}`);

    const bestWins = Math.max(...options.map((o) => o.wins), 0);
    if (bestWins === 0) {
      this.status = 'failed';
      this.message = '当前已没有任何分布能完成目标。';
      return;
    }

    if (option.wins < bestWins) {
      this.refutation = this.losingLayoutFor(fromNorth, option.entryLead, card, this.possible);
      this.status = 'failed';
      this.message =
        `这手牌不是当前最优：成功率 ${(option.winRate * 100).toFixed(0)}%，` +
        `最优为 ${((bestWins / Math.max(option.total, 1)) * 100).toFixed(0)}%。` +
        '防守方可以击穿目标。';
      return;
    }

    // Keep only the layouts where this move still reaches the target.
    this.possible = this.layoutsWhereNsMoveWins(fromNorth, option.entryLead, card, this.possible);

    if (option.entryLead) {
      this.leader = NORTH;
      this.northEntries -= 1;
    }
    if (fromNorth) this.north &= ~(1 << card);
    else this.south &= ~(1 << card);
    this.trick.push(card);

    this.advance();
  }

  /** Let the engine play out voids and East/West until North/South must act. */
  autoDefend(): void {
    this.advance();
  }

  advance(): void {
    while (this.status === 'playing') {
      if (this.trick.length === 4) {
        this.finishTrick();
        this.checkFinished();
        if (this.trick.length === 4) break; // defensive: unresolved trick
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
        this.trick.push(null); // run out of the suit: discard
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

  view(): GameView {
    let bestWinRate = 0;
    if (this.northSouthToPlay) {
      const opts = this.options();
      const wins = Math.max(...opts.map((o) => o.wins), 0);
      bestWinRate = this.possible.length === 0 ? 0 : wins / this.possible.length;
    }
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
      possibleLayouts: this.possible.length,
      status: this.status,
      message: this.message,
      bestWinRate,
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

  private contextFor(fromNorth: boolean, entryLead: boolean, card: Card): MoveContext {
    return {
      south: fromNorth ? this.south : this.south & ~(1 << card),
      north: fromNorth ? this.north & ~(1 << card) : this.north,
      leader: entryLead ? NORTH : this.leader,
      entries: entryLead ? this.northEntries - 1 : this.northEntries,
      trick: [...this.trick, card],
    };
  }

  private evaluateNsMove(
    fromNorth: boolean,
    entryLead: boolean,
    card: Card,
  ): { wins: number; total: number } {
    const ctx = this.contextFor(fromNorth, entryLead, card);
    let wins = 0;
    for (const layoutIndex of this.possible) {
      if (this.nsMoveWins(layoutIndex, ctx)) wins++;
    }
    return { wins, total: this.possible.length };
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
    card: Card,
    from: readonly number[],
  ): number[] {
    const ctx = this.contextFor(fromNorth, entryLead, card);
    return from.filter((layoutIndex) => this.nsMoveWins(layoutIndex, ctx));
  }

  private losingLayoutFor(
    fromNorth: boolean,
    entryLead: boolean,
    card: Card,
    from: readonly number[],
  ): number | null {
    const ctx = this.contextFor(fromNorth, entryLead, card);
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

    let bestAction: Card | null = null;
    let bestRate = 2;
    let bestCount = -1;
    let found = false;
    for (const action of actions) {
      let total = 0;
      let wins = 0;
      for (const layoutIndex of this.possible) {
        const remaining = this.defenderRemaining(layoutIndex, seat);
        if (action === null) {
          if (remaining !== 0) continue;
        } else if (!(remaining & (1 << action))) {
          continue;
        }
        total++;
        if (this.defenceKeepsTarget(layoutIndex, seat, action)) wins++;
      }
      if (total === 0) continue;
      found = true;
      const rate = wins / total;
      if (rate < bestRate || (rate === bestRate && total > bestCount)) {
        bestRate = rate;
        bestAction = action;
        bestCount = total;
      }
    }

    if (!found) return { seat, card: null };
    return { seat, card: bestAction };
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
    let bestCard: Card | null = null;
    let bestValue = Infinity;
    for (const [card, value] of values) {
      if (value < bestValue) {
        bestValue = value;
        bestCard = card;
      }
    }
    return bestCard;
  }

  private applyDefenceAction(action: { seat: Seat; card: Card | null }): void {
    const { seat, card } = action;
    if (card !== null) {
      this.possible = this.possible.filter(
        (layoutIndex) => (this.defenderRemaining(layoutIndex, seat) & (1 << card)) !== 0,
      );
      if (seat === WEST) this.westPlayed |= 1 << card;
      else this.eastPlayed |= 1 << card;
    } else {
      this.possible = this.possible.filter(
        (layoutIndex) => this.defenderRemaining(layoutIndex, seat) === 0,
      );
    }
    this.trick.push(card);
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
    if (isNorthSouthSeat(winner)) this.tricksNS++;
    this.tricksPlayed++;
    this.leader = winner;
    this.trick = [];
  }

  private checkFinished(): void {
    if (this.status !== 'playing') return;
    // A hand may play its last card before the trick is over; the outcome is
    // only known once all four seats have acted.
    if (this.trick.length > 0) return;
    if (this.tricksNS >= this.problem.target) {
      this.status = 'success';
      this.message = `完成 ${this.tricksNS} 墩，达到目标 ${this.problem.target} 墩。`;
      return;
    }
    if (this.north === 0 && this.south === 0) {
      this.status = 'failed';
      this.message = `牌打完了，只拿到 ${this.tricksNS} 墩，未达到目标 ${this.problem.target} 墩。`;
    }
  }
}

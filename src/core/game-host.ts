/**
 * Serialisable command/view layer over the game engine.
 *
 * This is the seam for moving the engine into the solver worker (HANDOFF §12):
 * everything crossing it is structured-clone safe, so the same class can run on
 * the main thread today and inside the worker once the UI switches over.
 */

import type { Card } from './cards';
import type { Seat } from './dd';
import { Game, type GameView } from './game';
import type { Problem } from './problem';

export type GameCommand =
  | { type: 'play'; fromNorth: boolean; card: Card }
  | { type: 'clear' }
  | { type: 'undo' }
  | { type: 'restart' }
  | { type: 'branch' };

/** Everything the UI needs to draw one position. */
export interface GameViewData {
  north: number;
  south: number;
  westPlayed: number;
  eastPlayed: number;
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  tricksPlayed: number;
  northEntries: number;
  roundLimit: number;
  target: number;
  possibleLayouts: number;
  status: GameView['status'];
  message: string;
  awaitingClear: boolean;
  deviation: { rate: number; bestRate: number } | null;
  bestWinRate: number;
  measuredRate: number | null;
  northSouthToPlay: boolean;
  canLeadFromNorth: boolean;
  hasMoreBranches: boolean;
  legalMoves: { fromNorth: boolean; card: Card; entryLead: boolean }[];
  /** Completed tricks, oldest first (the optional history panel). */
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}

function toViewData(game: Game): GameViewData {
  const view: GameView = game.view();
  return {
    north: view.north,
    south: view.south,
    westPlayed: view.westPlayed,
    eastPlayed: view.eastPlayed,
    leader: view.leader,
    trick: [...view.trick],
    tricksNS: view.tricksNS,
    tricksPlayed: view.tricksPlayed,
    northEntries: view.northEntries,
    roundLimit: game.problem.roundLimit,
    target: view.target,
    possibleLayouts: view.possibleLayouts,
    status: view.status,
    message: view.message,
    awaitingClear: view.awaitingClear,
    deviation: view.deviation ? { ...view.deviation } : null,
    bestWinRate: view.bestWinRate,
    measuredRate: game.measuredRate,
    northSouthToPlay: game.northSouthToPlay,
    canLeadFromNorth: game.canLeadFromNorth,
    hasMoreBranches: game.hasMoreBranches(),
    legalMoves: game.legalMoves(),
    tricks: view.tricks.map((trick) => ({ leader: trick.leader, cards: [...trick.cards] })),
  };
}

/** Owns one deal and answers commands with cloneable views. */
export class GameHost {
  private game: Game;

  constructor(
    readonly problem: Problem,
    private readonly onRate: (host: GameHost, game: Game) => number | null = () => null,
  ) {
    this.game = new Game(problem);
  }

  get engine(): Game {
    return this.game;
  }

  /** The current position, without changing it. */
  view(): GameViewData {
    return toViewData(this.game);
  }

  command(command: GameCommand): GameViewData {
    switch (command.type) {
      case 'play':
        this.game.play(command.fromNorth, command.card);
        break;
      case 'clear':
        this.game.clearTrick();
        break;
      case 'undo':
        this.game.undoCard();
        break;
      case 'restart':
        this.game.restart(this.game.branchPlan);
        break;
      case 'branch':
        this.game.nextBranch();
        break;
    }
    const measured = this.onRate(this, this.game);
    if (measured !== null) this.game.applyMeasuredRate(measured);
    return toViewData(this.game);
  }
}

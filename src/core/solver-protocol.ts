import type { Card } from './cards';
import type { Hands, Seat } from './dd';
import type { GameCommand, GameViewData } from './game-host';
import type { ForcedStep, LineSolverSnapshot } from './line';
import type { TargetKind } from './problem';

export const RANDOM_SOLVE_TIMEOUT_MS = 10_000;

export interface ManualSolveInput {
  north: number;
  south: number;
  northEntries: number;
  openingLeader?: Seat;
  target?: number;
}

export interface ProblemPayload {
  north: number;
  south: number;
  northEntries: number;
  openingLeader: Seat;
  roundLimit: number;
  target: number;
  targetKind: TargetKind;
  successRate: number;
  layoutCount: number;
  layouts: Hands[];
  ddValues: number[];
  lineSnapshot: LineSolverSnapshot;
  /**
   * Defender cards that are interchangeable for this deal (the West-East table's
   * `x` grouping), as `[card, classMembers]` pairs so the payload stays
   * structured-cloneable.
   */
  defenderClasses?: [Card, Card[]][];
}

/** Ask the worker that solved a problem for the exposed line's global rate. */
export interface MeasureLineInput {
  /** Handle returned with the completed problem. */
  solverId: number;
  /** Cards North/South already committed to, in order. */
  steps: ForcedStep[];
  /** Layout indices still consistent with the cards played so far. */
  consistent: number[];
}

/**
 * Ask the worker for the verified optimal *route* chosen at the *pre-play*
 * state: its own move at that node plus its per-layout outcome, so the game can
 * both pin the deal and judge whether the player followed that route.
 */
export interface OptimalRouteInput {
  solverId: number;
  /** Layout indices still possible; the answer follows this order. */
  possible: number[];
  /** The declarer's remaining cards (identical in every layout). */
  north: number;
  south: number;
  /** Cards the defence has already shown. */
  westPlayed: number;
  eastPlayed: number;
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  entries: number;
  played: Card[];
  tricks: { leader: Seat; cards: (Card | null)[] }[];
  /**
   * What the player played (the route's move is judged against it). Optional:
   * a prefetch runs before the player has chosen, so it cannot supply this.
   * TODO(§13.67): return per-card outcomes for every legal declarer card so the
   * prefetch can answer a click without a second (multi-second) extraction.
   */
  playedCard?: { fromNorth: boolean; card: Card };
}

/** The defensive decision before its card is revealed; `possible` is the
 * history-supported layout order and the reply follows that exact order. */
export type RationalSupportInput = Omit<OptimalRouteInput, 'playedCard'> & {
  /** Choose a support-preserving card for an optimal or a mistaken declarer line. */
  aim?: 'cooperate' | 'betray';
};

export type SolverRequest =
  | { type: 'solve-manual'; requestId: number; input: ManualSolveInput }
  | { type: 'generate-random'; requestId: number; seed: number }
  | { type: 'measure-line'; requestId: number; input: MeasureLineInput }
  | { type: 'optimal-route'; requestId: number; input: OptimalRouteInput }
  | { type: 'rational-support'; requestId: number; input: RationalSupportInput }
  | { type: 'defender-classes'; requestId: number; solverId: number }
  | { type: 'game-view'; requestId: number; solverId: number }
  | { type: 'game-command'; requestId: number; solverId: number; command: GameCommand }
  | { type: 'cancel'; requestId: number };

export type SolverResponse =
  | { type: 'completed'; requestId: number; solverId: number; problem: ProblemPayload | null }
  | { type: 'line-rate'; requestId: number; rate: number }
  | { type: 'optimal-route'; requestId: number; reached: boolean[]; complete: boolean;
      /** The route's own move at the requested (pre-play) node. */
      action: { fromNorth: boolean; card: Card };
      /**
       * When the player's card differs, the per-layout outcome of the complete
       * route forced by it (same public information) — never double-dummy counts.
       */
      forcedReached?: boolean[];
      /** Weighted success of the best route, and of the route the player chose. */
      bestRate: number;
      playedRate: number }
  | { type: 'rational-support'; requestId: number; allowed: (Card | null)[][];
      /** Best actions for the current defence aim. */
      recommended: (Card | null)[];
      /** Distinct rational classes compatible with the current training aim;
       * incomplete solving only removes observations proved infeasible. */
      branches: (Card | null)[];
      /** Existing observation classes with legality-only mechanical certificates. */
      trivial?: (Card | null)[];
      /** Success rate of the selected recommendation tier. */
      declarerSuccessRate: number; complete: boolean }
  | { type: 'defender-classes'; requestId: number; classes: [Card, Card[]][] }
  | { type: 'game-view'; requestId: number; view: GameViewData }
  | { type: 'timed-out'; requestId: number }
  | { type: 'cancelled'; requestId: number }
  | { type: 'failed'; requestId: number; error: string };

export function isTerminalSolverResponse(value: unknown): value is SolverResponse {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return (
    type === 'completed' ||
    type === 'line-rate' ||
    type === 'optimal-route' ||
    type === 'rational-support' ||
    type === 'defender-classes' ||
    type === 'game-view' ||
    type === 'timed-out' ||
    type === 'cancelled' ||
    type === 'failed'
  );
}

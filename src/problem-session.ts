/**
 * Whole-problem lifecycle for the UI: keeps the current problem on screen
 * while a new one is being solved off-thread, exposes the busy flag that the
 * cancel control follows, and never replaces a good problem with a failure.
 */

import { problemFromPayload, type Problem } from './core/problem';
import type { Card } from './core/cards';
import type { ManualSolveInput, MeasureLineInput, OptimalRouteInput, RationalSupportInput } from './core/solver-protocol';
import { SolverCancelledError, type SolvedProblem } from './solver-client';

export interface SolverRequester {
  solveManual(input: ManualSolveInput): Promise<SolvedProblem | null>;
  generateRandom(): Promise<SolvedProblem>;
  measureLine(input: MeasureLineInput): Promise<number>;
  optimalRoute(
    input: OptimalRouteInput,
  ): Promise<{
    reached: boolean[];
    complete: boolean;
    action: { fromNorth: boolean; card: Card };
    forcedReached?: boolean[];
    bestRate: number;
    playedRate: number;
  }>;
  rationalSupport?(input: RationalSupportInput): Promise<{
    allowed: (Card | null)[][];
    recommended: (Card | null)[];
    branches: (Card | null)[];
    trivial?: (Card | null)[];
    declarerSuccessRate: number;
    complete: boolean;
  }>;
  defenderClasses(solverId: number): Promise<[Card, Card[]][]>;
  cancel(): void;
}

export type SolveOutcome = 'applied' | 'unsolvable' | 'cancelled' | 'failed';

export interface ProblemSessionOptions {
  onProblem: (problem: Problem) => void;
  onBusy?: (busy: boolean) => void;
  /** Fires only for fixed deals, which are the ones the user may cancel. */
  onManual?: (solving: boolean) => void;
  onError?: (error: unknown) => void;
}

export class ProblemSession {
  problem: Problem | null = null;
  private pending = 0;
  private manualPending = 0;

  constructor(
    private readonly requester: SolverRequester,
    private readonly options: ProblemSessionOptions,
  ) {}

  get busy(): boolean {
    return this.pending > 0;
  }

  /** Apply one fixed deal. The current problem stays until the solve lands. */
  async solveManual(input: ManualSolveInput): Promise<SolveOutcome> {
    return this.run(() => this.requester.solveManual(input), 'manual');
  }

  /** Deal a fresh random problem, retrying internally on the wall clock. */
  async newRandom(): Promise<SolveOutcome> {
    return this.run(() => this.requester.generateRandom(), 'random');
  }

  /** Abort the in-flight solve; the current problem is left untouched. */
  cancel(): void {
    this.requester.cancel();
  }

  /**
   * Ask the worker for the exposed line's rate. Heavy, so it never runs on the
   * main thread; the UI applies the answer when it arrives.
   */
  async measureLine(steps: MeasureLineInput['steps'], consistent: number[]): Promise<number | null> {
    const solverId = this.problem?.solverId;
    if (solverId === undefined) return null;
    try {
      return await this.requester.measureLine({ solverId, steps, consistent });
    } catch (error) {
      this.options.onError?.(error);
      return null;
    }
  }

  /**
   * Ask the worker for the verified optimal route's per-layout outcome. Heavy,
   * so it never runs on the main thread; the UI applies the answer when it lands.
   */
  async optimalRoute(input: Omit<OptimalRouteInput, 'solverId'>): Promise<{
    reached: boolean[];
    complete: boolean;
    action: { fromNorth: boolean; card: Card };
    forcedReached?: boolean[];
    bestRate: number;
    playedRate: number;
  } | null> {
    const solverId = this.problem?.solverId;
    if (solverId === undefined) return null;
    try {
      return await this.requester.optimalRoute({ solverId, ...input });
    } catch (error) {
      this.options.onError?.(error);
      return null;
    }
  }

  /** Defensive choices calculated before the card is shown. */
  async rationalSupport(input: Omit<RationalSupportInput, 'solverId'>): Promise<{
    allowed: (Card | null)[][];
    recommended: (Card | null)[];
    branches: (Card | null)[];
    trivial?: (Card | null)[];
    declarerSuccessRate: number;
    complete: boolean;
  } | null> {
    const solverId = this.problem?.solverId;
    if (solverId === undefined || !this.requester.rationalSupport) return null;
    try {
      return await this.requester.rationalSupport({ solverId, ...input });
    } catch (error) {
      this.options.onError?.(error);
      return null;
    }
  }

  /**
   * Fetch the deal's defender equivalence classes in the background: they cost
   * seconds, so the deal lands first and this fills them in when ready.
   */
  async loadDefenderClasses(): Promise<boolean> {
    const solverId = this.problem?.solverId;
    if (solverId === undefined || this.problem?.defenderClasses) return false;
    try {
      const classes = await this.requester.defenderClasses(solverId);
      if (!this.problem || this.problem.solverId !== solverId) return false;
      this.problem.defenderClasses = new Map(
        classes.map(([card, members]) => [card, [...members]]),
      );
      return true;
    } catch (error) {
      this.options.onError?.(error);
      return false;
    }
  }

  private async run(
    solve: () => Promise<SolvedProblem | null>,
    kind: 'manual' | 'random',
  ): Promise<SolveOutcome> {
    this.pending += 1;
    if (this.pending === 1) this.options.onBusy?.(true);
    if (kind === 'manual') {
      this.manualPending += 1;
      if (this.manualPending === 1) this.options.onManual?.(true);
    }
    try {
      const solved = await solve();
      if (!solved) return 'unsolvable';
      this.problem = problemFromPayload(solved.problem);
      this.problem.solverId = solved.solverId;
      this.options.onProblem(this.problem);
      return 'applied';
    } catch (error) {
      if (error instanceof SolverCancelledError) return 'cancelled';
      this.options.onError?.(error);
      return 'failed';
    } finally {
      if (kind === 'manual') {
        this.manualPending -= 1;
        if (this.manualPending === 0) this.options.onManual?.(false);
      }
      this.pending -= 1;
      if (this.pending === 0) this.options.onBusy?.(false);
    }
  }
}

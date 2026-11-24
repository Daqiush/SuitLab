/**
 * Whole-problem lifecycle for the UI: keeps the current problem on screen
 * while a new one is being solved off-thread, exposes the busy flag that the
 * cancel control follows, and never replaces a good problem with a failure.
 */

import { problemFromPayload, type Problem } from './core/problem';
import type { ManualSolveInput, ProblemPayload } from './core/solver-protocol';
import { SolverCancelledError } from './solver-client';

export interface SolverRequester {
  solveManual(input: ManualSolveInput): Promise<ProblemPayload | null>;
  generateRandom(): Promise<ProblemPayload>;
  cancel(): void;
}

export type SolveOutcome = 'applied' | 'unsolvable' | 'cancelled' | 'failed';

export interface ProblemSessionOptions {
  onProblem: (problem: Problem) => void;
  onBusy?: (busy: boolean) => void;
  onError?: (error: unknown) => void;
}

export class ProblemSession {
  problem: Problem | null = null;
  private pending = 0;

  constructor(
    private readonly requester: SolverRequester,
    private readonly options: ProblemSessionOptions,
  ) {}

  get busy(): boolean {
    return this.pending > 0;
  }

  /** Apply one fixed deal. The current problem stays until the solve lands. */
  async solveManual(input: ManualSolveInput): Promise<SolveOutcome> {
    return this.run(() => this.requester.solveManual(input));
  }

  /** Deal a fresh random problem, retrying internally on the wall clock. */
  async newRandom(): Promise<SolveOutcome> {
    return this.run(() => this.requester.generateRandom());
  }

  /** Abort the in-flight solve; the current problem is left untouched. */
  cancel(): void {
    this.requester.cancel();
  }

  private async run(solve: () => Promise<ProblemPayload | null>): Promise<SolveOutcome> {
    this.pending += 1;
    if (this.pending === 1) this.options.onBusy?.(true);
    try {
      const payload = await solve();
      if (!payload) return 'unsolvable';
      this.problem = problemFromPayload(payload);
      this.options.onProblem(this.problem);
      return 'applied';
    } catch (error) {
      if (error instanceof SolverCancelledError) return 'cancelled';
      this.options.onError?.(error);
      return 'failed';
    } finally {
      this.pending -= 1;
      if (this.pending === 0) this.options.onBusy?.(false);
    }
  }
}

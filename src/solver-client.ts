/**
 * Request controller for the solver worker.
 *
 * Owns worker lifetime, request IDs, cancellation, stale-result rejection and
 * the random-generation wall-clock timer. Cancelling terminates the worker
 * (the only reliable way to stop CPU-bound recursion) and the next request
 * transparently gets a fresh worker.
 */

import {
  RANDOM_SOLVE_TIMEOUT_MS,
  type ManualSolveInput,
  type MeasureLineInput,
  type OptimalRouteInput,
  type RationalSupportInput,
  type ProblemPayload,
  type SolverRequest,
  type SolverResponse,
} from './core/solver-protocol';
import type { Card } from './core/cards';

/** A solved problem plus the worker handle used to measure later positions. */
export interface SolvedProblem {
  problem: ProblemPayload;
  solverId: number;
}

export interface SolverWorkerLike {
  postMessage(message: SolverRequest): void;
  terminate(): void;
  onmessage: ((event: { data: SolverResponse }) => void) | null;
  onerror?: ((event: unknown) => void) | null;
}

export interface SolverClientOptions {
  createWorker: () => SolverWorkerLike;
  /** Wall-clock budget for one random attempt; defaults to the protocol constant. */
  randomTimeoutMs?: number;
  setTimeoutFn?: (handler: () => void, timeoutMs: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
  randomSeed?: () => number;
}

export class SolverCancelledError extends Error {
  constructor() {
    super('solve cancelled');
    this.name = 'SolverCancelledError';
  }
}

interface Pending {
  kind: 'manual' | 'random' | 'measure' | 'classes' | 'route' | 'rational';
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: unknown;
  seed?: number;
}

export class SolverClient {
  private worker: SolverWorkerLike | null = null;
  private nextRequestId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly randomTimeoutMs: number;
  private readonly setTimeoutFn: (handler: () => void, timeoutMs: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;
  private readonly randomSeed: () => number;

  constructor(private readonly options: SolverClientOptions) {
    this.randomTimeoutMs = options.randomTimeoutMs ?? RANDOM_SOLVE_TIMEOUT_MS;
    this.setTimeoutFn = options.setTimeoutFn ?? ((handler, ms) => setTimeout(handler, ms));
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((handle) => clearTimeout(handle as never));
    this.randomSeed = options.randomSeed ?? (() => Math.floor(Math.random() * 0x100000000));
  }

  /** Solve one fixed deal. No wall-clock timer: the user cancels instead. */
  solveManual(input: ManualSolveInput): Promise<SolvedProblem | null> {
    return new Promise<SolvedProblem | null>((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.pending.set(requestId, {
        kind: 'manual',
        resolve: (value) => resolve((value as SolvedProblem | null) ?? null),
        reject,
        timer: null,
      });
      this.ensureWorker().postMessage({ type: 'solve-manual', requestId, input });
    });
  }

  /**
   * Generate a random problem. One attempt that exceeds the wall-clock budget
   * is abandoned (worker terminated) and a fresh attempt starts silently, so a
   * pathological deal never blocks the UI.
   */
  generateRandom(): Promise<SolvedProblem> {
    return new Promise<SolvedProblem>((resolve, reject) => {
      const attempt = (): void => {
        const requestId = this.nextRequestId++;
        const seed = this.randomSeed();
        const timer = this.setTimeoutFn(() => {
          this.pending.delete(requestId);
          this.restartWorker();
          attempt();
        }, this.randomTimeoutMs);
        this.pending.set(requestId, {
          kind: 'random',
          resolve: (value) => {
            if (value) resolve(value as SolvedProblem);
            else attempt();
          },
          reject,
          timer,
          seed,
        });
        this.ensureWorker().postMessage({ type: 'generate-random', requestId, seed });
      };
      attempt();
    });
  }

  /**
   * Ask the worker that solved a problem for the exposed line's rate. Runs off
   * the main thread, so a click never waits for the search.
   */
  measureLine(input: MeasureLineInput): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.pending.set(requestId, {
        kind: 'measure',
        resolve: (value) => resolve(value as number),
        reject,
        timer: null,
      });
      this.ensureWorker().postMessage({ type: 'measure-line', requestId, input });
    });
  }

  /**
   * Ask the worker for the verified optimal route's per-layout outcome, so the
   * game can pin the deal. Heavy (seconds on a full deal), so it never runs on
   * the main thread.
   */
  optimalRoute(input: OptimalRouteInput): Promise<{
    reached: boolean[];
    complete: boolean;
    action: { fromNorth: boolean; card: Card };
    forcedReached?: boolean[];
    bestRate: number;
    playedRate: number;
  }> {
    return new Promise((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.pending.set(requestId, {
        kind: 'route',
        resolve: (value) =>
          resolve(value as unknown as {
            reached: boolean[];
            complete: boolean;
            action: { fromNorth: boolean; card: Card };
            forcedReached?: boolean[];
            bestRate: number;
            playedRate: number;
          }),
        reject,
        timer: null,
      });
      this.ensureWorker().postMessage({ type: 'optimal-route', requestId, input });
    });
  }

  /** Calculate the pre-play rational choices away from the UI thread. */
  rationalSupport(input: RationalSupportInput): Promise<{
    allowed: (Card | null)[][];
    recommended: (Card | null)[];
    branches: (Card | null)[];
    trivial?: (Card | null)[];
    declarerSuccessRate: number;
    complete: boolean;
  }> {
    return new Promise((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.pending.set(requestId, {
        kind: 'rational',
        resolve: (value) => resolve(value as { allowed: (Card | null)[][];
          recommended: (Card | null)[]; branches: (Card | null)[];
          trivial?: (Card | null)[];
          declarerSuccessRate: number; complete: boolean }),
        reject,
        timer: null,
      });
      this.ensureWorker().postMessage({ type: 'rational-support', requestId, input });
    });
  }

  /**
   * Ask for the deal's defender equivalence classes. Computed lazily in the
   * worker (seconds), so the deal itself never waits for them.
   */
  defenderClasses(solverId: number): Promise<[Card, Card[]][]> {
    return new Promise<[Card, Card[]][]>((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.pending.set(requestId, {
        kind: 'classes',
        resolve: (value) => resolve(value as [Card, Card[]][]),
        reject,
        timer: null,
      });
      this.ensureWorker().postMessage({ type: 'defender-classes', requestId, solverId });
    });
  }

  /** Terminate the in-flight solve; the next request gets a fresh worker. */
  cancel(): void {
    const cancelled: Pending[] = [];
    for (const [requestId, entry] of this.pending) {
      this.pending.delete(requestId);
      cancelled.push(entry);
    }
    this.restartWorker();
    for (const entry of cancelled) {
      if (entry.timer !== null) this.clearTimeoutFn(entry.timer);
      if (entry.kind === 'manual') entry.reject(new SolverCancelledError());
    }
  }

  /** Drop the worker without rejecting pending manual solves. */
  dispose(): void {
    this.restartWorker();
  }

  private ensureWorker(): SolverWorkerLike {
    if (!this.worker) {
      const worker = this.options.createWorker();
      worker.onmessage = (event) => this.receive(event.data);
      this.worker = worker;
    }
    return this.worker;
  }

  private restartWorker(): void {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.terminate();
      this.worker = null;
    }
  }

  private receive(response: SolverResponse): void {
    const entry = this.pending.get(response.requestId);
    if (!entry) return; // stale or late result from a terminated worker
    this.pending.delete(response.requestId);
    if (entry.timer !== null) this.clearTimeoutFn(entry.timer);

    switch (response.type) {
      case 'completed':
        entry.resolve({
          problem: response.problem,
          solverId: response.solverId,
        } as unknown as ProblemPayload);
        return;
      case 'line-rate':
        entry.resolve(response.rate);
        return;
      case 'optimal-route':
        entry.resolve({
          reached: response.reached,
          complete: response.complete,
          action: response.action,
          forcedReached: response.forcedReached,
          bestRate: response.bestRate,
          playedRate: response.playedRate,
        });
        return;
      case 'rational-support':
        entry.resolve({ allowed: response.allowed, recommended: response.recommended,
          branches: response.branches, trivial: response.trivial,
          declarerSuccessRate: response.declarerSuccessRate, complete: response.complete });
        return;
      case 'defender-classes':
        entry.resolve(response.classes);
        return;
      case 'timed-out':
        if (entry.kind === 'random') {
          this.restartWorker();
          entry.resolve(null as unknown as ProblemPayload);
        } else {
          entry.reject(new Error('solve timed out'));
        }
        return;
      case 'cancelled':
        entry.reject(new SolverCancelledError());
        return;
      case 'failed':
        entry.reject(new Error(response.error));
        return;
      default:
        entry.reject(new Error('unknown solver response'));
    }
  }
}

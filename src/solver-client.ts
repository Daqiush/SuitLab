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
  type ProblemPayload,
  type SolverRequest,
  type SolverResponse,
} from './core/solver-protocol';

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
  kind: 'manual' | 'random';
  resolve: (problem: ProblemPayload | null) => void;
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
  solveManual(input: ManualSolveInput): Promise<ProblemPayload | null> {
    return new Promise<ProblemPayload | null>((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.pending.set(requestId, { kind: 'manual', resolve, reject, timer: null });
      this.ensureWorker().postMessage({ type: 'solve-manual', requestId, input });
    });
  }

  /**
   * Generate a random problem. One attempt that exceeds the wall-clock budget
   * is abandoned (worker terminated) and a fresh attempt starts silently, so a
   * pathological deal never blocks the UI.
   */
  generateRandom(): Promise<ProblemPayload> {
    return new Promise<ProblemPayload>((resolve, reject) => {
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
          resolve: (problem) => {
            if (problem) resolve(problem);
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
        entry.resolve(response.problem);
        return;
      case 'timed-out':
        if (entry.kind === 'random') {
          this.restartWorker();
          entry.resolve(null);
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

/**
 * Solver worker endpoint.
 *
 * Exact solving is CPU-bound, so it runs off the main thread. The endpoint is
 * a plain function (`handleSolverRequest`) plus a thin `self.onmessage` hook,
 * which keeps it testable without a real Worker. Cancellation is enforced by
 * terminating the worker, so no cooperative checks are needed inside the
 * strategy frontier recursion.
 *
 * Solved problems stay in memory behind a `solverId`, so the warmed frontier
 * can answer "what is the exposed line's rate now?" during play without
 * re-solving from scratch on the main thread.
 */

import { generateProblem, problemFromHands, problemToPayload, type Problem } from './core/problem';
import { layoutWeights, type LineSolver, type LineState } from './core/line';
import { mulberry32 } from './core/rng';
import type {
  ManualSolveInput,
  MeasureLineInput,
  ProblemPayload,
  SolverRequest,
  SolverResponse,
} from './core/solver-protocol';

/** A solved deal: the warmed solver plus its cloneable payload. */
export interface SolvedDeal {
  solver: LineSolver;
  payload: ProblemPayload;
}

export interface SolverWorkerDeps {
  solveManual(input: ManualSolveInput): SolvedDeal | null;
  generateRandom(seed: number): SolvedDeal | null;
}

function dealOf(problem: Problem | null): SolvedDeal | null {
  if (!problem || !problem.line) return null;
  return { solver: problem.line, payload: problemToPayload(problem) };
}

export function defaultSolverDeps(): SolverWorkerDeps {
  return {
    solveManual: (input) =>
      dealOf(
        problemFromHands(
          input.north,
          input.south,
          input.northEntries,
          input.openingLeader,
          input.target,
        ),
      ),
    generateRandom: (seed) => dealOf(generateProblem(mulberry32(seed))),
  };
}

/** Solved problems kept warm in the worker, keyed by the id handed to the UI. */
export interface SolverRegistry {
  store(solver: LineSolver, payload: ProblemPayload): number;
  measure(input: MeasureLineInput): number;
}

export function createSolverRegistry(): SolverRegistry {
  const solvers = new Map<
    number,
    { solver: LineSolver; payload: ProblemPayload; prior: Set<number> | null }
  >();
  let nextId = 1;

  return {
    store(solver, payload) {
      const id = nextId++;
      solvers.set(id, { solver, payload, prior: null });
      return id;
    },
    measure(input) {
      const entry = solvers.get(input.solverId);
      if (!entry) throw new Error(`unknown solverId: ${input.solverId}`);
      const { solver, payload } = entry;
      const all = payload.layouts.map((_, index) => index);

      if (entry.prior === null) {
        const state: LineState = {
          south: payload.south,
          north: payload.north,
          westPlayed: 0,
          eastPlayed: 0,
          leader: payload.openingLeader,
          trick: [],
          entries: payload.northEntries,
          tricksNS: 0,
          tricksPlayed: 0,
        };
        entry.prior = new Set(solver.successSet(all, state));
      }

      const outcomes = solver.outcomesAlongPath(input.steps, all);
      const consistent = new Set(input.consistent);
      const weights = layoutWeights(payload.north, payload.south, payload.layouts);

      let mass = 0;
      let total = 0;
      for (const index of all) {
        total += weights[index];
        if (!consistent.has(index)) {
          // Ruled-out layouts stay in the denominator, scored as ideal play.
          if (entry.prior.has(index)) mass += weights[index];
          continue;
        }
        if (outcomes[index] >= 1) mass += weights[index];
      }
      return total === 0 ? 0 : mass / total;
    },
  };
}

export function handleSolverRequest(
  request: SolverRequest,
  deps: SolverWorkerDeps = defaultSolverDeps(),
  registry: SolverRegistry = createSolverRegistry(),
): SolverResponse {
  try {
    switch (request.type) {
      case 'solve-manual': {
        const deal = deps.solveManual(request.input);
        return {
          type: 'completed',
          requestId: request.requestId,
          solverId: deal ? registry.store(deal.solver, deal.payload) : 0,
          problem: deal ? deal.payload : null,
        };
      }
      case 'generate-random': {
        const deal = deps.generateRandom(request.seed);
        return {
          type: 'completed',
          requestId: request.requestId,
          solverId: deal ? registry.store(deal.solver, deal.payload) : 0,
          problem: deal ? deal.payload : null,
        };
      }
      case 'measure-line':
        return {
          type: 'line-rate',
          requestId: request.requestId,
          rate: registry.measure(request.input),
        };
      case 'cancel':
        return { type: 'cancelled', requestId: request.requestId };
      default:
        return {
          type: 'failed',
          requestId: (request as { requestId: number }).requestId,
          error: `unsupported request: ${String((request as { type?: unknown }).type)}`,
        };
    }
  } catch (error) {
    return {
      type: 'failed',
      requestId: (request as { requestId: number }).requestId,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Wire the endpoint to a dedicated worker scope (skipped in tests/Node). */
const scope = globalThis as unknown as {
  postMessage?: (message: unknown) => void;
  onmessage?: ((event: { data: SolverRequest }) => void) | null;
  document?: unknown;
};

if (typeof scope.postMessage === 'function' && scope.document === undefined) {
  const post = scope.postMessage.bind(scope);
  const registry = createSolverRegistry();
  scope.onmessage = (event) => {
    post(handleSolverRequest(event.data, defaultSolverDeps(), registry));
  };
}

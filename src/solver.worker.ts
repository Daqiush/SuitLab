/**
 * Solver worker endpoint.
 *
 * Exact solving is CPU-bound, so it runs off the main thread. The endpoint is
 * a plain function (`handleSolverRequest`) plus a thin `self.onmessage` hook,
 * which keeps it testable without a real Worker. Cancellation is enforced by
 * terminating the worker, so no cooperative checks are needed inside the
 * strategy frontier recursion.
 */

import { generateProblem, problemFromHands, problemToPayload } from './core/problem';
import { mulberry32 } from './core/rng';
import type {
  ManualSolveInput,
  ProblemPayload,
  SolverRequest,
  SolverResponse,
} from './core/solver-protocol';

export interface SolverWorkerDeps {
  solveManual(input: ManualSolveInput): ProblemPayload | null;
  generateRandom(seed: number): ProblemPayload | null;
}

export function defaultSolverDeps(): SolverWorkerDeps {
  return {
    solveManual(input) {
      const problem = problemFromHands(
        input.north,
        input.south,
        input.northEntries,
        input.openingLeader,
        input.target,
      );
      return problem ? problemToPayload(problem) : null;
    },
    generateRandom(seed) {
      return problemToPayload(generateProblem(mulberry32(seed)));
    },
  };
}

export function handleSolverRequest(
  request: SolverRequest,
  deps: SolverWorkerDeps = defaultSolverDeps(),
): SolverResponse {
  try {
    switch (request.type) {
      case 'solve-manual':
        return {
          type: 'completed',
          requestId: request.requestId,
          problem: deps.solveManual(request.input),
        };
      case 'generate-random':
        return {
          type: 'completed',
          requestId: request.requestId,
          problem: deps.generateRandom(request.seed),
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
  scope.onmessage = (event) => {
    post(handleSolverRequest(event.data));
  };
}

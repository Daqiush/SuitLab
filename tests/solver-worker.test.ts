import { describe, expect, it, vi } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { LineSolver } from '../src/core/line';
import { problemFromPayload } from '../src/core/problem';
import {
  defaultSolverDeps,
  handleSolverRequest,
  type SolvedDeal,
  type SolverRegistry,
  type SolverWorkerDeps,
} from '../src/solver.worker';
import type { ProblemPayload } from '../src/core/solver-protocol';

const samplePayload: ProblemPayload = {
  north: 1,
  south: 2,
  northEntries: 1,
  openingLeader: SOUTH,
  roundLimit: 4,
  target: 3,
  targetKind: 'push',
  successRate: 0.5,
  layoutCount: 1,
  layouts: [[2, 4, 1, 8]],
  ddValues: [3],
  lineSnapshot: {
    layouts: [[2, 4, 1, 8]],
    weights: [1],
    target: 3,
    northEntries: 1,
    tieBreak: 'low',
    openingLeader: SOUTH,
    frontierMemo: [],
  },
};

/** The registry only needs the solver handle; these tests never measure. */
const stubSolver = {
  successSet: () => [],
  outcomesAlongPath: () => new Int8Array(0),
} as unknown as LineSolver;
const sampleDeal: SolvedDeal = { solver: stubSolver, payload: samplePayload };

function fakeDeps(overrides: Partial<SolverWorkerDeps> = {}): SolverWorkerDeps {
  return {
    solveManual: vi.fn(() => sampleDeal),
    generateRandom: vi.fn(() => sampleDeal),
    ...overrides,
  };
}

describe('solver worker endpoint', () => {
  it('answers a manual request with the solved payload', () => {
    const solveManual = vi.fn(() => sampleDeal);
    const response = handleSolverRequest(
      {
        type: 'solve-manual',
        requestId: 7,
        input: { north: 5, south: 6, northEntries: Infinity, openingLeader: SOUTH, target: 3 },
      },
      fakeDeps({ solveManual }),
    );

    expect(response).toEqual({ type: 'completed', solverId: 1, requestId: 7, problem: samplePayload });
    expect(solveManual).toHaveBeenCalledWith({
      north: 5,
      south: 6,
      northEntries: Infinity,
      openingLeader: SOUTH,
      target: 3,
    });
  });

  it('passes the seed of a random request through to generation', () => {
    const generateRandom = vi.fn(() => sampleDeal);
    const response = handleSolverRequest(
      { type: 'generate-random', requestId: 8, seed: 4242 },
      fakeDeps({ generateRandom }),
    );

    expect(response).toEqual({ type: 'completed', solverId: 1, requestId: 8, problem: samplePayload });
    expect(generateRandom).toHaveBeenCalledWith(4242);
  });

  it('reports an unsolvable manual request as an empty completion', () => {
    const response = handleSolverRequest(
      {
        type: 'solve-manual',
        requestId: 9,
        input: { north: 1, south: 2, northEntries: 0, openingLeader: SOUTH, target: 3 },
      },
      fakeDeps({ solveManual: () => null }),
    );

    expect(response).toEqual({ type: 'completed', solverId: 0, requestId: 9, problem: null });
  });

  it('routes a measure request to the solver registry', () => {
    const registry = {
      store: vi.fn(() => 1),
      measure: vi.fn(() => 0.5),
      classes: vi.fn(() => []),
      host: vi.fn(),
    } as unknown as SolverRegistry;
    const input = { solverId: 3, steps: [], consistent: [0, 1] };
    const response = handleSolverRequest(
      { type: 'measure-line', requestId: 12, input },
      fakeDeps(),
      registry,
    );

    expect(response).toEqual({ type: 'line-rate', requestId: 12, rate: 0.5 });
    expect(registry.measure).toHaveBeenCalledWith(input);
  });

  it('serialises thrown errors into a failed response', () => {
    const response = handleSolverRequest(
      { type: 'generate-random', requestId: 10, seed: 1 },
      fakeDeps({
        generateRandom: () => {
          throw new Error('boom');
        },
      }),
    );

    expect(response).toEqual({ type: 'failed', requestId: 10, error: 'boom' });
  });

  it('answers a cancel request without touching the solver', () => {
    const deps = fakeDeps();
    const response = handleSolverRequest({ type: 'cancel', requestId: 11 }, deps);

    expect(response).toEqual({ type: 'cancelled', requestId: 11 });
    expect(deps.solveManual).not.toHaveBeenCalled();
    expect(deps.generateRandom).not.toHaveBeenCalled();
  });

  it('builds a real problem whose payload restores a warmed solver', () => {
    const deps = defaultSolverDeps();
    const response = handleSolverRequest(
      {
        type: 'solve-manual',
        requestId: 12,
        input: {
          north: hand('AKQ'),
          south: hand('JT'),
          northEntries: Infinity,
          openingLeader: SOUTH,
          target: 2,
        },
      },
      deps,
    );

    expect(response.type).toBe('completed');
    const problem = (response as { problem: ProblemPayload | null }).problem;
    expect(problem).not.toBeNull();
    if (!problem) throw new Error('expected a completed problem payload');
    expect(problem).not.toHaveProperty('line');
    const cloned = structuredClone(problem);
    const restored = problemFromPayload(cloned);
    expect(restored.line).toBeInstanceOf(LineSolver);
    expect(restored.successRate).toBe(problem.successRate);
  });
});

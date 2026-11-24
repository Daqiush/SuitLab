import { describe, expect, it } from 'vitest';
import {
  RANDOM_SOLVE_TIMEOUT_MS,
  isTerminalSolverResponse,
  type ProblemPayload,
  type SolverRequest,
  type SolverResponse,
} from '../src/core/solver-protocol';
import { SOUTH } from '../src/core/dd';

describe('solver worker protocol', () => {
  it('uses a 10 second random-generation timeout', () => {
    expect(RANDOM_SOLVE_TIMEOUT_MS).toBe(10_000);
  });

  it('represents manual, random, and cancel requests with request IDs', () => {
    const requests: SolverRequest[] = [
      {
        type: 'solve-manual',
        requestId: 1,
        input: { north: 1, south: 2, northEntries: 0, openingLeader: SOUTH, target: 3 },
      },
      { type: 'generate-random', requestId: 2, seed: 42 },
      { type: 'cancel', requestId: 2 },
    ];

    expect(requests.map((request) => request.type)).toEqual([
      'solve-manual',
      'generate-random',
      'cancel',
    ]);
    expect(requests.map((request) => request.requestId)).toEqual([1, 2, 2]);
  });

  it('keeps class instances out of the problem payload', () => {
    const payload: ProblemPayload = {
      north: 1,
      south: 2,
      northEntries: 0,
      openingLeader: SOUTH,
      roundLimit: 3,
      target: 2,
      targetKind: 'push',
      successRate: 0.5,
      layoutCount: 1,
      layouts: [[2, 4, 1, 8]],
      ddValues: [2],
      lineSnapshot: {
        layouts: [[2, 4, 1, 8]],
        weights: [1],
        target: 2,
        northEntries: 0,
        tieBreak: 'low',
        openingLeader: SOUTH,
        frontierMemo: [],
      },
    };

    expect(payload).not.toHaveProperty('line');
    expect(structuredClone(payload)).toEqual(payload);
  });

  it('recognises every terminal response', () => {
    const responses: SolverResponse[] = [
      { type: 'completed', requestId: 1, solverId: 1, problem: null },
      { type: 'line-rate', requestId: 5, rate: 0.5 },
      { type: 'timed-out', requestId: 2 },
      { type: 'cancelled', requestId: 3 },
      { type: 'failed', requestId: 4, error: 'boom' },
    ];

    expect(responses.every(isTerminalSolverResponse)).toBe(true);
  });
});

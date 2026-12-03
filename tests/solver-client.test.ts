import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOUTH } from '../src/core/dd';
import type { ProblemPayload, SolverRequest, SolverResponse } from '../src/core/solver-protocol';
import {
  SolverCancelledError,
  SolverClient,
  type SolverWorkerLike,
} from '../src/solver-client';

const payload: ProblemPayload = {
  north: 1,
  south: 2,
  northEntries: 0,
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
    northEntries: 0,
    tieBreak: 'low',
    openingLeader: SOUTH,
    frontierMemo: [],
  },
};

class FakeWorker implements SolverWorkerLike {
  readonly posted: SolverRequest[] = [];
  terminated = false;
  onmessage: ((event: { data: SolverResponse }) => void) | null = null;

  postMessage(message: SolverRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(response: SolverResponse): void {
    this.onmessage?.({ data: response });
  }
}

function setup(): { client: SolverClient; workers: FakeWorker[] } {
  const workers: FakeWorker[] = [];
  const client = new SolverClient({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    randomSeed: () => 1234,
  });
  return { client, workers };
}

describe('SolverClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves a manual solve and ignores stale results', async () => {
    const { client, workers } = setup();
    const solved = client.solveManual({ north: 1, south: 2, northEntries: 0, target: 3 });

    expect(workers[0].posted[0]).toMatchObject({ type: 'solve-manual', requestId: 1 });
    workers[0].reply({ type: 'completed', solverId: 1, requestId: 99, problem: payload });
    workers[0].reply({ type: 'completed', solverId: 1, requestId: 1, problem: payload });

    await expect(solved).resolves.toEqual({ problem: payload, solverId: 1 });
  });

  it('keeps a manual solve alive past the random timeout', async () => {
    const { client, workers } = setup();
    const solved = client.solveManual({ north: 1, south: 2, northEntries: 0, target: 3 });

    vi.advanceTimersByTime(60_000);
    expect(workers.length).toBe(1);
    expect(workers[0].terminated).toBe(false);

    workers[0].reply({ type: 'completed', solverId: 1, requestId: 1, problem: payload });
    await expect(solved).resolves.toEqual({ problem: payload, solverId: 1 });
  });

  it('terminates the worker on cancel and starts a fresh one afterwards', async () => {
    const { client, workers } = setup();
    const solved = client.solveManual({ north: 1, south: 2, northEntries: 0, target: 3 });

    client.cancel();
    await expect(solved).rejects.toBeInstanceOf(SolverCancelledError);
    expect(workers[0].terminated).toBe(true);

    const next = client.solveManual({ north: 1, south: 2, northEntries: 0, target: 3 });
    expect(workers.length).toBe(2);
    workers[1].reply({ type: 'completed', solverId: 1, requestId: workers[1].posted[0].requestId, problem: payload });
    await expect(next).resolves.toEqual({ problem: payload, solverId: 1 });
  });

  it('retries a random solve that exceeds ten seconds', async () => {
    const { client, workers } = setup();
    const generated = client.generateRandom();

    expect(workers[0].posted[0]).toMatchObject({ type: 'generate-random', seed: 1234 });

    vi.advanceTimersByTime(9_999);
    expect(workers.length).toBe(1);

    vi.advanceTimersByTime(1);
    expect(workers[0].terminated).toBe(true);
    expect(workers.length).toBe(2);
    expect(workers[1].posted[0]).toMatchObject({ type: 'generate-random' });

    workers[1].reply({
      type: 'completed',
      solverId: 1,
      requestId: workers[1].posted[0].requestId,
      problem: payload,
    });
    await expect(generated).resolves.toEqual({ problem: payload, solverId: 1 });
  });

  it('drops a late completion from a terminated worker', async () => {
    const { client, workers } = setup();
    const generated = client.generateRandom();
    const firstWorker = workers[0];
    const firstRequestId = firstWorker.posted[0].requestId;

    vi.advanceTimersByTime(10_000);
    firstWorker.reply({ type: 'completed', solverId: 1, requestId: firstRequestId, problem: payload });

    workers[1].reply({
      type: 'completed',
      solverId: 1,
      requestId: workers[1].posted[0].requestId,
      problem: { ...payload, successRate: 0.25 },
    });
    await expect(generated).resolves.toMatchObject({ problem: { successRate: 0.25 } });
  });

  it('surfaces a failed solve as a rejected promise', async () => {
    const { client, workers } = setup();
    const solved = client.solveManual({ north: 1, south: 2, northEntries: 0, target: 3 });

    workers[0].reply({ type: 'failed', requestId: 1, error: 'boom' });
    await expect(solved).rejects.toThrow('boom');
  });

  it('delivers an optimal-route response to its waiting request', async () => {
    const { client, workers } = setup();
    const route = client.optimalRoute({
      solverId: 1,
      possible: [0],
      north: 1,
      south: 2,
      westPlayed: 0,
      eastPlayed: 0,
      leader: SOUTH,
      trick: [],
      tricksNS: 0,
      entries: Infinity,
      played: [],
      tricks: [],
    });
    const requestId = workers[0].posted[0].requestId;
    const answer = {
      reached: [true],
      complete: true,
      action: { fromNorth: false, card: 1 as never },
      bestRate: 1,
      playedRate: 1,
    };
    workers[0].reply({ type: 'optimal-route', requestId, ...answer });

    await expect(route).resolves.toEqual(answer);
  });

  it('delivers pre-play rational choices without changing their layout order', async () => {
    const { client, workers } = setup();
    const support = client.rationalSupport({
      solverId: 1, possible: [7, 3], north: 1, south: 2,
      westPlayed: 0, eastPlayed: 0, leader: SOUTH, trick: [1],
      tricksNS: 0, entries: Infinity, played: [1], tricks: [],
    });
    expect(workers[0].posted[0].type).toBe('rational-support');
    const requestId = workers[0].posted[0].requestId;
    workers[0].reply({ type: 'rational-support', requestId,
      allowed: [[9, 10], [4]], recommended: [4], branches: [4, 9, 10], declarerSuccessRate: 0,
      complete: true });
    await expect(support).resolves.toEqual({ allowed: [[9, 10], [4]],
      recommended: [4], branches: [4, 9, 10], declarerSuccessRate: 0, complete: true });
  });
});

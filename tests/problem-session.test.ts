import { describe, expect, it, vi } from 'vitest';
import { hand } from '../src/core/cards';
import type { Card } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { LineSolver } from '../src/core/line';
import type { Problem } from '../src/core/problem';
import type { ManualSolveInput, MeasureLineInput, ProblemPayload } from '../src/core/solver-protocol';
import { ProblemSession, type SolverRequester } from '../src/problem-session';
import { SolverCancelledError, type SolvedProblem } from '../src/solver-client';

/**
 * Fixtures stay hand-built: a real solve would run the exact strategy frontier
 * and dominate the test run. The session only cares about payload plumbing.
 */
function fakePayload(overrides: Partial<ProblemPayload> = {}): ProblemPayload {
  const layouts = [[hand('AJ74'), hand('2'), hand('KT83'), hand('3')]] as ProblemPayload['layouts'];
  return {
    north: hand('KT83'),
    south: hand('AJ74'),
    northEntries: Infinity,
    openingLeader: SOUTH,
    roundLimit: 4,
    target: 3,
    targetKind: 'push',
    successRate: 0.5,
    layoutCount: 1,
    layouts,
    ddValues: [3],
    lineSnapshot: {
      layouts,
      weights: [1],
      target: 3,
      northEntries: Infinity,
      tieBreak: 'low',
      openingLeader: SOUTH,
      frontierMemo: [],
    },
    ...overrides,
  };
}

class DeferredRequester implements SolverRequester {
  /** The route entry is not exercised by these session tests. */
  async optimalRoute(): Promise<{
    reached: boolean[];
    complete: boolean;
    action: { fromNorth: boolean; card: Card };
    forcedReached?: boolean[];
    bestRate: number;
    playedRate: number;
  }> {
    throw new Error('optimalRoute not used in this test');
  }
  readonly pendingManual: Array<{
    input: ManualSolveInput;
    resolve: (solved: SolvedProblem | null) => void;
    reject: (error: Error) => void;
  }> = [];
  readonly pendingRandom: Array<{
    resolve: (solved: SolvedProblem) => void;
    reject: (error: Error) => void;
  }> = [];
  readonly pendingMeasure: Array<{
    input: MeasureLineInput;
    resolve: (rate: number) => void;
    reject: (error: Error) => void;
  }> = [];
  readonly pendingClasses: Array<{
    solverId: number;
    resolve: (classes: [Card, Card[]][]) => void;
    reject: (error: Error) => void;
  }> = [];
  cancelCount = 0;

  solveManual(input: ManualSolveInput): Promise<SolvedProblem | null> {
    return new Promise((resolve, reject) => {
      this.pendingManual.push({ input, resolve, reject });
    });
  }

  generateRandom(): Promise<SolvedProblem> {
    return new Promise((resolve, reject) => {
      this.pendingRandom.push({ resolve, reject });
    });
  }

  measureLine(input: MeasureLineInput): Promise<number> {
    return new Promise((resolve, reject) => {
      this.pendingMeasure.push({ input, resolve, reject });
    });
  }

  defenderClasses(solverId: number): Promise<[Card, Card[]][]> {
    return new Promise((resolve, reject) => {
      this.pendingClasses.push({ solverId, resolve, reject });
    });
  }

  cancel(): void {
    this.cancelCount += 1;
    for (const entry of this.pendingManual.splice(0)) entry.reject(new SolverCancelledError());
  }
}

function setup(): {
  session: ProblemSession;
  requester: DeferredRequester;
  applied: Problem[];
  busy: boolean[];
} {
  const requester = new DeferredRequester();
  const applied: Problem[] = [];
  const busy: boolean[] = [];
  const session = new ProblemSession(requester, {
    onProblem: (problem) => applied.push(problem),
    onBusy: (value) => busy.push(value),
  });
  return { session, requester, applied, busy };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const manualInput: ManualSolveInput = {
  north: hand('AKT82'),
  south: hand('64'),
  northEntries: Infinity,
  openingLeader: SOUTH,
  target: 4,
};

describe('ProblemSession', () => {
  it('keeps the current problem until a manual solve lands', async () => {
    const { session, requester, applied, busy } = setup();
    const random = session.newRandom();
    requester.pendingRandom[0].resolve({ problem: fakePayload({ target: 3 }), solverId: 1 });
    await random;
    expect(session.problem?.target).toBe(3);

    const solving = session.solveManual(manualInput);
    await flush();
    expect(session.busy).toBe(true);
    expect(session.problem?.target).toBe(3); // still the old problem

    requester.pendingManual[0].resolve({ problem: fakePayload({ target: 4 }), solverId: 1 });
    await expect(solving).resolves.toBe('applied');
    expect(session.problem?.target).toBe(4);
    expect(applied.map((problem) => problem.target)).toEqual([3, 4]);
    expect(busy).toEqual([true, false, true, false]);
  });

  it('leaves the problem untouched when a manual solve is cancelled', async () => {
    const { session, requester } = setup();
    const random = session.newRandom();
    requester.pendingRandom[0].resolve({ problem: fakePayload({ target: 3 }), solverId: 1 });
    await random;

    const solving = session.solveManual(manualInput);
    await flush();
    session.cancel();

    await expect(solving).resolves.toBe('cancelled');
    expect(requester.cancelCount).toBe(1);
    expect(session.problem?.target).toBe(3);
    expect(session.busy).toBe(false);
  });

  it('reports an unsolvable fixed deal without clearing the problem', async () => {
    const { session, requester } = setup();
    const random = session.newRandom();
    requester.pendingRandom[0].resolve({ problem: fakePayload({ target: 3 }), solverId: 1 });
    await random;

    const solving = session.solveManual(manualInput);
    await flush();
    requester.pendingManual[0].resolve(null);

    await expect(solving).resolves.toBe('unsolvable');
    expect(session.problem?.target).toBe(3);
  });

  it('restores a line solver on the applied problem', async () => {
    const { session, requester } = setup();
    const random = session.newRandom();
    requester.pendingRandom[0].resolve({ problem: fakePayload(), solverId: 1 });
    await random;

    expect(session.problem?.line).toBeInstanceOf(LineSolver);
  });

  it('flags only fixed deals as cancellable work', async () => {
    const requester = new DeferredRequester();
    const manual: boolean[] = [];
    const session = new ProblemSession(requester, {
      onProblem: () => {},
      onManual: (solving) => manual.push(solving),
    });

    const random = session.newRandom();
    requester.pendingRandom[0].resolve({ problem: fakePayload(), solverId: 1 });
    await random;
    expect(manual).toEqual([]);

    const solving = session.solveManual(manualInput);
    await flush();
    requester.pendingManual[0].resolve({ problem: fakePayload(), solverId: 1 });
    await solving;
    expect(manual).toEqual([true, false]);
  });

  it('surfaces unexpected failures through onError', async () => {
    const onError = vi.fn();
    const requester = new DeferredRequester();
    const session = new ProblemSession(requester, { onProblem: () => {}, onError });

    const random = session.newRandom();
    requester.pendingRandom[0].reject(new Error('worker died'));

    await expect(random).resolves.toBe('failed');
    expect(onError).toHaveBeenCalledOnce();
    expect(session.busy).toBe(false);
  });
});

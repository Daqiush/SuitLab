import { expect, it, vi } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { layoutWeights } from '../src/core/line';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { problemFromHands } from '../src/core/problem';

it('recovers the reported deal when Node process is unavailable in a browser worker', () => {
  const problem = problemFromHands(hand('AQ64'), hand('T82'), Infinity, SOUTH, 3);
  if (!problem) throw new Error('no problem');
  const weights = layoutWeights(problem.north, problem.south, problem.layouts);

  vi.stubGlobal('process', undefined);
  try {
    const result = extractOptimalPlan({
      layouts: problem.layouts.map((layout, i) => ({
        hands: [layout[SOUTH], layout[WEST], layout[NORTH], layout[EAST]],
        weight: weights[i],
      })),
      start: {
        leader: SOUTH,
        trick: [],
        tricksNS: 0,
        entries: Infinity,
        played: [],
        tricks: [],
      },
      target: 3,
    });
    expect(result.complete).toBe(true);
    expect(result.reached.length).toBe(64);
  } finally {
    vi.unstubAllGlobals();
  }
});

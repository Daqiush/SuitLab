import { describe, expect, it } from 'vitest';
import {
  INACTIVE_OUTCOME,
  dominates,
  evaluationKey,
  pruneFrontier,
  type StrategyEval,
} from '../src/core/frontier';

function evaluation(outcomes: readonly number[], constraint = ''): StrategyEval {
  return { outcomes: Int8Array.from(outcomes), constraint };
}

describe('strategy frontier primitives', () => {
  it('collapses exact duplicate evaluations', () => {
    const first = evaluation([4, 3], 'same-policy');
    const duplicate = evaluation([4, 3], 'same-policy');

    expect(pruneFrontier([first, duplicate])).toEqual([first]);
    expect(evaluationKey(first)).toBe(evaluationKey(duplicate));
  });

  it('removes a strictly dominated result vector', () => {
    const better = evaluation([4, 3]);
    const worse = evaluation([3, 3]);

    expect(dominates(better, worse)).toBe(true);
    expect(dominates(worse, better)).toBe(false);
    expect(pruneFrontier([worse, better])).toEqual([better]);
  });

  it('retains incomparable result vectors', () => {
    const winsFirst = evaluation([4, 2]);
    const winsSecond = evaluation([3, 3]);

    expect(dominates(winsFirst, winsSecond)).toBe(false);
    expect(dominates(winsSecond, winsFirst)).toBe(false);
    expect(pruneFrontier([winsFirst, winsSecond])).toEqual([winsFirst, winsSecond]);
  });

  it('compares only evaluations with the same active layout domain', () => {
    const activeFirst = evaluation([4, INACTIVE_OUTCOME]);
    const sameDomain = evaluation([3, INACTIVE_OUTCOME]);
    const activeSecond = evaluation([INACTIVE_OUTCOME, 2]);

    expect(dominates(activeFirst, sameDomain)).toBe(true);
    expect(dominates(activeFirst, activeSecond)).toBe(false);
    expect(dominates(activeSecond, activeFirst)).toBe(false);
  });

  it('does not compare evaluations with different policy constraints', () => {
    const firstPolicy = evaluation([4, 4], 'Q:finesse');
    const secondPolicy = evaluation([3, 3], 'Q:drop');

    expect(dominates(firstPolicy, secondPolicy)).toBe(false);
    expect(pruneFrontier([firstPolicy, secondPolicy])).toHaveLength(2);
  });
});

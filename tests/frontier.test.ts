import { describe, expect, it } from 'vitest';
import {
  INACTIVE_OUTCOME,
  adversarialMerge,
  dominates,
  evaluationKey,
  pruneFrontier,
  scoreTarget,
  unionFrontiers,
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

  it('collapses equal outcomes from different policy labels', () => {
    const finesse = evaluation([4, 3], 'finesse');
    const drop = evaluation([4, 3], 'drop');

    expect(pruneFrontier([finesse, drop])).toEqual([finesse]);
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

  it('prunes a worse complete policy even when its label differs', () => {
    const firstPolicy = evaluation([4, 4], 'Q:finesse');
    const secondPolicy = evaluation([3, 3], 'Q:drop');

    expect(dominates(firstPolicy, secondPolicy)).toBe(true);
    expect(pruneFrontier([firstPolicy, secondPolicy])).toEqual([firstPolicy]);
  });

  it('unions declarer alternatives and retains incomparable policies', () => {
    const finesse = evaluation([1, 0], 'finesse');
    const drop = evaluation([0, 1], 'drop');

    expect(unionFrontiers([finesse], [drop])).toEqual([finesse, drop]);
  });

  it('lets QJ choose the worse honour against a complete conditional policy', () => {
    const qFinesse = evaluation([1, INACTIVE_OUTCOME, 0], 'Q:finesse');
    const qDrop = evaluation([0, INACTIVE_OUTCOME, 1], 'Q:drop');
    const jFinesse = evaluation([INACTIVE_OUTCOME, 1, 0], 'J:finesse');
    const jDrop = evaluation([INACTIVE_OUTCOME, 0, 1], 'J:drop');
    const weights = [283, 283, 339];

    const bothFinesse = adversarialMerge(qFinesse, jFinesse, 'Q:finesse|J:finesse');
    const bothDrop = adversarialMerge(qDrop, jDrop, 'Q:drop|J:drop');
    const qDropJFinesse = adversarialMerge(qDrop, jFinesse, 'Q:drop|J:finesse');
    const qFinesseJDrop = adversarialMerge(qFinesse, jDrop, 'Q:finesse|J:drop');

    expect(Array.from(bothFinesse.outcomes)).toEqual([1, 1, 0]);
    expect(Array.from(bothDrop.outcomes)).toEqual([0, 0, 1]);
    expect(scoreTarget(bothFinesse, weights, 1)).toBe(566);
    expect(scoreTarget(bothDrop, weights, 1)).toBe(339);
    expect(scoreTarget(qDropJFinesse, weights, 1)).toBe(283);
    expect(scoreTarget(qFinesseJDrop, weights, 1)).toBe(283);
  });
});

import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { WEST, type Hands } from '../src/core/dd';
import { distinctEqualValueObservations } from '../src/core/equivalence';
import type { Plan } from '../src/core/route-value';
import {
  distinctConditionalObservations,
} from '../src/core/rational-support';

const layout = (west: string, east: string): Hands =>
  [0, hand(west), 0, hand(east)];
const unusedPlan: Plan = {
  lead: () => { throw new Error('not used by class comparison'); },
  follow: () => { throw new Error('not used by class comparison'); },
};

describe('two kinds of defender class', () => {
  it('merges a same-hand consecutive QJT run even without a complete frontier', () => {
    expect(distinctEqualValueObservations([layout('QJT', '9')], WEST, [10, 9, 8]))
      .toEqual([10]);
    expect(distinctEqualValueObservations([layout('T9', 'Q')], WEST, [8, 7]))
      .toEqual([8]);
  });

  it('does not join a rank gap or cards held by different defenders', () => {
    expect(distinctEqualValueObservations([layout('QJ9', 'T')], WEST, [10, 9, 7]))
      .toEqual([10, 7]);
    expect(distinctEqualValueObservations([layout('Q', 'J')], WEST, [10, 9]))
      .toEqual([10, 9]);
    expect(distinctEqualValueObservations([
      layout('QJ', 'T'), layout('Q', 'JT'),
    ], WEST, [10, 9])).toEqual([10, 9]);
  });

  it('keeps named nonconsecutive honours separate even if their result rows match', () => {
    const layouts = [layout('Q', 'J'), layout('J', 'Q')];
    const profiles = [{ cards: [10, 9], outcomes: Int8Array.from([4, 4, 4, 4]), plan: unusedPlan }];
    expect(distinctConditionalObservations(layouts, profiles, [10, 9], undefined, WEST))
      .toEqual([10, 9]);
  });

  it('still merges a proven low-card x observation', () => {
    const layouts = [layout('42', ''), layout('', '42')];
    const profiles = [{ cards: [2, 0], outcomes: Int8Array.from([3, -1, 3, -1]), plan: unusedPlan }];
    const xClasses = new Map([[2, [2, 0]], [0, [2, 0]]]);
    expect(distinctConditionalObservations(layouts, profiles, [2, 0], undefined, WEST, xClasses))
      .toEqual([2]);
    expect(distinctConditionalObservations(layouts, profiles, [2, 0], undefined, WEST))
      .toEqual([2, 0]); // Matching conditional outcomes alone do not make an x class.
  });
});

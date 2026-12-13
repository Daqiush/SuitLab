import { beforeAll, describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH, WEST } from '../src/core/dd';
import { extractConditionalFactors, type ConditionalFactorResult } from '../src/core/plan-extract';
import { layoutWeights } from '../src/core/line';
import { opponentLayouts } from '../src/core/problem';
import { bestDefensiveObservations, conditionalDefenceChoices,
  observeWithConditionalFrontier } from '../src/core/rational-support';
import { RationalHistory } from '../src/core/rational-history';

const original = opponentLayouts(hand('AKT83'), hand('5'));
const weights = layoutWeights(hand('AKT83'), hand('5'), original);
const layouts = original.map((h, i) => ({ hands: [0, h[1], h[2], h[3]], weight: weights[i] }));
const start = { leader: SOUTH, trick: [3], tricksNS: 0, entries: Infinity,
  played: [3], tricks: [] };
const order = original.map((_, i) => i);
const positions = new Map(layouts.map((l, i) => [i, { ...start, hands: l.hands, target: 4 }]));
const signatures = (r: ConditionalFactorResult) => r.factors.map((f) =>
  [f.card, f.outcomes.map((row) => row.join(',')).sort()]);

describe('AKT83|5 full 128-layout differential', () => {
  let reference: ConditionalFactorResult;
  let optimized: ConditionalFactorResult;
  beforeAll(() => {
    reference = extractConditionalFactors({ layouts, start, target: 4,
      sharedLayoutState: false, relativeTricks: false, collapseForcedPasses: false,
      singleLayoutEndgame: false,
      budget: { maxMemoStates: 1_000_000, maxWitnessNodes: 2_000_000, maxMillis: 50_000 } });
    optimized = extractConditionalFactors({ layouts, start, target: 4,
      // Same production state/work caps. Wall time is allowed to vary under CI load.
      budget: { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 20_000 } });
  }, 60_000);

  it('preserves every trick in every defensive-card/layout result vector', () => {
    expect(order).toHaveLength(128);
    expect(signatures(optimized)).toEqual(signatures(reference));
  });

  it('preserves rational actions, cooperation/betrayal and every frozen observation support', () => {
    const expected = conditionalDefenceChoices(order, WEST, positions, order, reference, true);
    const actual = conditionalDefenceChoices(order, WEST, positions, order, optimized, true);
    expect(actual).toEqual(expected);
    for (const aim of ['cooperate', 'betray'] as const) {
      expect(bestDefensiveObservations(order, weights, actual, optimized, 4, aim))
        .toEqual(bestDefensiveObservations(order, weights, expected, reference, 4, aim));
    }
    for (const { card } of reference.factors) {
      const before = new RationalHistory(order);
      const want = observeWithConditionalFrontier(before, card, 'west-after-S5', WEST,
        positions, order, reference, true);
      const got = observeWithConditionalFrontier(before, card, 'west-after-S5', WEST,
        positions, order, optimized, true);
      expect(got.layouts).toEqual(want.layouts);
      expect(got.events).toEqual(want.events);
      expect(before.layouts).toHaveLength(128);
    }
  });

  it('fits the production state/work caps and cuts retained key text by over 90 percent', () => {
    expect(optimized.memoSize).toBeLessThan(200_000);
    expect(optimized.routeTables).toBeLessThan(300_000);
    expect(optimized.memoKeyUnits).toBeLessThan(reference.memoKeyUnits / 10);
    expect(reference.memoSize).toBeGreaterThan(400_000);
  });
});

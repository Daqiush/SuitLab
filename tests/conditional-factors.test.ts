import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, SOUTH, WEST, type Hands } from '../src/core/dd';
import { extractConditionalFactors, extractPlan, type ConditionalFactors } from '../src/core/plan-extract';
import { bestDefensiveObservations, conditionalDefenceChoices,
  distinctConditionalObservations } from '../src/core/rational-support';
import { opponentLayouts } from '../src/core/problem';
import type { Plan } from '../src/core/route-value';

const layouts = [
  { hands: [hand('432'), hand('76'), hand('AT9'), hand('QJ')], weight: 1 },
  { hands: [hand('432'), hand('Q7'), hand('AT9'), hand('J6')], weight: 2 },
  { hands: [hand('432'), hand('J7'), hand('AT9'), hand('Q6')], weight: 3 },
];
const start = { leader: SOUTH, trick: [11, 3, 6], tricksNS: 0,
  entries: Infinity, played: [11, 3, 6], tricks: [] };

/** Exhaustive expansion used only by this small oracle; no branch argmax. */
function expand(basis: ConditionalFactors): string[] {
  let rows: number[][] = [[]];
  for (const factor of basis.factors) {
    rows = rows.flatMap((row) => factor.outcomes.map((values) => [...row, ...values]));
  }
  return rows.map((row) => row.join(',')).sort();
}

describe('factored complete conditional frontiers', () => {
  it('matches exhaustive route products on deterministic finite tables, including ties and crossing ranges', () => {
    const unused: Plan = { lead: () => { throw new Error('unused'); }, follow: () => null };
    let seed = 1937;
    const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) % 5;
    const order = [0, 1, 2];
    const positions = new Map(order.map((id) => [id,
      { ...start, hands: [hand('2'), 0, hand('A'), hand('QJ6')], target: 3 }]));
    for (let sample = 0; sample < 40; sample++) {
      const factors: ConditionalFactors = { factors: [4, 9, 10].map((card) => ({ card,
        outcomes: Array.from({ length: 2 }, () => Int8Array.from(order.map(() => next()))) })) };
      const profiles = expand(factors).map((values) => ({ cards: [4, 9, 10],
        outcomes: Int8Array.from(values.split(',').map(Number)), plan: unused }));
      const wanted = conditionalDefenceChoices(order, EAST, positions, order, profiles, true);
      const actual = conditionalDefenceChoices(order, EAST, positions, order, factors, true);
      expect(actual).toEqual(wanted);
      for (const aim of ['cooperate', 'betray'] as const) {
        expect(bestDefensiveObservations(order, [2, 3, 5], actual, factors, 3, aim))
          .toEqual(bestDefensiveObservations(order, [2, 3, 5], wanted, profiles, 3, aim));
      }
    }
  });
  it('represents exactly the same full Q/J profiles, including locally non-best continuations', () => {
    const input = { layouts, start, target: 4 };
    const flat = extractPlan({ ...input, conditionalFrontier: true, coarseMemo: true });
    const factored = extractConditionalFactors(input);
    expect(expand(factored)).toEqual(flat.conditionalProfiles!.map((p) => p.outcomes.join(',')).sort());
    expect(factored.factors.map((f) => f.card)).toEqual(flat.conditionalProfiles![0].cards);
    expect(factored.factors.some((f) => f.outcomes.length > 1)).toBe(true);
  });

  it('also matches the expanded full 32-layout belief, including void observations', () => {
    const many = opponentLayouts(hand('AT98'), hand('K432')).map((h) =>
      ({ hands: [hand('432'), h[1], h[2], h[3]], weight: 1 }));
    const input = { layouts: many, target: 4,
      start: { ...start, trick: [11], played: [11] } };
    const flat = extractPlan({ ...input, conditionalFrontier: true, coarseMemo: true });
    const factored = extractConditionalFactors(input);
    expect(factored.factors.some((f) => f.card === null)).toBe(true);
    expect(expand(factored)).toEqual(flat.conditionalProfiles!.map((p) => p.outcomes.join(',')).sort());
  }, 30_000);

  it('preserves a real x merge under layout permutation, not just the named-card singleton cases', () => {
    const unused: Plan = { lead: () => { throw new Error('unused'); }, follow: () => null };
    const hands: Hands[] = [[0, hand('42'), hand('A'), 0],
      [0, hand('4'), hand('A'), hand('2')], [0, hand('2'), hand('A'), hand('4')]];
    const factors: ConditionalFactors = { factors: [
      { card: 2, outcomes: [Int8Array.of(3, 4, -1), Int8Array.of(4, 3, -1)] },
      { card: 0, outcomes: [Int8Array.of(3, -1, 4), Int8Array.of(4, -1, 3)] },
    ] };
    const flat = expand(factors).map((v) => ({ cards: [2, 0],
      outcomes: Int8Array.from(v.split(',').map(Number)), plan: unused }));
    const allowed = [[2, 0], [2], [0]];
    const x = new Map([[2, [2, 0]], [0, [2, 0]]]);
    expect(distinctConditionalObservations(hands, factors, [2, 0], allowed, WEST, x)).toEqual([2]);
    expect(distinctConditionalObservations(hands, flat, [2, 0], allowed, WEST, x)).toEqual([2]);
  });

  it('preserves rational support, cooperation, betrayal and observation classes', () => {
    const input = { layouts, start, target: 4 };
    const flat = extractPlan({ ...input, conditionalFrontier: true, coarseMemo: true }).conditionalProfiles!;
    const factors = extractConditionalFactors(input);
    const order = [10, 11, 12];
    const positions = new Map(layouts.map((l, i) => [order[i], { ...start, hands: l.hands, target: 4 }]));
    const allowed = conditionalDefenceChoices(order, EAST, positions, order, flat, true);
    const actual = conditionalDefenceChoices(order, EAST, positions, order, factors, true);
    expect(actual).toEqual(allowed);
    for (const aim of ['cooperate', 'betray'] as const) {
      expect(bestDefensiveObservations(order, [1, 2, 3], actual, factors, 4, aim))
        .toEqual(bestDefensiveObservations(order, [1, 2, 3], allowed, flat, 4, aim));
    }
    const candidates = factors.factors.map((f) => f.card);
    const x = new Map([[3, [3, 4]], [4, [3, 4]]]);
    expect(distinctConditionalObservations(layouts.map((l) => l.hands as [number,number,number,number]),
      factors, candidates, [...actual.values()], EAST, x))
      .toEqual(distinctConditionalObservations(layouts.map((l) => l.hands as [number,number,number,number]),
        flat, candidates, [...allowed.values()], EAST, x));
  });

  it('finishes the reported KQJ84|T2 64-layout decision without expanding 65,536 root rows', () => {
    const larger = opponentLayouts(hand('KQJ84'), hand('T2'))
      .map((h) => ({ hands: [hand('2'), h[1], h[2], h[3]], weight: 1 }));
    const result = extractConditionalFactors({ layouts: larger, target: 4,
      start: { leader: SOUTH, trick: [8], tricksNS: 0, entries: Infinity, played: [8], tricks: [] },
      budget: { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 20_000 } });
    expect(result.factors.length).toBeGreaterThan(1);
    expect(result.factors.reduce((product, f) => product * BigInt(f.outcomes.length), 1n))
      .toBeGreaterThanOrEqual(65_536n);
    expect(result.factors.reduce((sum, f) => sum + f.outcomes.length, 0)).toBeLessThan(1000);
  }, 30_000);
});

import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, SOUTH } from '../src/core/dd';
import { ExtractBudgetExceeded, extractPlan } from '../src/core/plan-extract';
import { opponentLayouts } from '../src/core/problem';

const layouts = [
  { hands: [hand('432'), hand('76'), hand('AT9'), hand('QJ')], weight: 1 },
  { hands: [hand('432'), hand('Q7'), hand('AT9'), hand('J6')], weight: 1 },
  { hands: [hand('432'), hand('J7'), hand('AT9'), hand('Q6')], weight: 1 },
];
const start = { leader: SOUTH, trick: [11, 3, 6], tricksNS: 0,
  entries: Infinity, played: [11, 3, 6], tricks: [] };

const signatures = (profiles: NonNullable<ReturnType<typeof extractPlan>['conditionalProfiles']>) =>
  profiles.map((profile) => `${profile.cards.join(',')}:${profile.outcomes.join(',')}`).sort();

describe('coarse memo for a conditional defensive frontier', () => {
  it('keeps the complete (defensive card, layout) values while sharing equivalent states', () => {
    const fine = extractPlan({ layouts, start, target: 4, conditionalFrontier: true });
    const coarse = extractPlan({ layouts, start, target: 4,
      conditionalFrontier: true, coarseMemo: true });
    expect(signatures(coarse.conditionalProfiles!)).toEqual(signatures(fine.conditionalProfiles!));
    expect(coarse.memoSize).toBeLessThan(fine.memoSize);
    expect(coarse.reached).toEqual(fine.reached);
    expect(coarse.routeSize).toBe(0); // value-only cache must not allocate an unused route.
  });

  it('does not expose a coarse witness as a playable route', () => {
    const coarse = extractPlan({ layouts, start, target: 4,
      conditionalFrontier: true, coarseMemo: true });
    const view = { leader: SOUTH, trick: [], tricksNS: 0,
      entries: Infinity, north: hand('AT9'), south: hand('432'), played: [], tricks: [] };
    expect(() => coarse.plan.follow(view, EAST))
      .toThrow('coarse search route is not playable');
    expect(() => coarse.conditionalProfiles![0].plan.follow(view, EAST))
      .toThrow('coarse search route is not playable');
  });

  it('matches a larger belief after the first declarer card', () => {
    const larger = opponentLayouts(hand('AT98'), hand('K432')).slice(0, 8)
      .map((hands) => ({ hands: [hand('432'), hands[1], hands[2], hands[3]], weight: 1 }));
    const afterKing = { leader: SOUTH, trick: [11], tricksNS: 0,
      entries: Infinity, played: [11], tricks: [] };
    const fine = extractPlan({ layouts: larger, start: afterKing, target: 4,
      conditionalFrontier: true });
    const coarse = extractPlan({ layouts: larger, start: afterKing, target: 4,
      conditionalFrontier: true, coarseMemo: true });
    expect(signatures(coarse.conditionalProfiles!)).toEqual(signatures(fine.conditionalProfiles!));
    expect(coarse.memoSize).toBeLessThan(fine.memoSize);
  });

  it('finishes the full 32-layout belief within a bounded value search', () => {
    const larger = opponentLayouts(hand('AT98'), hand('K432')).slice(0, 32)
      .map((hands) => ({ hands: [hand('432'), hands[1], hands[2], hands[3]], weight: 1 }));
    const afterKing = { leader: SOUTH, trick: [11], tricksNS: 0,
      entries: Infinity, played: [11], tricks: [] };
    const result = extractPlan({ layouts: larger, start: afterKing, target: 4,
      conditionalFrontier: true, coarseMemo: true,
      // This checks the state/work bounds. Parallel full-suite load varies the
      // wall time; the separate 64-layout test checks the time limit itself.
      budget: { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 10_000 } });
    expect(result.conditionalProfiles?.length).toBeGreaterThan(0);
    expect(result.memoSize).toBeLessThan(200_000);
  });

  it('reports which budget stopped a conditional value search', () => {
    try {
      extractPlan({ layouts, start, target: 4, conditionalFrontier: true,
        coarseMemo: true,
        budget: { maxMemoStates: 1, maxWitnessNodes: 1_000_000, maxMillis: 10_000 } });
      throw new Error('expected a budget failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ExtractBudgetExceeded);
      expect((error as ExtractBudgetExceeded).reason).toBe('memo');
    }
  });

  it('enforces the time budget even during a large dominance comparison', () => {
    const larger = opponentLayouts(hand('KQJ84'), hand('T2'))
      .map((hands) => ({ hands: [hand('2'), hands[1], hands[2], hands[3]], weight: 1 }));
    const started = Date.now();
    try {
      const result = extractPlan({ layouts: larger,
        start: { leader: SOUTH, trick: [8], tricksNS: 0,
          entries: Infinity, played: [8], tricks: [] },
        target: 4, conditionalFrontier: true, coarseMemo: true,
        budget: { maxMemoStates: 1_000_000, maxWitnessNodes: 2_000_000, maxMillis: 5_000 } });
      expect(result.conditionalProfiles?.length).toBeGreaterThan(0);
    } catch (error) {
      expect(error).toBeInstanceOf(ExtractBudgetExceeded);
      const budget = error as ExtractBudgetExceeded;
      expect(['memo', 'work', 'time']).toContain(budget.reason);
    }
    expect(Date.now() - started).toBeLessThan(12_000);
  });
});

import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { extractPlan, type ExtractInput } from '../src/core/plan-extract';
import { routeValue } from '../src/core/route-value';

const input: ExtractInput = {
  layouts: [
    { hands: [hand('K432'), hand('J765'), hand('AT98'), hand('Q')], weight: 2.83 },
    { hands: [hand('K432'), hand('Q765'), hand('AT98'), hand('J')], weight: 2.83 },
    { hands: [hand('K432'), hand('765'), hand('AT98'), hand('QJ')], weight: 3.39 },
  ],
  start: { leader: SOUTH, trick: [], tricksNS: 0, entries: Infinity, played: [], tricks: [] },
  target: 4,
  trickFrontier: true,
};

describe('complete final-trick rows for SuitPlay x comparison', () => {
  it('keeps both tradeoff routes with final tricks rather than binary target outcomes', () => {
    const result = extractPlan({ ...input, coarseMemo: true });
    const rows = result.outcomeFrontier!.map((row) => row.join(',')).sort();
    expect(rows).toContain('4,4,3');
    expect(rows).toContain('3,3,4');
    expect(result.reached).toEqual([true, true, false]);
    expect(result.routeSize).toBe(0);
  });

  it('gives the same full rows with fine and coarse memo and replays the chosen fine route', () => {
    const fine = extractPlan(input);
    const coarse = extractPlan({ ...input, coarseMemo: true });
    expect(coarse.outcomeFrontier!.map((v) => v.join(',')).sort())
      .toEqual(fine.outcomeFrontier!.map((v) => v.join(',')).sort());
    expect(input.layouts.map(({ hands }) => routeValue(hands, fine.plan,
      { target: 4, northEntries: Infinity }).tricks)).toEqual([4, 4, 3]);
  }, 60_000);
});

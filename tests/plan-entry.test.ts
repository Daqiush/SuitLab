import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { extractPlan, type ExtractInput } from '../src/core/plan-extract';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { routeValue } from '../src/core/route-value';

const input: ExtractInput = {
  layouts: [
    { hands: [hand('K432'), hand('J765'), hand('AT98'), hand('Q')], weight: 2.83 },
    { hands: [hand('K432'), hand('Q765'), hand('AT98'), hand('J')], weight: 2.83 },
    { hands: [hand('K432'), hand('765'), hand('AT98'), hand('QJ')], weight: 3.39 },
  ],
  start: {
    leader: SOUTH,
    trick: [],
    tricksNS: 0,
    entries: Number.POSITIVE_INFINITY,
    played: [],
    tricks: [],
  },
  target: 4,
};

describe('playable plan entry', () => {
  it('returns a complete route that replays each layout', () => {
    const result = extractOptimalPlan(input);
    expect(result.complete).toBe(true);
    expect(result.score).toBeCloseTo(5.66, 5);
    expect(result.reached).toEqual([true, true, false]);
    input.layouts.forEach((layout, i) => {
      const replay = routeValue(layout.hands, result.plan, {
        target: input.target,
        leader: input.start.leader,
        northEntries: input.start.entries,
      });
      expect(replay.reached).toBe(result.reached[i]);
    });
  });

  it('does not expose the coarse search witness as a playable route', () => {
    const raw = extractPlan({ ...input, coarseMemo: true });
    expect(() =>
      routeValue(input.layouts[0].hands, raw.plan, {
        target: input.target,
        leader: input.start.leader,
        northEntries: input.start.entries,
      }),
    ).toThrow(/coarse.*route|recover/i);
  });
});

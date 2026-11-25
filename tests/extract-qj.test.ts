import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { extractPlan } from '../src/core/plan-extract';
import { routeValue } from '../src/core/route-value';

/**
 * Extractor acceptance (HANDOFF §13.31, §13.34).
 *
 * Deal: North AT98 / South K432, target 4. The three layouts put the queen, the
 * jack, or both in the East hand — so East's singleton honour leaves it void on
 * the next round, which is exactly the defender `null` branch the search must
 * enumerate. Without that branch the extractor reports 0.00 and its plan is
 * missing the replay key for that layout.
 */
const LAYOUTS: [west: string, east: string, weight: number][] = [
  ['J765', 'Q', 2.83],
  ['Q765', 'J', 2.83],
  ['765', 'QJ', 3.39],
];

function extract() {
  return extractPlan({
    layouts: LAYOUTS.map(([west, east, weight]) => ({
      hands: [hand('K432'), hand(west), hand('AT98'), hand(east)],
      weight,
    })),
    start: {
      leader: SOUTH,
      trick: [],
      tricksNS: 0,
      entries: Number.POSITIVE_INFINITY,
      played: [],
      tricks: [],
    },
    target: 4,
  });
}

describe('extractor: AT98 | K432, target 4', () => {
  it('finds the 5.66 route', () => {
    const result = extract();
    expect(result.score).toBeCloseTo(5.66, 5);
    expect(result.reached).toEqual([true, true, false]);
  });

  it("replays the extractor's own plan identically per layout", () => {
    const result = extract();
    LAYOUTS.forEach(([west, east], i) => {
      const replay = routeValue(
        [hand('K432'), hand(west), hand('AT98'), hand(east)],
        result.plan,
        { target: 4, northEntries: Number.POSITIVE_INFINITY },
      );
      expect(replay.reached, `layout ${west}|${east}`).toBe(result.reached[i]);
    });
  });

  it('keeps the singleton-honour layout alive (defender void branch)', () => {
    // East holds the bare queen: after it shows the queen it must be allowed to
    // follow with null, otherwise this layout disappears from the search.
    const result = extract();
    expect(result.reached[0]).toBe(true);
    expect(result.reached[1]).toBe(true);
  });
});

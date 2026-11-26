import { describe, expect, it } from 'vitest';
import { hand, handText } from '../src/core/cards';
import { SOUTH, WEST, EAST } from '../src/core/dd';
import { opponentLayouts } from '../src/core/problem';
import { extractPlan } from '../src/core/plan-extract';
import { recoverDeclarerRoute } from '../src/core/plan-recover';
import { routeValue } from '../src/core/route-value';

/**
 * WIP slice 1 (HANDOFF §13.37): the coarse decision-state memo must agree with
 * the fine public-history memo on *values*. Route recovery (phase 2) is not
 * written yet, so the coarse route's replay is a known failure and is pinned
 * with `it.fails` — the default path stays on the verified implementation.
 */
const LAYOUTS: [west: string, east: string, weight: number][] = [
  ['J765', 'Q', 2.83],
  ['Q765', 'J', 2.83],
  ['765', 'QJ', 3.39],
];

const extract = (coarseMemo: boolean) =>
  extractPlan({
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
    coarseMemo,
  });

describe('coarse vs fine memo (AT98 | K432, target 4)', () => {
  it('agrees on the score and the complete reached vector', () => {
    const fine = extract(false);
    const coarse = extract(true);
    expect(coarse.score).toBeCloseTo(fine.score, 9);
    expect(coarse.reached).toEqual(fine.reached);
    expect(coarse.score).toBeCloseTo(5.66, 5);
  });

  it('coarse memo is far smaller (cost evidence)', () => {
    const fine = extract(false);
    const coarse = extract(true);
    expect(coarse.memoSize).toBeLessThan(fine.memoSize / 10);
  });

  it('the recovery entry returns complete/score/reached and its plan replays strictly', () => {
    const { complete, score, reached, plan } = recoverDeclarerRoute({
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

    expect(complete).toBe(true);
    expect(score).toBeCloseTo(5.66, 5);
    expect(reached).toEqual([true, true, false]);

    LAYOUTS.forEach(([west, east], i) => {
      const replay = routeValue(
        [hand('K432'), hand(west), hand('AT98'), hand(east)],
        plan,
        { target: 4, northEntries: Number.POSITIVE_INFINITY },
      );
      expect(replay.reached, `layout ${west}|${east}`).toBe(reached[i]);
    });
  });
});

  it('exposes complete value frontiers with belief-split -1 markers', () => {
    const res = extractPlan({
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
      coarseMemo: true,
      returnFrontiers: true,
    });
    const frontiers: Int8Array[][] = [
      ...(res.frontiers ?? new Map<string, Int8Array[]>()).values(),
    ];
    expect(frontiers.length).toBeGreaterThan(0);
    // A layout absent from a branch must stay marked -1, not re-enter the solve.
    expect(frontiers.some((vs) => vs.some((v) => v.includes(-1)))).toBe(true);
    // Some state keeps several distinct vectors: taking only a child's own best
    // would discard sub-vectors the parent may need to compose the target.
    expect(frontiers.some((vs) => new Set(vs.map((v) => v.join(','))).size > 1)).toBe(true);
  });


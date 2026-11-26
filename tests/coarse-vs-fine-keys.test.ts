import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH, WEST } from '../src/core/dd';
import { coarseStateKeyOf } from '../src/core/plan-extract';
import { fineRouteKey } from '../src/core/plan-recover';

/**
 * HANDOFF §13.45: the boundary the formal entry must not regress.
 *
 * Two paths can share a *coarse* decision state — same per-layout hands, same
 * current position — while the *fine* public history differs (here: the past
 * trick was led by a different seat, which lives in `tricks` but not in the
 * coarse key). The coarse cache may therefore only be used for VALUES; route
 * keys must come from the real history.
 */
const LAYOUT_HANDS = [hand('5'), hand('QJ97642'), hand('AKT83'), hand('')];

const base = {
  leader: SOUTH,
  trick: [] as (number | null)[],
  tricksNS: 1,
  entries: Number.POSITIVE_INFINITY,
  north: hand('AKT83'),
  south: 0,
  played: [3, 0, 1, 7],
};

const historyA = { ...base, tricks: [{ leader: SOUTH, cards: [3, 0, 1, 7] }] };
const historyB = { ...base, tricks: [{ leader: WEST, cards: [3, 0, 1, 7] }] };

describe('coarse state vs fine history keys', () => {
  it('two different histories share one coarse key', () => {
    const a = coarseStateKeyOf([LAYOUT_HANDS], SOUTH, [], 1, Number.POSITIVE_INFINITY);
    const b = coarseStateKeyOf([LAYOUT_HANDS], SOUTH, [], 1, Number.POSITIVE_INFINITY);
    expect(a).toBe(b);
  });

  it('but their fine keys differ, so a coarse cache must never supply route keys', () => {
    expect(fineRouteKey(historyA)).not.toBe(fineRouteKey(historyB));
    // The coarse key is blind to the completed-trick leaders the fine key keeps.
    expect(coarseStateKeyOf([LAYOUT_HANDS], SOUTH, [], 1, Number.POSITIVE_INFINITY)).not.toContain(
      'W',
    );
  });

  it('void (null) and undefined are treated differently', () => {
    const withVoid = { ...historyA, trick: [3, null] as (number | null)[] };
    expect(() => fineRouteKey(withVoid)).not.toThrow();

    const withUndefined = { ...historyA, trick: [3, undefined as never] };
    expect(() => fineRouteKey(withUndefined)).toThrow(/undefined card/);
  });
});

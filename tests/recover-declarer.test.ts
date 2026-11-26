import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { recoverDeclarerRoute } from '../src/core/plan-recover';
import type { ExtractInput } from '../src/core/plan-extract';

/**
 * WIP slice 2 (HANDOFF §13.39): trace the declarer's actions from the chosen
 * outcome vector on a position with NO defensive branching (each defender holds
 * a single card). `route` should gain the declarer's decisions, keyed by the
 * real public history; `complete` stays false because defender branches are not
 * recorded yet (slice 3).
 */
const SMALL: ExtractInput = {
  layouts: [{ hands: [hand('QJ'), hand('2'), hand('AK'), hand('3')], weight: 1 }],
  start: {
    leader: SOUTH,
    trick: [],
    tricksNS: 0,
    entries: Number.POSITIVE_INFINITY,
    played: [],
    tricks: [],
  },
  target: 2,
};

describe('declarer-only route recovery (WIP slice 2)', () => {
  it('records the declarer decision(s) for the chosen vector', () => {
    const result = recoverDeclarerRoute(SMALL);
    expect(result.route.size).toBeGreaterThan(0);
  });

  it('is marked incomplete until defender branches are recorded', () => {
    const result = recoverDeclarerRoute(SMALL);
    expect(result.complete).toBe(false);
  });
});

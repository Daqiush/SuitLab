import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { extractConditionalFactors } from '../src/core/plan-extract';
import { opponentLayouts } from '../src/core/problem';

const input = () => ({
  layouts: opponentLayouts(hand('AT98'), hand('K432')).map((h) =>
    ({ hands: [hand('432'), h[1], h[2], h[3]], weight: 1 })),
  target: 4,
  start: { leader: SOUTH, trick: [11], tricksNS: 0, entries: Infinity,
    played: [11], tricks: [] },
});
const signatures = (r: ReturnType<typeof extractConditionalFactors>) =>
  r.factors.map((f) => [f.card, f.outcomes.map((v) => v.join(',')).sort()]);

describe('shared physical state in numeric conditional search', () => {
  it('keeps every conditional vector and state while cutting retained key text by more than half', () => {
    const shared = extractConditionalFactors({ ...input(), sharedLayoutState: true,
      relativeTricks: false, collapseForcedPasses: false });
    const reference = extractConditionalFactors({ ...input(), sharedLayoutState: false,
      relativeTricks: false, collapseForcedPasses: false });
    expect(signatures(shared)).toEqual(signatures(reference));
    expect(shared.memoSize).toBe(reference.memoSize);
    expect(shared.routeTables).toBe(reference.routeTables);
    expect(shared.memoKeyUnits).toBeLessThan(reference.memoKeyUnits / 2);
  });

  it('reuses future frontiers across past trick scores without changing any conditional result', () => {
    const future = extractConditionalFactors({ ...input(), relativeTricks: true });
    const reference = extractConditionalFactors({ ...input(), relativeTricks: false });
    expect(signatures(future)).toEqual(signatures(reference));
    expect(future.memoSize).toBeLessThan(reference.memoSize);
  });

  it('adds a nonzero starting trick score only to active layout outcomes', () => {
    const base = input();
    const before = extractConditionalFactors({ ...base, relativeTricks: true });
    const after = extractConditionalFactors({ ...base,
      start: { ...base.start, tricksNS: 2 }, relativeTricks: true });
    const expected = { ...before, factors: before.factors.map((f) => ({ ...f,
      outcomes: f.outcomes.map((row) => row.map((v) => v < 0 ? -1 : v + 2)) })) };
    expect(signatures(after)).toEqual(signatures(expected));
    expect(after.memoSize).toBe(before.memoSize);
  });

  it('skips deterministic void nodes without changing any full conditional vector', () => {
    const collapsed = extractConditionalFactors({ ...input(), collapseForcedPasses: true });
    const reference = extractConditionalFactors({ ...input(), collapseForcedPasses: false });
    expect(signatures(collapsed)).toEqual(signatures(reference));
    expect(collapsed.memoSize).toBeLessThan(reference.memoSize);
    expect(collapsed.routeTables).toBeLessThan(reference.routeTables);
  });

  it.each([0, 1, 2, Infinity])('matches the original search in fully known short-hand endings with %s entries', (entries) => {
    const all = opponentLayouts(hand('AKT83'), hand('5'));
    const layouts = [all[0], all[19], all[127]].map((h) =>
      ({ hands: [0, h[1], h[2], h[3]], weight: 1 }));
    const base = { layouts, target: 4,
      start: { leader: SOUTH, trick: [3], tricksNS: 0, entries, played: [3], tricks: [] } };
    const actual = extractConditionalFactors({ ...base, singleLayoutEndgame: true });
    const reference = extractConditionalFactors({ ...base, singleLayoutEndgame: false });
    expect(signatures(actual)).toEqual(signatures(reference));
    // Scalar memo states are now counted too; the optimization need not use
    // fewer cache entries on a tiny belief. Its full-128 cost is checked separately.
    expect(actual.memoSize).toBeLessThan(200_000);
  });
});

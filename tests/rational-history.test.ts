import { describe, expect, it } from 'vitest';
import { RationalHistory } from '../src/core/rational-history';

describe('frozen rational history support', () => {
  it('keeps only layouts where the observed defensive card was rational at that time', () => {
    const history = new RationalHistory([0, 1, 2]);
    const allowed = new Map<number, (number | null)[]>([
      [0, [2, 4]],
      [1, [4]],
      [2, [2]],
    ]);
    const after = history.observe(2, allowed, 'before-west');
    expect(after.layouts).toEqual([0, 2]);
    expect(history.layouts).toEqual([0, 1, 2]);
    expect(after.events[0].publicKey).toBe('before-west');
    expect(after.events[0].supportBefore).toEqual([0, 1, 2]);
    allowed.get(0)!.splice(0);
    expect(after.events[0].allowed.get(0)).toEqual([2, 4]);
    expect(after.observe(null, new Map([[0, [null]], [2, [2]]]), 'before-east').layouts).toEqual([0]);
  });

  it('distinguishes an empty rational support from a nonempty support with no desired outcome', () => {
    const history = new RationalHistory([0, 1]);
    expect(history.observe(3, new Map([[0, [2]], [1, [null]]]), 'west').status([0])).toBe('no-rational-layout');
    expect(history.observe(2, new Map([[0, [2]], [1, [null]]]), 'west').status([1])).toBe('no-desired-layout');
  });

  it('rejects an incomplete pre-decision rationality calculation', () => {
    const history = new RationalHistory([0, 1]);
    expect(() => history.observe(2, new Map([[0, [2]]]), 'west')).toThrow(
      'missing rational defence options for layout 1',
    );
    expect(history.layouts).toEqual([0, 1]);
  });
});

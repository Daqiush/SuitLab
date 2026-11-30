import { describe, expect, it } from 'vitest';
import { mutualRationalSupport } from '../src/core/rational-fixed-point';

describe('mutual rationality with weak dominance', () => {
  it('reports a cycle instead of declaring a same-sized set stable', () => {
    // Rows are declarer plans (higher is better); columns are defender cards
    // (lower is better). Both sides use no-worse everywhere, better somewhere.
    const result = mutualRationalSupport([[1, 2], [1, 0]]);
    expect(result.status).toBe('cycle');
    expect(result.cycle.length).toBeGreaterThan(1);
    // Directly inspect the three possible nonempty sets on each side: none
    // satisfies both mutual equations for this table.
    const sets = [[0], [1], [0, 1]];
    for (const plans of sets) for (const cards of sets) {
      const declarer = cards.includes(1) ? [0] : [0, 1];
      const defender = plans.length === 2 ? [0, 1] : plans[0] === 0 ? [0] : [1];
      expect(plans.join() === declarer.join() && cards.join() === defender.join()).toBe(false);
    }
  });

  it('returns the members of a stable mutual support', () => {
    const result = mutualRationalSupport([[1, 1], [0, 0]]);
    expect(result).toMatchObject({ status: 'stable', plans: [0], cards: [0, 1] });
  });
});

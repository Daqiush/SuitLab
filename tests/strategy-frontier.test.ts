import { describe, expect, it } from 'vitest';
import { INACTIVE_OUTCOME, type StrategyEval } from '../src/core/frontier';
import { bestTargetPolicy, combineConditionalPolicies } from '../src/core/strategy-frontier';

function evaluation(outcomes: readonly number[], action: string): StrategyEval {
  return { outcomes: Int8Array.from(outcomes), constraint: action };
}

describe('complete conditional strategies', () => {
  it('chooses finesse after either honour against adversarial QJ play', () => {
    const frontier = combineConditionalPolicies([
      {
        observation: 'Q',
        alternatives: [
          evaluation([1, INACTIVE_OUTCOME, 0], 'finesse'),
          evaluation([0, INACTIVE_OUTCOME, 1], 'drop'),
        ],
      },
      {
        observation: 'J',
        alternatives: [
          evaluation([INACTIVE_OUTCOME, 1, 0], 'finesse'),
          evaluation([INACTIVE_OUTCOME, 0, 1], 'drop'),
        ],
      },
    ]);

    expect(frontier.map((item) => item.constraint).sort()).toEqual([
      'Q:drop|J:drop',
      'Q:finesse|J:finesse',
    ]);

    const best = bestTargetPolicy(frontier, [283, 283, 339], 1);
    expect(best.score).toBe(566);
    expect(best.evaluation.constraint).toBe('Q:finesse|J:finesse');
    expect(Array.from(best.evaluation.outcomes)).toEqual([1, 1, 0]);
  });

  it('rejects an empty observation alternative set', () => {
    expect(() =>
      combineConditionalPolicies([
        { observation: 'Q', alternatives: [] },
      ]),
    ).toThrow('Observation Q has no alternatives.');
  });
});

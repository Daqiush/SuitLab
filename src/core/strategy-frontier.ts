import {
  adversarialMerge,
  pruneFrontier,
  scoreTarget,
  type StrategyEval,
} from './frontier';

export interface ObservationAlternatives {
  readonly observation: string;
  readonly alternatives: readonly StrategyEval[];
}

export interface ScoredPolicy {
  readonly evaluation: StrategyEval;
  readonly score: number;
}

function observedConstraint(observation: string, evaluation: StrategyEval): string {
  return `${observation}:${evaluation.constraint}`;
}

export function combineConditionalPolicies(
  branches: readonly ObservationAlternatives[],
): StrategyEval[] {
  let policies: StrategyEval[] = [];

  for (const branch of branches) {
    if (branch.alternatives.length === 0) {
      throw new Error(`Observation ${branch.observation} has no alternatives.`);
    }

    if (policies.length === 0) {
      policies = branch.alternatives.map((evaluation) => ({
        outcomes: evaluation.outcomes,
        constraint: observedConstraint(branch.observation, evaluation),
      }));
      continue;
    }

    const combined: StrategyEval[] = [];
    for (const policy of policies) {
      for (const alternative of branch.alternatives) {
        const constraint = `${policy.constraint}|${observedConstraint(
          branch.observation,
          alternative,
        )}`;
        combined.push(adversarialMerge(policy, alternative, constraint));
      }
    }
    policies = pruneFrontier(combined);
  }

  return pruneFrontier(policies);
}

export function bestTargetPolicy(
  frontier: readonly StrategyEval[],
  weights: readonly number[],
  target: number,
): ScoredPolicy {
  if (frontier.length === 0) throw new Error('Cannot score an empty strategy frontier.');

  let evaluation = frontier[0];
  let score = scoreTarget(evaluation, weights, target);
  for (let index = 1; index < frontier.length; index++) {
    const candidate = frontier[index];
    const candidateScore = scoreTarget(candidate, weights, target);
    if (candidateScore > score) {
      evaluation = candidate;
      score = candidateScore;
    }
  }
  return { evaluation, score };
}

export const INACTIVE_OUTCOME = -1;

export interface StrategyEval {
  readonly outcomes: Int8Array;
  readonly constraint: string;
}

export function evaluationKey(evaluation: StrategyEval): string {
  return `${evaluation.constraint}|${Array.from(evaluation.outcomes).join(',')}`;
}

function hasSameDomain(left: Int8Array, right: Int8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if ((left[index] === INACTIVE_OUTCOME) !== (right[index] === INACTIVE_OUTCOME)) return false;
  }
  return true;
}

export function dominates(left: StrategyEval, right: StrategyEval): boolean {
  if (!hasSameDomain(left.outcomes, right.outcomes)) return false;

  let strictlyBetter = false;
  for (let index = 0; index < left.outcomes.length; index++) {
    const leftOutcome = left.outcomes[index];
    if (leftOutcome === INACTIVE_OUTCOME) continue;
    const rightOutcome = right.outcomes[index];
    if (leftOutcome < rightOutcome) return false;
    if (leftOutcome > rightOutcome) strictlyBetter = true;
  }
  return strictlyBetter;
}

export function unionFrontiers(...frontiers: readonly StrategyEval[][]): StrategyEval[] {
  return pruneFrontier(frontiers.flat());
}

export function adversarialMerge(
  left: StrategyEval,
  right: StrategyEval,
  constraint: string,
): StrategyEval {
  if (left.outcomes.length !== right.outcomes.length) {
    throw new Error('Cannot merge outcome vectors with different lengths.');
  }

  const outcomes = new Int8Array(left.outcomes.length);
  for (let index = 0; index < outcomes.length; index++) {
    const leftOutcome = left.outcomes[index];
    const rightOutcome = right.outcomes[index];
    if (leftOutcome === INACTIVE_OUTCOME) outcomes[index] = rightOutcome;
    else if (rightOutcome === INACTIVE_OUTCOME) outcomes[index] = leftOutcome;
    else outcomes[index] = Math.min(leftOutcome, rightOutcome);
  }
  return { outcomes, constraint };
}

export function scoreTarget(
  evaluation: StrategyEval,
  weights: readonly number[],
  target: number,
): number {
  if (evaluation.outcomes.length !== weights.length) {
    throw new Error('Outcome and weight vectors must have the same length.');
  }

  let score = 0;
  for (let index = 0; index < weights.length; index++) {
    if (evaluation.outcomes[index] >= target) score += weights[index];
  }
  return score;
}

export function pruneFrontier(evaluations: readonly StrategyEval[]): StrategyEval[] {
  const unique: StrategyEval[] = [];
  const keys = new Set<string>();
  for (const evaluation of evaluations) {
    const key = evaluationKey(evaluation);
    if (keys.has(key)) continue;
    keys.add(key);
    unique.push(evaluation);
  }

  return unique.filter(
    (candidate, candidateIndex) =>
      !unique.some(
        (other, otherIndex) => otherIndex !== candidateIndex && dominates(other, candidate),
      ),
  );
}

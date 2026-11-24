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
  if (left.constraint !== right.constraint) return false;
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

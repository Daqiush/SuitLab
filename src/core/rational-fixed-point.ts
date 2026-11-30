export interface MutualState {
  plans: number[];
  cards: number[];
}

export type MutualResult =
  | (MutualState & { status: 'stable'; cycle: [] })
  | (MutualState & { status: 'cycle'; cycle: MutualState[] });

/**
 * Finite payoff-kernel diagnostic for the mutual weak-dominance equations.
 * Rows are declarer plans (maximize); columns are defender cards (minimize).
 * Each side compares ALL original strategies against the other side's current
 * support. A cycle means the requested greatest fixed-point rule is undefined
 * for this payoff table; callers must not use a cycle member as an `H` oracle.
 */
export function mutualRationalSupport(payoff: readonly (readonly number[])[]): MutualResult {
  const width = payoff[0]?.length ?? 0;
  if (payoff.length === 0 || width === 0 || payoff.some((row) => row.length !== width)) {
    throw new Error('mutual rationality requires a nonempty rectangular payoff table');
  }
  const allPlans = payoff.map((_, i) => i);
  const allCards = Array.from({ length: width }, (_, i) => i);

  const undominated = (
    candidates: readonly number[],
    observations: readonly number[],
    value: (candidate: number, observation: number) => number,
    maximize: boolean,
  ): number[] => candidates.filter((candidate) => !candidates.some((other) =>
    other !== candidate &&
    observations.every((observation) => maximize
      ? value(other, observation) >= value(candidate, observation)
      : value(other, observation) <= value(candidate, observation)) &&
    observations.some((observation) => maximize
      ? value(other, observation) > value(candidate, observation)
      : value(other, observation) < value(candidate, observation)),
  ));

  let current: MutualState = { plans: allPlans, cards: allCards };
  const visited = new Map<string, number>();
  const states: MutualState[] = [];
  for (;;) {
    const key = `${current.plans.join(',')}|${current.cards.join(',')}`;
    const prior = visited.get(key);
    if (prior !== undefined) return { ...current, status: 'cycle', cycle: states.slice(prior) };
    visited.set(key, states.length);
    states.push(current);
    const next: MutualState = {
      plans: undominated(allPlans, current.cards, (plan, card) => payoff[plan][card], true),
      cards: undominated(allCards, current.plans, (card, plan) => payoff[plan][card], false),
    };
    if (next.plans.join(',') === current.plans.join(',') && next.cards.join(',') === current.cards.join(',')) {
      return { ...current, status: 'stable', cycle: [] };
    }
    current = next;
  }
}

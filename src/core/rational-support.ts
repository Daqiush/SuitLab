import { cardsOf } from './cards';
import { NORTH, SOUTH, WEST, EAST, type Hands, type Seat } from './dd';
import { distinctEqualValueObservations, sameHandEqualRank, swapDefenderOwnership } from './equivalence';
import { nonDominated, rationalDefenceCards, type RationalPosition } from './rational';
import { RationalHistory, type DefensiveAction } from './rational-history';
import type { ConditionalFactors, ExtractResult } from './plan-extract';
import type { Plan } from './route-value';

export interface RouteFrontierForRationality {
  readonly plans: readonly Plan[];
  /** Must cover every declarer route admitted by the chosen rationality rule. */
  readonly complete: boolean;
}

type ConditionalBasis = NonNullable<ExtractResult['conditionalProfiles']> | ConditionalFactors;

/** Preserve each card's full vector choices. Flat profiles keep their common
 * route ordering; factors explicitly allow independent choices by observation. */
function cardRows(basis: ConditionalBasis, n: number): Map<DefensiveAction, readonly Int8Array[]> {
  if (!Array.isArray(basis)) {
    const result = new Map<DefensiveAction, readonly Int8Array[]>();
    for (const factor of basis.factors) {
      if (result.has(factor.card) || factor.outcomes.length === 0 ||
          factor.outcomes.some((row) => row.length !== n)) {
        throw new Error('inconsistent conditional frontier shape');
      }
      result.set(factor.card, factor.outcomes);
    }
    return result;
  }
  const cards = basis[0]?.cards ?? [];
  for (const profile of basis) {
    if (profile.cards.length !== cards.length ||
        profile.cards.some((card, i) => card !== cards[i]) ||
        profile.outcomes.length !== cards.length * n) {
      throw new Error('inconsistent conditional frontier shape');
    }
  }
  return new Map(cards.map((card, i) => [card,
    basis.map((profile) => profile.outcomes.subarray(i * n, (i + 1) * n))]));
}

/**
 * Quotient observations by either proven same-hand consecutive ranks or by
 * the low-card x class together with the complete conditional result table.
 * The x branch additionally requires ownership permutation, rational support,
 * and every conditional route outcome to agree. A matching rate is insufficient.
 */
export function distinctConditionalObservations(
  layouts: readonly Hands[],
  profiles: ConditionalBasis,
  candidates: readonly DefensiveAction[],
  allowed?: readonly (readonly DefensiveAction[])[],
  seat?: Seat,
  xClasses?: ReadonlyMap<number, readonly number[]>,
): DefensiveAction[] {
  const rows = cardRows(profiles, layouts.length);
  if (rows.size === 0) {
    return seat === undefined ? [...candidates]
      : distinctEqualValueObservations(layouts, seat, candidates, allowed);
  }
  const n = layouts.length;
  if (allowed && allowed.length !== n) throw new Error('conditional support shape differs from layouts');
  const byLayout = new Map(layouts.map((hands, index) => [hands.join(','), index]));
  const equivalent = (a: DefensiveAction, b: DefensiveAction): boolean => {
    if (a === b) return true;
    if (a === null || b === null) return false;
    if (seat !== undefined && sameHandEqualRank(layouts, seat, a, b, allowed)) return true;
    if (byLayout.size !== n) return false;
    // SuitPlay never prints T or higher as x. Named cards may collapse only
    // through the independent same-hand consecutive-rank proof above.
    if (a >= 8 || b >= 8) return false;
    if (!xClasses?.get(a)?.includes(b)) return false;
    if (!rows.has(a) || !rows.has(b)) throw new Error('conditional frontier omits candidate card');
    const swapped = swapDefenderOwnership(layouts, a, b);
    const permutation = swapped.map((hands) => byLayout.get(hands.join(',')) ?? -1);
    if (permutation.some((index) => index < 0)) return false;
    if (allowed?.some((choices, index) =>
      choices.includes(a) !== allowed[permutation[index]].includes(b))) return false;
    const signatures = (card: DefensiveAction, permute: (index: number) => number): string[] =>
      rows.get(card)!.map((values) => Array.from({ length: n }, (_, index) =>
        values[permute(index)]).join(',')).sort();
    const left = signatures(a, (index) => index);
    const right = signatures(b, (index) => permutation[index]);
    return left.length === right.length && left.every((value, index) => value === right[index]);
  };
  const representatives: DefensiveAction[] = [];
  for (const card of candidates) {
    if (!representatives.some((other) => equivalent(card, other))) representatives.push(card);
  }
  return representatives;
}

/**
 * Freeze one observed defensive card against the route basis available BEFORE
 * it is shown. A partial route basis is not evidence that a card is irrational:
 * in that case every legal action remains admissible. This is a conservative
 * bridge between the route comparator and the history ledger, not a claim that
 * today's one-witness extractor supplies a complete basis.
 */
export function observeWithRouteFrontier(
  history: RationalHistory,
  observed: DefensiveAction,
  publicKey: string,
  seat: Seat,
  positions: ReadonlyMap<number, RationalPosition>,
  frontier: RouteFrontierForRationality,
): RationalHistory {
  if (seat === NORTH || seat === SOUTH) throw new Error('rational defence requires East or West');
  const allowed = new Map<number, readonly DefensiveAction[]>();
  for (const layout of history.layouts) {
    const position = positions.get(layout);
    if (!position) throw new Error(`missing pre-decision position for layout ${layout}`);
    const legal = cardsOf(position.hands[seat]);
    allowed.set(layout, legal.length === 0
      ? [null]
      : frontier.complete && frontier.plans.length > 0
        ? rationalDefenceCards(position, seat, frontier.plans)
        : legal);
  }
  return history.observe(observed, allowed, publicKey);
}

/**
 * Use the complete, card-major (defensive card, layout) trick profiles at this
 * public decision. Each profile represents one conditional declarer route;
 * a card is removed only if another legal card gives declarer no more tricks
 * against every retained route and fewer against at least one. The caller
 * supplies the same layout order used by the extractor before the card shows.
 */
export function conditionalDefenceChoices(
  layouts: readonly number[],
  seat: Seat,
  positions: ReadonlyMap<number, RationalPosition>,
  layoutOrder: readonly number[],
  profiles: ConditionalBasis,
  complete: boolean,
): Map<number, readonly DefensiveAction[]> {
  if (seat === NORTH || seat === SOUTH) throw new Error('rational defence requires East or West');
  const layoutIndex = new Map(layoutOrder.map((layout, index) => [layout, index]));
  if (layoutIndex.size !== layoutOrder.length) throw new Error('duplicate layout in conditional frontier');
  const rows = cardRows(profiles, layoutOrder.length);

  const allowed = new Map<number, readonly DefensiveAction[]>();
  for (const layout of layouts) {
    const position = positions.get(layout);
    const index = layoutIndex.get(layout);
    if (!position || index === undefined) {
      throw new Error(`missing pre-decision position for layout ${layout}`);
    }
    const legal = cardsOf(position.hands[seat]);
    if (legal.length === 0) {
      allowed.set(layout, [null]);
      continue;
    }
    if (!complete || rows.size === 0) {
      allowed.set(layout, legal);
      continue;
    }
    const vectors = new Map<number, number[]>();
    for (const card of legal) {
      const options = rows.get(card);
      if (!options) throw new Error(`conditional frontier omits legal card ${card}`);
      const values = options.map((row) => row[index]);
      if (values.some((value) => value < 0)) {
        throw new Error(`conditional frontier omits layout ${layout} for card ${card}`);
      }
      vectors.set(card, values);
    }
    if (Array.isArray(profiles)) allowed.set(layout, nonDominated(vectors));
    else {
      const ranges = new Map([...vectors].map(([card, values]) => [card,
        values.reduce((range, value) => ({ min: Math.min(range.min, value),
          max: Math.max(range.max, value) }), { min: Infinity, max: -Infinity })]));
      // Each visible card admits an independent child route. Thus b is no
      // worse than a for ALL route combinations iff max(b) <= min(a); strict
      // improvement exists iff min(b) < max(a). Do not choose local argmax rows.
      allowed.set(layout, legal.filter((card) => {
        const mine = ranges.get(card)!;
        return !legal.some((other) => other !== card &&
          ranges.get(other)!.max <= mine.min && ranges.get(other)!.min < mine.max);
      }));
    }
  }
  return allowed;
}

/** Freeze the choices computed from this pre-play decision, then observe. */
export function observeWithConditionalFrontier(
  history: RationalHistory,
  observed: DefensiveAction,
  publicKey: string,
  seat: Seat,
  positions: ReadonlyMap<number, RationalPosition>,
  layoutOrder: readonly number[],
  profiles: ConditionalBasis,
  complete: boolean,
): RationalHistory {
  return history.observe(
    observed,
    conditionalDefenceChoices(history.layouts, seat, positions, layoutOrder, profiles, complete),
    publicKey,
  );
}

/**
 * The defence chooses an observation, then declarer may use the best complete
 * conditional route for that observation. Only layouts where the card is
 * rational at this decision enter its posterior support. Cooperation maximises
 * declarer's best target-success rate; betrayal minimises it. Trick count breaks
 * ties in the same direction.
 * All tied cards are returned for the game's deterministic branch shuffle.
 */
export function bestDefensiveObservations(
  layoutOrder: readonly number[],
  weights: readonly number[],
  allowed: ReadonlyMap<number, readonly DefensiveAction[]>,
  profiles: ConditionalBasis,
  target: number,
  aim: 'cooperate' | 'betray' = 'betray',
  eligible?: readonly DefensiveAction[],
): { cards: DefensiveAction[]; declarerSuccessRate: number; declarerTricks: number } {
  const rows = cardRows(profiles, layoutOrder.length);
  if (layoutOrder.length !== weights.length || rows.size === 0) {
    throw new Error('defensive choice requires a complete weighted route frontier');
  }
  const candidates: { card: DefensiveAction; success: number; tricks: number }[] = [];
  for (const [card, options] of rows) {
    if (eligible && !eligible.includes(card)) continue;
    const slots = layoutOrder.flatMap((layout, slot) =>
      allowed.get(layout)?.includes(card) ? [slot] : []);
    if (slots.length === 0) continue;
    const mass = slots.reduce((sum, slot) => sum + weights[slot], 0);
    if (!(mass > 0)) throw new Error('defensive choice has no positive layout weight');
    let bestSuccess = -Infinity;
    let bestTricks = -Infinity;
    for (const values of options) {
      let successes = 0;
      let tricks = 0;
      for (const slot of slots) {
        const value = values[slot];
        if (value < 0) throw new Error('rational action lacks a conditional result');
        successes += weights[slot] * Number(value >= target);
        tricks += weights[slot] * value;
      }
      const success = successes / mass;
      const trickRate = tricks / mass;
      if (success > bestSuccess + 1e-12 ||
          (Math.abs(success - bestSuccess) <= 1e-12 && trickRate > bestTricks)) {
        bestSuccess = success;
        bestTricks = trickRate;
      }
    }
    candidates.push({ card, success: bestSuccess, tricks: bestTricks });
  }
  if (candidates.length === 0) throw new Error('no rational defensive observation');
  const bestSuccess = aim === 'cooperate'
    ? Math.max(...candidates.map((c) => c.success))
    : Math.min(...candidates.map((c) => c.success));
  const tied = candidates
    .filter((c) => Math.abs(c.success - bestSuccess) <= 1e-12)
    .map((c) => c.tricks);
  const bestTricks = aim === 'cooperate' ? Math.max(...tied) : Math.min(...tied);
  return {
    cards: candidates.filter((c) => Math.abs(c.success - bestSuccess) <= 1e-12 &&
      Math.abs(c.tricks - bestTricks) <= 1e-12).map((c) => c.card),
    declarerSuccessRate: bestSuccess,
    declarerTricks: bestTricks,
  };
}

/** Educational priority may change the numerical preference, but must not
 * destroy an attainable cooperation / betrayal objective. The returned rate
 * belongs to the selected tier (not the discarded global optimum). */
export function preferNontrivialDefence<T extends { cards: DefensiveAction[]; declarerSuccessRate: number }>(
  global: T, ordinary: T | undefined, aim: 'cooperate' | 'betray',
): T {
  if (!ordinary) return global;
  const feasible = aim === 'cooperate'
    ? global.declarerSuccessRate <= 1e-12 || ordinary.declarerSuccessRate > 1e-12
    : global.declarerSuccessRate >= 1 - 1e-12 || ordinary.declarerSuccessRate < 1 - 1e-12;
  return feasible ? ordinary : global;
}

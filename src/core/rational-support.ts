import { cardsOf } from './cards';
import { NORTH, SOUTH, WEST, EAST, type Hands, type Seat } from './dd';
import { distinctEqualValueObservations, sameHandEqualRank, swapDefenderOwnership } from './equivalence';
import { nonDominated, rationalDefenceCards, type RationalPosition } from './rational';
import { RationalHistory, type DefensiveAction } from './rational-history';
import type { ExtractResult } from './plan-extract';
import type { Plan } from './route-value';

export interface RouteFrontierForRationality {
  readonly plans: readonly Plan[];
  /** Must cover every declarer route admitted by the chosen rationality rule. */
  readonly complete: boolean;
}

/**
 * Quotient observations by either proven same-hand consecutive ranks or by
 * the low-card x class together with the complete conditional result table.
 * The x branch additionally requires ownership permutation, rational support,
 * and every conditional route outcome to agree. A matching rate is insufficient.
 */
export function distinctConditionalObservations(
  layouts: readonly Hands[],
  profiles: NonNullable<ExtractResult['conditionalProfiles']>,
  candidates: readonly DefensiveAction[],
  allowed?: readonly (readonly DefensiveAction[])[],
  seat?: Seat,
  xClasses?: ReadonlyMap<number, readonly number[]>,
): DefensiveAction[] {
  if (profiles.length === 0) {
    return seat === undefined ? [...candidates]
      : distinctEqualValueObservations(layouts, seat, candidates, allowed);
  }
  const cards = profiles[0].cards;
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
    const ai = cards.indexOf(a);
    const bi = cards.indexOf(b);
    if (ai < 0 || bi < 0) throw new Error('conditional frontier omits candidate card');
    const swapped = swapDefenderOwnership(layouts, a, b);
    const permutation = swapped.map((hands) => byLayout.get(hands.join(',')) ?? -1);
    if (permutation.some((index) => index < 0)) return false;
    if (allowed?.some((choices, index) =>
      choices.includes(a) !== allowed[permutation[index]].includes(b))) return false;
    const signatures = (cardIndex: number, permute: (index: number) => number): string[] =>
      profiles.map((profile) => Array.from({ length: n }, (_, index) =>
        profile.outcomes[cardIndex * n + permute(index)]).join(',')).sort();
    const left = signatures(ai, (index) => index);
    const right = signatures(bi, (index) => permutation[index]);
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
  profiles: NonNullable<ExtractResult['conditionalProfiles']>,
  complete: boolean,
): Map<number, readonly DefensiveAction[]> {
  if (seat === NORTH || seat === SOUTH) throw new Error('rational defence requires East or West');
  const layoutIndex = new Map(layoutOrder.map((layout, index) => [layout, index]));
  if (layoutIndex.size !== layoutOrder.length) throw new Error('duplicate layout in conditional frontier');
  const cards = profiles[0]?.cards ?? [];
  for (const profile of profiles) {
    if (profile.cards.length !== cards.length ||
        profile.cards.some((card, i) => card !== cards[i]) ||
        profile.outcomes.length !== cards.length * layoutOrder.length) {
      throw new Error('inconsistent conditional frontier shape');
    }
  }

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
    if (!complete || profiles.length === 0) {
      allowed.set(layout, legal);
      continue;
    }
    const vectors = new Map<number, number[]>();
    for (const card of legal) {
      const action = cards.indexOf(card);
      if (action < 0) throw new Error(`conditional frontier omits legal card ${card}`);
      const values = profiles.map((profile) => profile.outcomes[action * layoutOrder.length + index]);
      if (values.some((value) => value < 0)) {
        throw new Error(`conditional frontier omits layout ${layout} for card ${card}`);
      }
      vectors.set(card, values);
    }
    allowed.set(layout, nonDominated(vectors));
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
  profiles: NonNullable<ExtractResult['conditionalProfiles']>,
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
  profiles: NonNullable<ExtractResult['conditionalProfiles']>,
  target: number,
  aim: 'cooperate' | 'betray' = 'betray',
): { cards: DefensiveAction[]; declarerSuccessRate: number; declarerTricks: number } {
  if (layoutOrder.length !== weights.length || profiles.length === 0) {
    throw new Error('defensive choice requires a complete weighted route frontier');
  }
  const cards = profiles[0].cards;
  const candidates: { card: DefensiveAction; success: number; tricks: number }[] = [];
  for (let action = 0; action < cards.length; action++) {
    const card = cards[action];
    const slots = layoutOrder.flatMap((layout, slot) =>
      allowed.get(layout)?.includes(card) ? [slot] : []);
    if (slots.length === 0) continue;
    const mass = slots.reduce((sum, slot) => sum + weights[slot], 0);
    if (!(mass > 0)) throw new Error('defensive choice has no positive layout weight');
    let bestSuccess = -Infinity;
    let bestTricks = -Infinity;
    for (const profile of profiles) {
      if (profile.cards.length !== cards.length ||
          profile.cards.some((value, i) => value !== cards[i]) ||
          profile.outcomes.length !== cards.length * layoutOrder.length) {
        throw new Error('inconsistent conditional frontier shape');
      }
      let successes = 0;
      let tricks = 0;
      for (const slot of slots) {
        const value = profile.outcomes[action * layoutOrder.length + slot];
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

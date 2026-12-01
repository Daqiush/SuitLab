import { cardsOf } from './cards';
import { NORTH, SOUTH, type Seat } from './dd';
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

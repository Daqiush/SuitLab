import { cardsOf } from './cards';
import { NORTH, SOUTH, type Seat } from './dd';
import { rationalDefenceCards, type RationalPosition } from './rational';
import { RationalHistory, type DefensiveAction } from './rational-history';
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

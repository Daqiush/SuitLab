/**
 * 当时理性 (HANDOFF §13.9): a defensive card is *rational* at a decision if no
 * other legal card dominates it against every candidate declarer plan that is
 * still possible at that moment.
 *
 *   c is dominated  ⇔  ∃ c′ ≠ c:  ∀ π ∈ plans:  T(π, c′) ≤ T(π, c)
 *
 * (`T` = declarer tricks against `plan` with the defence minimising, so the
 * defender prefers fewer.) The support must be computed *before* the card is
 * played and then frozen: a declarer card chosen later must never be used to
 * decide whether an earlier defensive card was rational.
 */

import { cardsOf, type Card } from './cards';
import type { Seat } from './dd';
import { routeValue, type Plan, type RouteStart } from './route-value';

export interface RationalPosition extends RouteStart {
  target: number;
}

/** Declarer tricks after `seat` plays `card`, with `plan` continuing. */
export function outcomeAfterDefence(
  position: RationalPosition,
  seat: Seat,
  card: Card,
  plan: Plan,
): number {
  const hands = [...position.hands];
  hands[seat] &= ~(1 << card);
  return routeValue(hands, plan, {
    target: position.target,
    from: {
      hands,
      leader: position.leader,
      trick: [...(position.trick ?? []), card],
      tricksNS: position.tricksNS,
      entries: position.entries,
      played: [...(position.played ?? []), card],
      tricks: position.tricks ?? [],
    },
  }).tricks;
}

/**
 * The legal cards for `seat` minus those dominated by another legal card,
 * measured against every candidate declarer plan.
 */
export function rationalDefenceCards(
  position: RationalPosition,
  seat: Seat,
  plans: readonly Plan[],
): Card[] {
  const legal = cardsOf(position.hands[seat]);
  if (legal.length <= 1) return legal;

  const outcomes = new Map<Card, number[]>();
  for (const card of legal) {
    outcomes.set(
      card,
      plans.map((plan) => outcomeAfterDefence(position, seat, card, plan)),
    );
  }

  return legal.filter((card) => {
    const mine = outcomes.get(card)!;
    for (const other of legal) {
      if (other === card) continue;
      const theirs = outcomes.get(other)!;
      let atLeastAsGoodEverywhere = true;
      let strictlyBetterSomewhere = false;
      for (let i = 0; i < mine.length; i++) {
        if (theirs[i] > mine[i]) {
          atLeastAsGoodEverywhere = false;
          break;
        }
        if (theirs[i] < mine[i]) strictlyBetterSomewhere = true;
      }
      // Only a *strict* improvement everywhere dominates: identical cards must
      // both survive, or an all-equal set would eliminate itself.
      if (atLeastAsGoodEverywhere && strictlyBetterSomewhere) return false;
    }
    return true;
  });
}

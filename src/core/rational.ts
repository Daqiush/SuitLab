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

/** Declarer tricks for `plan` when `seat` plays `card` in every position. */
function planVector(
  positions: readonly RationalPosition[],
  seat: Seat,
  card: Card,
  plan: Plan,
): number[] {
  return positions.map((position) => outcomeAfterDefence(position, seat, card, plan));
}

/**
 * Mutual (hedged) rationality (HANDOFF §13.21): the declarer's plans and the
 * defender's cards define each other, so iterate the dominance operator to its
 * greatest fixed point.
 *
 *   R_{k+1}(h,D) = cards of `seat` not strictly dominated w.r.t. Π_k
 *   Π_{k+1}      = plans not strictly dominated w.r.t. R_{k+1}
 *
 * A plan is dominated when another plan leaves the declarer no worse against
 * every (position, surviving defender card).
 *
 * ⚠️ PROVISIONAL — do NOT wire into `Game` and do NOT treat its output as the
 * frozen rational support `H` (HANDOFF §13.22). Four known defects:
 *   1. it tests *weak* dominance (no worse everywhere, strictly better once),
 *      so removing plans can revive cards and the sets need not shrink;
 *   2. the stopping rule only compares set *sizes*, so equal-size sets with
 *      different members look stable;
 *   3. `routeValue` constrains only the card under test — later defensive
 *      cards still use every legal card, i.e. the downstream fixed-point
 *      condition is not enforced;
 *   4. the solver frontier holds outcome vectors, not a replayable witness
 *      plan, so the candidate set is still hand-picked.
 */
export function hedgedRationality(
  positions: readonly RationalPosition[],
  seat: Seat,
  plans: readonly Plan[],
  rounds = 8,
): { cards: Card[][]; plans: number[] } {
  let livePlans = plans.map((_, i) => i);
  let cards = positions.map((p) => cardsOf(p.hands[seat]));

  for (let round = 0; round < rounds; round++) {
    const live = livePlans.map((i) => plans[i]);
    const nextCards = positions.map((p) => nonDominatedCards(p, seat, live));

    // Vector of a plan over every (position, surviving card) pair.
    const vectors = livePlans.map((index) =>
      positions.flatMap((p, i) =>
        nextCards[i].map((card) => outcomeAfterDefence(p, seat, card, plans[index])),
      ),
    );
    const nextLive = livePlans.filter((_, a) => {
      const mine = vectors[a];
      return !vectors.some((theirs, b) => {
        if (a === b) return false;
        let everywhere = true;
        let strict = false;
        for (let i = 0; i < mine.length; i++) {
          if (theirs[i] > mine[i]) {
            everywhere = false;
            break;
          }
          if (theirs[i] < mine[i]) strict = true;
        }
        return everywhere && strict;
      });
    });

    const stable =
      nextLive.length === livePlans.length &&
      nextCards.every((set, i) => set.length === cards[i].length);
    livePlans = nextLive.length > 0 ? nextLive : livePlans;
    cards = nextCards;
    if (stable) break;
  }

  return { cards, plans: livePlans };
}

/**
 * Pure dominance kernel: keep the cards that are not *weakly* dominated.
 *
 * `c` is removed when some `c′` is no worse against every candidate route and
 * strictly better against at least one. This is the weak reading, kept
 * deliberately pure so the small-game tests can pin its consequences:
 *  - equal vectors must both survive (or an all-equal set erases itself);
 *  - removing a route can *revive* a card that only that route dominated.
 */
export function nonDominated(
  vectors: ReadonlyMap<Card, readonly number[]>,
): Card[] {
  const cards = [...vectors.keys()];
  return cards.filter((card) => {
    const mine = vectors.get(card)!;
    return !cards.some((other) => {
      if (other === card) return false;
      const theirs = vectors.get(other)!;
      let everywhere = true;
      let strict = false;
      for (let i = 0; i < mine.length; i++) {
        if (theirs[i] > mine[i]) {
          everywhere = false;
          break;
        }
        if (theirs[i] < mine[i]) strict = true;
      }
      return everywhere && strict;
    });
  });
}

/** Cards of `seat` in `position` not strictly dominated against `plans`. */
function nonDominatedCards(
  position: RationalPosition,
  seat: Seat,
  plans: readonly Plan[],
): Card[] {
  const legal = cardsOf(position.hands[seat]);
  if (legal.length <= 1) return legal;
  const vectors = new Map<Card, number[]>();
  for (const card of legal) {
    vectors.set(
      card,
      plans.map((plan) => outcomeAfterDefence(position, seat, card, plan)),
    );
  }
  return nonDominated(vectors);
}

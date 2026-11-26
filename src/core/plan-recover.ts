/**
 * WIP slice 2 — NOT yet a correct basis for route recovery (HANDOFF §13.40).
 *
 * Two known interface defects, to be fixed before the defender-node work:
 *   1. it patches eliminated layouts back with their original cards instead of
 *      keeping the `-1` "not in this branch" marker;
 *   2. it asks `extractPlan` for each child's own top-scoring vector, but the
 *      parent may need a sub-vector that is not locally best yet composes the
 *      target with the other defensive branches — the Q/J mistake.
 * Use `extractPlan({ returnFrontiers: true })` and search the child's *complete*
 * frontier instead.
 *
 * Runs a value-only search (coarse key) and then traces down from the chosen
 * outcome vector. At declarer nodes it finds an action whose child can still
 * produce the target vector and records it under the *fine* public key generated
 * from the real history. Defender nodes are walked (every legal card, including
 * the void null) but deliberately NOT recorded yet — that is slice 3.
 *
 * This module is self-contained so the verified default path in `plan-extract`
 * keeps working while the recovery is finished.
 */

import { cardsOf, type Card } from './cards';
import { NORTH, SOUTH, type Seat } from './dd';
import { nextLead, resolveTrick } from './rules';
import { extractPlan, type ExtractInput } from './plan-extract';

interface Action {
  fromNorth: boolean;
  card: Card;
}

interface Node {
  hands: (number[] | null)[];
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  entries: number;
  played: number[];
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}

const isDeclarer = (seat: Seat): boolean => seat === NORTH || seat === SOUTH;
const seatAt = (leader: Seat, offset: number): Seat => ((leader + offset) % 4) as Seat;

/** Fine public key — same shape as the extractor's replay key. */
function fineKey(node: Node): string {
  const alive = node.hands.find((h) => h !== null) ?? [0, 0, 0, 0];
  const trick = node.trick.map((c) => (c === null ? 'x' : c.toString(36))).join(',');
  const tricks = node.tricks
    .map((t) => `${t.leader}:${t.cards.map((c) => (c === null ? 'x' : c)).join(',')}`)
    .join(';');
  return `${node.leader}|${trick}|${node.tricksNS}|${node.entries}|${alive[NORTH]}|${alive[SOUTH]}|${node.played.join(',')}|${tricks}`;
}

function play(node: Node, seat: Seat, card: Card | null): Node {
  const hands = node.hands.map((h) => {
    if (h === null) return null;
    if (card === null) return h[seat] === 0 ? [...h] : null;
    if ((h[seat] & (1 << card)) === 0) return null;
    const copy = [...h];
    copy[seat] &= ~(1 << card);
    return copy;
  });
  return {
    ...node,
    hands,
    trick: [...node.trick, card],
    played: card === null ? node.played : [...node.played, card],
  };
}

export interface RecoverResult {
  route: Map<string, Action>;
  /** false while defender nodes are not recorded (slice 3 pending). */
  complete: boolean;
}

/**
 * Recover the declarer's actions for the route the extractor scores highest,
 * keyed by the real public history. `complete` is false until defender branches
 * are recorded too.
 */
export function recoverDeclarerRoute(input: ExtractInput): RecoverResult {
  // The chosen outcome vector comes from the regular extractor (values are the
  // same under either memo — verified in tests/extract-memo.test.ts).
  const chosen = extractPlan({ ...input, coarseMemo: true }).reached;
  const want = chosen.map((r) => (r ? 1 : 0));

  const route = new Map<string, Action>();
  const start: Node = {
    hands: input.layouts.map((l) => [...l.hands]),
    leader: input.start.leader,
    trick: [...input.start.trick],
    tricksNS: input.start.tricksNS,
    entries: input.start.entries,
    played: [...input.start.played],
    tricks: input.start.tricks.map((t) => ({ leader: t.leader, cards: [...t.cards] })),
  };

  /** Objective value of the child reached by `action`/`card` — from the extractor. */
  const childVector = (node: Node, seat: Seat, card: Card | null): number[] | null => {
    const child = play(node, seat, card);
    const alive = child.hands.filter((h) => h !== null);
    if (alive.length === 0) return null;
    // Re-extract from this child with the same layouts; cheap on small positions.
    const layouts = input.layouts.map((l, i) => ({
      hands: child.hands[i] ?? l.hands,
      weight: l.weight,
    }));
    const res = extractPlan({
      layouts,
      start: {
        leader: child.leader,
        trick: child.trick,
        tricksNS: child.tricksNS,
        entries: child.entries,
        played: child.played,
        tricks: child.tricks,
      },
      target: input.target,
      coarseMemo: true,
    });
    return res.reached.map((r) => (r ? 1 : 0));
  };

  const walk = (node: Node, target: number[]): boolean => {
    if (node.trick.length === 4) {
      const resolved = resolveTrick(node.leader, node.trick)!;
      const tricksNS = node.tricksNS + (resolved.nsTrick ? 1 : 0);
      const alive = node.hands.find((h) => h !== null)!;
      const lead = nextLead(resolved.winner, alive[NORTH], alive[SOUTH], node.entries);
      const tricks = [...node.tricks, { leader: node.leader, cards: [...node.trick] }];
      if (lead.stuck) return true;
      return walk(
        { ...node, leader: lead.leader, entries: lead.entries, trick: [], tricksNS, tricks },
        target,
      );
    }
    const alive = node.hands.find((h) => h !== null);
    if (!alive) return true;

    const seat = seatAt(node.leader, node.trick.length);

    if (isDeclarer(seat)) {
      const cards: { action: Action; seat: Seat }[] = [];
      for (const card of cardsOf(alive[seat])) {
        cards.push({ action: { fromNorth: seat === NORTH, card }, seat });
      }
      for (const cand of cards) {
        const v = childVector(node, cand.seat, cand.action.card);
        if (v && v.join(',') === target.join(',')) {
          route.set(fineKey(node), cand.action);
          return walk(play(node, cand.seat, cand.action.card), target);
        }
      }
      return false;
    }

    // Defender node (slice 3 will record here): walk the branch that can still
    // produce the target; nothing is written to the route yet.
    const options: (Card | null)[] = [];
    for (const card of cardsOf(alive[seat])) options.push(card);
    for (const card of options) {
      const v = childVector(node, seat, card);
      if (v && v.join(',') === target.join(',')) return walk(play(node, seat, card), target);
    }
    return false;
  };

  const complete = walk(start, want);
  return { route, complete: false };
}

/** Sufficient, bounded certificates for elementary completion. Never an
 * admissibility test: an unproved action remains fully legal and rational. */
import { cardsOf, countOf, type Card } from './cards';
import { EAST, NORTH, SOUTH, WEST, type Hands, type Seat } from './dd';
import { leadFromHand, nextLead, resolveTrick } from './rules';

export interface TrivialityPosition {
  north: number;
  south: number;
  westPlayed: number;
  eastPlayed: number;
  leader: Seat;
  trick: readonly (Card | null)[];
  entries: number;
  tricks: readonly { leader: Seat; cards: readonly (Card | null)[] }[];
}
export interface ProofBudget { maxNodes: number; maxMillis: number }
export interface MechanicalStart { leader: Seat; trick: readonly (Card | null)[]; entries: number }
const seatAt = (leader: Seat, offset: number): Seat => ((leader + offset) % 4) as Seat;
const ns = (seat: Seat): boolean => seat === NORTH || seat === SOUTH;
const highest = (mask: number): number => mask ? 31 - Math.clz32(mask) : -1;
const lowest = (mask: number): number => mask ? 31 - Math.clz32(mask & -mask) : -1;

/** Rebuild L from the ORIGINAL layouts and physical observations only. A null
 * follow proves a void even after the trick has left the table. No H input. */
export function legalLayoutsAt(original: readonly Hands[], p: TrivialityPosition): Hands[] {
  const played = [0, p.westPlayed, 0, p.eastPlayed];
  const voids = new Set<Seat>();
  for (const round of [...p.tricks, { leader: p.leader, cards: p.trick }]) {
    round.cards.forEach((card, offset) => {
      const seat = seatAt(round.leader, offset);
      if (ns(seat)) return;
      if (card === null) voids.add(seat);
      else played[seat] |= 1 << card;
    });
  }
  return original.flatMap((h) => {
    if ([WEST, EAST].some((seat) => (h[seat] & played[seat]) !== played[seat])) return [];
    const hands: Hands = [p.south, h[WEST] & ~played[WEST], p.north, h[EAST] & ~played[EAST]];
    return [...voids].some((seat) => hands[seat] !== 0) ? [] : [hands];
  });
}

interface Node extends MechanicalStart { hands: readonly Hands[] }
interface Meter { nodes: number; exhausted: boolean; limit: ProofBudget; deadline: number }
function meter(limit: ProofBudget): Meter {
  return { nodes: 0, exhausted: false, limit, deadline: performance.now() + limit.maxMillis };
}

/** One COMMON public policy, AND over every legal defensive observation.
 * The only admitted choices are guaranteed winners/low follows under one, or
 * leads towards a guarded, physically certain one-way finesse, including
 * an honour lead that forces the known opposing honour to cover. It does not
 * ask an optimal-route solver whether some complicated 100% route exists. */
function prove(start: Node, work: Meter): boolean {
  const memo = new Map<string, boolean>();
  const visit = (node: Node): boolean => {
    if (node.hands.length === 0) return false;
    if (++work.nodes > work.limit.maxNodes || performance.now() >= work.deadline) {
      work.exhausted = true;
      return false;
    }
    const known = node.hands[0];
    if (node.trick.length === 4) {
      const result = resolveTrick(node.leader, node.trick);
      if (!result?.nsTrick) return false;
      const next = nextLead(result.winner, known[NORTH], known[SOUTH], node.entries);
      if (next.stuck) return false;
      return visit({ hands: node.hands, ...next, trick: [] });
    }
    if (node.trick.length === 0 && (known[NORTH] | known[SOUTH]) === 0) return true;
    const key = `${node.hands.map(h => h.join(',')).join(';')}#${node.leader}|${node.trick.map(c => c === null ? 'x' : c).join(',')}|${node.entries}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    const play = (seat: Seat, card: Card | null, entries = node.entries, leader = node.leader): Node => ({
      hands: node.hands.flatMap(h => {
        if (card === null ? h[seat] !== 0 : !(h[seat] & (1 << card))) return [];
        const rest = [...h] as Hands;
        if (card !== null) rest[seat] &= ~(1 << card);
        return [rest];
      }), leader, entries, trick: [...node.trick, card],
    });
    const guaranteed = (after: Node): boolean => {
      const winner = resolveTrick(after.leader, after.trick);
      if (!winner?.nsTrick) return false;
      const high = Math.max(...after.trick.filter((c): c is Card => c !== null));
      return after.hands.every(h => {
        for (let i = after.trick.length; i < 4; i++) {
          const seat = seatAt(after.leader, i);
          if (!ns(seat) && highest(h[seat]) > high) return false;
        }
        return true;
      });
    };
    const actionWorks = (seat: Seat, card: Card, entries: number, leader: Seat): boolean => {
      const child = play(seat, card, entries, leader);
      if (guaranteed(child)) return visit(child);
      if (node.trick.length !== 0) return false;
      const partner = seatAt(seat, 2);
      const preceding = seatAt(seat, 1);
      const following = seatAt(seat, 3);
      const before = Math.max(...node.hands.map(h => highest(h[preceding])));
      const after = Math.max(...node.hands.map(h => highest(h[following])));
      const receiver = cardsOf(known[partner]);
      // A guard above all opposition and an intermediate winner on the known
      // side are required. Which defender owns the threat must follow from L.
      const finesse = highest(known[partner]) > Math.max(before, after) &&
        receiver.some(r => r > after && r < before) && card < highest(known[partner]);
      return finesse && visit(child);
    };
    const seat = seatAt(node.leader, node.trick.length);
    let result: boolean;
    if (!ns(seat)) {
      const observations = new Set<Card | null>();
      for (const h of node.hands) {
        if (h[seat] === 0) observations.add(null);
        else cardsOf(h[seat]).forEach(c => observations.add(c));
      }
      result = [...observations].every(card => visit(play(seat, card)));
    } else if (node.trick.length !== 0) {
      result = known[seat] === 0 ? visit(play(seat, null)) :
        cardsOf(known[seat]).some(card => actionWorks(seat, card, node.entries, node.leader));
    } else {
      result = [node.leader, seatAt(node.leader, 2)].some(handSeat => {
        if (!ns(handSeat) || known[handSeat] === 0 ||
            (node.leader === SOUTH && handSeat === NORTH && node.entries <= 0)) return false;
        const lead = leadFromHand(node.leader, handSeat, node.entries);
        // Sound cash-run shortcut, including protection against the short hand
        // overtaking and stranding the long hand with no entry.
        const other = seatAt(handSeat, 2);
        const low = lowest(known[handSeat]);
        if (countOf(known[handSeat]) >= countOf(known[other]) && highest(known[other]) < low &&
            node.hands.every(h => Math.max(highest(h[WEST]), highest(h[EAST])) < low)) return true;
        return cardsOf(known[handSeat]).some(card => actionWorks(handSeat, card, lead.entries, handSeat));
      });
    }
    memo.set(key, result);
    return result;
  };
  return visit(start);
}

export function proveMechanicalContinuation(hands: readonly Hands[], start: MechanicalStart,
  budget: ProofBudget): { proven: boolean; nodes: number; exhausted: boolean } {
  const work = meter(budget);
  return { proven: prove({ ...start, hands }, work), ...stats(work) };
}
function stats(work: Meter): { nodes: number; exhausted: boolean } {
  return { nodes: work.nodes, exhausted: work.exhausted };
}

/** Batch shares a work/time cap. No proof on an empty or exhausted support. */
export function provenTrivialDefence(original: readonly Hands[], p: TrivialityPosition,
  candidates: readonly (Card | null)[], budget: ProofBudget = { maxNodes: 15_000, maxMillis: 40 },
): { cards: (Card | null)[]; nodes: number; exhausted: boolean } {
  const work = meter(budget);
  const legal = legalLayoutsAt(original, p);
  const seat = seatAt(p.leader, p.trick.length);
  const cards = candidates.filter(card => {
    if (work.exhausted) return false;
    const hands = legal.flatMap(h => {
      if (card === null ? h[seat] !== 0 : !(h[seat] & (1 << card))) return [];
      const rest = [...h] as Hands;
      if (card !== null) rest[seat] &= ~(1 << card);
      return [rest];
    });
    return prove({ hands, leader: p.leader, trick: [...p.trick, card], entries: p.entries }, work);
  });
  return { cards, ...stats(work) };
}

/**
 * Recover a complete conditional route from the coarse value frontier.
 * The coarse cache stores values; each reached public history gets its own
 * fine route key. Inactive layouts retain the `-1` marker.
 */

import { cardsOf, type Card } from './cards';
import { NORTH, SOUTH, type Seat } from './dd';
import { leadFromHand, nextLead, resolveTrick } from './rules';
import { coarseStateKeyOf, extractPlan, type ExtractInput } from './plan-extract';
import type { Plan } from './route-value';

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

/** Fine public key — the key the replaying `Plan` looks up. */
export function fineRouteKey(v: {
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  entries: number;
  north: number;
  south: number;
  played: number[];
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}): string {
  const trick = v.trick
    .map((c) => {
      if (c === null) return 'x'; // a legal void discard
      if (c === undefined) {
        // `undefined` is never a legal state: it means the caller played an
        // illegal card or a state transition lost the trick slot.
        throw new Error('fineRouteKey: undefined card in trick (state transition bug)');
      }
      return c.toString(36);
    })
    .join(',');
  const tricks = v.tricks
    .map((t) => `${t.leader}:${t.cards.map((c) => (c === null ? 'x' : c)).join(',')}`)
    .join(';');
  return `${v.leader}|${trick}|${v.tricksNS}|${v.entries}|${v.north}|${v.south}|${v.played.join(',')}|${tricks}`;
}

function fineKey(node: Node): string {
  const alive = node.hands.find((h) => h !== null) ?? [0, 0, 0, 0];
  return fineRouteKey({
    leader: node.leader,
    trick: node.trick,
    tricksNS: node.tricksNS,
    entries: node.entries,
    north: alive[NORTH],
    south: alive[SOUTH],
    played: node.played,
    tricks: node.tricks,
  });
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
  /** true only when every legal defensive branch was recovered. */
  complete: boolean;
  /** Strict plan over the recovered route: a missing key throws, no fallback. */
  plan: Plan;
  /** Weighted success of the chosen route (from the coarse value search). */
  score: number;
  /** Reached flag per input layout. */
  reached: boolean[];
}

export function recoverDeclarerRoute(input: ExtractInput): RecoverResult {
  // Browser workers have no Node `process`; this flag is only for local diagnostics.
  const routeDebug = typeof process !== 'undefined' && Boolean(process.env.DSH_ROUTE_DEBUG);
  const extracted = extractPlan({
    ...input,
    coarseMemo: true,
    returnFrontiers: true,
  });
  const frontiers = extracted.frontiers ?? new Map<string, Int8Array[]>();
  const want = extracted.reached.map((r) => (r ? 1 : 0)).join(',');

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

  if (routeDebug) {
    const rootKey = coarseStateKeyOf(
      start.hands,
      start.leader,
      start.trick,
      start.tricksNS,
      start.entries,
    );
    const rootVectors = frontiers.get(rootKey);
    console.log(`[route-debug] reached=${want}`);
    console.log(
      `[route-debug] rootKey=${rootKey} rootVectors=${rootVectors ? rootVectors.length : 'null'} ` +
        `frontierSize=${frontiers.size}`,
    );
    for (const v of (rootVectors ?? []).slice(0, 3)) {
      console.log(`[route-debug]   rootVec equal=${v.join(',') === want} ${v.join(',')}`);
    }
  }

  /** Terminal vector: layouts still alive score on the tricks already won. */
  const terminalVector = (node: Node): Int8Array => {
    const out = new Int8Array(input.layouts.length).fill(-1);
    for (let i = 0; i < input.layouts.length; i++) {
      if (node.hands[i] !== null) out[i] = node.tricksNS >= input.target ? 1 : 0;
    }
    return out;
  };

  /**
   * The one place a child node is generated (HANDOFF §13.42): a lead — including
   * the free hand-over to South — moves the lead to the hand that played. Both
   * `childVectors()` and `walk()` must go through this, or their states diverge.
   */
  const childOf = (node: Node, seat: Seat, card: Card | null): Node => {
    const played = play(node, seat, card);
    return node.trick.length === 0
      ? { ...played, ...leadFromHand(node.leader, seat, node.entries) } : played;
  };

  /**
   * Complete value frontier of the child reached by `card`, mirroring phase 1:
   * a finished trick is advanced before anything is cached, and a terminal
   * position is answered directly instead of being looked up.
   */
  const childVectors = (node: Node, seat: Seat, card: Card | null): Int8Array[] | null => {
    let child = childOf(node, seat, card);
    while (child.trick.length === 4) {
      const next = advance(child);
      if (next === null) {
        // Stuck (every remaining trick is lost): phase 1 answers with the terminal
        // value here, so phase 2 must too — returning null broke whole branches
        // (AQJ92|T765, target 5, entries 0).
        const resolved = resolveTrick(child.leader, child.trick)!;
        return [
          terminalVector({
            ...child,
            trick: [],
            tricksNS: child.tricksNS + (resolved.nsTrick ? 1 : 0),
          }),
        ];
      }
      child = next;
    }
    if (child.hands.every((h) => h === null)) return null;
    const anyAlive = child.hands.find((h) => h !== null)!;
    if (child.trick.length === 0 && anyAlive[NORTH] === 0 && anyAlive[SOUTH] === 0) {
      return [terminalVector(child)];
    }
    const key = coarseStateKeyOf(child.hands, child.leader, child.trick, child.tricksNS, child.entries);
    const found = frontiers.get(key);
    if (found === undefined && routeDebug) {
      console.log(
        `[route-debug] frontier miss: key=${key} leader=${child.leader} trick=${JSON.stringify(child.trick)} ` +
          `tricksNS=${child.tricksNS} entries=${child.entries} frontierSize=${frontiers.size}`,
      );
    }
    return found ?? null;
  };

  /** Advance a finished trick deterministically (no decision to record). */
  const advance = (node: Node): Node | null => {
    const resolved = resolveTrick(node.leader, node.trick)!;
    const tricksNS = node.tricksNS + (resolved.nsTrick ? 1 : 0);
    const alive = node.hands.find((h) => h !== null)!;
    const lead = nextLead(resolved.winner, alive[NORTH], alive[SOUTH], node.entries);
    const tricks = [...node.tricks, { leader: node.leader, cards: [...node.trick] }];
    if (lead.stuck) return null;
    return { ...node, leader: lead.leader, entries: lead.entries, trick: [], tricksNS, tricks };
  };

  const walk = (node: Node, target: string): boolean => {
    if (node.trick.length === 4) {
      const resolved = resolveTrick(node.leader, node.trick)!;
      const settled: Node = {
        ...node,
        trick: [],
        tricksNS: node.tricksNS + (resolved.nsTrick ? 1 : 0),
      };
      const next = advance(node);
      // `stuck` loses every remaining trick: check the settled vector rather
      // than skipping the comparison.
      if (next === null) return terminalVector(settled).join(',') === target;
      return walk(next, target);
    }
    const alive = node.hands.find((h) => h !== null);
    if (!alive) return true;
    // Same terminal rule as `childVectors`: once the trick is over and both
    // declarer hands are empty there is no decision left to trace.
    if (node.trick.length === 0 && alive[NORTH] === 0 && alive[SOUTH] === 0) {
      return terminalVector(node).join(',') === target;
    }

    const seat = seatAt(node.leader, node.trick.length);
    const candidates: { seat: Seat; card: Card }[] = [];
    for (const card of cardsOf(alive[seat])) candidates.push({ seat, card });
    if (seat === NORTH && node.trick.length === 0 && alive[SOUTH] !== 0) {
      for (const card of cardsOf(alive[SOUTH])) candidates.push({ seat: SOUTH, card });
    }
    if (seat === SOUTH && node.trick.length === 0 && node.entries > 0 && alive[NORTH] !== 0) {
      // South on lead may spend an entry to put North in (HANDOFF §13.79). Phase 1
      // enumerates this action; without it the recovery found no candidate that
      // composes the target (KQJ84|T2, 64 layouts).
      for (const card of cardsOf(alive[NORTH])) candidates.push({ seat: NORTH, card });
    }

    if (isDeclarer(seat)) {
      // A void declarer discards automatically (HANDOFF §13.44): it is not a
      // choice, so it is never recorded — exactly as the extractor's value
      // search does. Without this, following void yields no candidates and the
      // walk aborts.
      if (node.trick.length !== 0 && alive[seat] === 0) {
        return walk(childOf(node, seat, null), target);
      }
      for (const cand of candidates) {
        const vectors = childVectors(node, cand.seat, cand.card);
        if (!vectors) continue;
        // Any sub-vector that composes the target — not just the child's best.
        if (vectors.some((v) => v.join(',') === target)) {
          route.set(fineKey(node), { fromNorth: cand.seat === NORTH, card: cand.card });
          return walk(childOf(node, cand.seat, cand.card), target);
        }
      }
      if (routeDebug) {
        console.log(
          `[route-debug] declarer has no candidate composing the target: seat=${seat} ` +
            `leader=${node.leader} trick=${JSON.stringify(node.trick)} tricksNS=${node.tricksNS} ` +
            `entries=${node.entries} want=${target} candidates=${candidates.length}`,
        );
        for (const cand of candidates) {
          const vectors = childVectors(node, cand.seat, cand.card);
          console.log(`  card=${cand.card} run=${vectors ? vectors.length : 'null'}`);
          for (const v of (vectors ?? []).slice(0, 3)) {
            const row = v.join(',');
            const diff = row
              .split(',')
              .map((value, i) => (value === target.split(',')[i] ? '' : `[${i}:${value}≠${target.split(',')[i]}]`))
              .filter(Boolean)
              .slice(0, 6)
              .join(' ');
            console.log(`    equal=${row === target} diff=${diff || '无'} ${row.slice(0, 60)}…`);
          }
        }
      }
      return false;
    }

    // Defender node (HANDOFF §13.38): choose ONE sub-vector per legal card so
    // that the per-layout worse result of the whole group is exactly the parent
    // vector, then recurse along every branch with its own sub-vector. Taking a
    // single branch's best would be the Q/J mistake.
    const cardSet = new Set<Card>();
    let anyVoid = false;
    for (const h of node.hands) {
      if (h === null) continue;
      for (const card of cardsOf(h[seat])) cardSet.add(card);
      if (h[seat] === 0) anyVoid = true;
    }
    const cardOptions: (Card | null)[] = [...cardSet];
    if (anyVoid) cardOptions.push(null);

    const perCard = cardOptions.map((card) => childVectors(node, seat, card));
    if (perCard.some((vectors) => vectors === null || vectors.length === 0)) {
      if (routeDebug) {
        perCard.forEach((vectors, k) => {
          if (vectors === null || vectors.length === 0) {
            console.log(
              `[route-debug] no child vectors: seat=${seat} card=${cardOptions[k]} ` +
                `want=${target} hands=${JSON.stringify(node.hands)} leader=${node.leader} trick=${JSON.stringify(node.trick)}`,
            );
          }
        });
      }
      return false;
    }

    const want = target.split(',').map(Number);
    const pick = new Array<Int8Array | null>(cardOptions.length).fill(null);

    /** Does this partial choice already contradict the parent vector? */
    const consistent = (k: number): boolean => {
      for (let i = 0; i < want.length; i++) {
        let worst = -1;
        let seen = false;
        for (let j = 0; j <= k; j++) {
          const v = pick[j];
          if (!v || v[i] < 0) continue; // this branch does not carry layout i
          seen = true;
          worst = worst < 0 ? v[i] : Math.min(worst, v[i]);
        }
        if (!seen) continue;
        if (worst !== want[i]) {
          // 1 needs every branch at 1; 0 needs at least one branch at 0 (more
          // branches may still supply it), so only over-strict cases fail here.
          if (want[i] === 1 || worst === 0) return false;
        }
      }
      return true;
    };

    const search = (k: number): boolean => {
      if (k === cardOptions.length) {
        for (let i = 0; i < want.length; i++) {
          let worst = -1;
          for (const v of pick) {
            if (!v || v[i] < 0) continue;
            worst = worst < 0 ? v[i] : Math.min(worst, v[i]);
          }
          if (worst >= 0 && worst !== want[i]) return false;
        }
        return true;
      }
      for (const v of perCard[k]!) {
        pick[k] = v;
        if (consistent(k) && search(k + 1)) return true;
        pick[k] = null;
      }
      return false;
    };

    if (!search(0)) return false;

    for (let k = 0; k < cardOptions.length; k++) {
      const ok = walk(childOf(node, seat, cardOptions[k]), pick[k]!.join(','));
      if (!ok) return false;
    }
    return true;
  };

  const complete = walk(start, want);

  const plan: Plan = {
    lead(view) {
      const action = route.get(fineRouteKey(view));
      if (!action) throw new Error('recovered route lacks a lead key');
      return { fromNorth: action.fromNorth, card: action.card };
    },
    follow(view) {
      const action = route.get(fineRouteKey(view));
      if (!action) throw new Error('recovered route lacks a follow key');
      return action.card;
    },
  };

  return { route, complete, plan, score: extracted.score, reached: extracted.reached };
}

/** Public entry for a playable optimal route. The raw coarse witness is value-only. */
export function extractOptimalPlan(input: ExtractInput): RecoverResult {
  const result = recoverDeclarerRoute(input);
  if (!result.complete) throw new Error('could not recover a complete optimal route');
  return result;
}

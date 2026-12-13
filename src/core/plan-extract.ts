/**
 * Plan extractor (HANDOFF §13.29–13.34).
 *
 * Searches the *observable* game tree and returns a complete conditional route.
 * Declarer nodes keep a whole non-dominated frontier; defender nodes combine
 * the sub-frontiers of every card (including the void `null`) and take the worse
 * outcome per layout. Only the root scores by the original weights.
 *
 * Routes are kept as a *shared witness tree* — "this action, then that child" —
 * and expanded into a lookup table once, after the root route is chosen. Copying
 * a full `Map` at every step is what produced ~2.9M tables per extraction.
 */

import { cardsOf, type Card } from './cards';
import { NORTH, SOUTH, type Seat } from './dd';
import { nextLead, resolveTrick } from './rules';
import type { Plan } from './route-value';

export interface ExtractLayout {
  hands: number[]; // [South, West, North, East]
  weight: number;
}

export interface ExtractStart {
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  entries: number;
  played: number[];
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}

export interface ExtractInput {
  layouts: ExtractLayout[];
  start: ExtractStart;
  target: number;
  /**
   * Phase-1 experiment (HANDOFF §13.36): memoise on the coarse decision state
   * instead of the full public history. Values stay correct and the cost drops
   * ~70x, but the route witness is then reused across histories and the replay
   * key no longer matches — phase 2 must regenerate keys per real history.
   * Off by default. The coarse plan rejects playback; use extractOptimalPlan
   * from plan-recover for a playable route.
   */
  coarseMemo?: boolean;
  /**
   * Phase-2 basis (HANDOFF §13.40): also return the coarse-keyed value frontier
   * of every state visited. Recovery must be able to look for a sub-vector that
   * is not locally top-scoring but composes the target vector with the other
   * defensive observation branches — taking each child's own best is the Q/J
   * mistake. `-1` marks a layout that is not in that branch at all.
   */
  returnFrontiers?: boolean;
  /**
   * At a defensive root, keep each (observed card, layout) trick-count profile.
   * With coarseMemo, only the numeric profiles are reusable: the returned plans
   * deliberately reject playback because their public-history keys may differ.
   */
  conditionalFrontier?: boolean;
  /** Keep final trick counts for every non-dominated root route (table rows). */
  trickFrontier?: boolean;
  /** Numeric table search only: observations within each defender rank run
   * are indistinguishable. Never supplies a replayable physical-card route. */
  tableRankRuns?: readonly (readonly Card[])[];
  /** Optional hard limits for an experimental full conditional frontier. */
  budget?: { maxMemoStates: number; maxWitnessNodes: number; maxMillis: number };
  /** Optional diagnostic sink; never changes the search or its frontier. */
  onPrune?: (sample: { candidates: number; unique: number; dimensions: number;
    kept?: number; comparisons?: number }) => void;
}

export class ExtractBudgetExceeded extends Error {
  constructor(
    readonly reason: 'memo' | 'work' | 'time',
    readonly memoStates: number,
    readonly workItems: number,
    readonly elapsedMs: number,
  ) {
    super(`conditional route frontier exceeded its ${reason} budget`);
    this.name = 'ExtractBudgetExceeded';
  }
}

interface Action {
  fromNorth: boolean;
  card: Card;
}

/** Shared route witness: decisions chain, defence combinations fan out. */
type Witness =
  | { kind: 'leaf' }
  | { kind: 'decision'; key: string; action: Action; child: Witness }
  | { kind: 'branches'; children: Witness[] };

interface Entry {
  outcomes: Int8Array; // per layout: target result, or trick count in conditional mode; -1 inactive
  witness: Witness;
  /** Root defensive node only: card-major (card, layout) trick counts. */
  profile?: Int8Array;
}

export interface ExtractResult {
  plan: Plan;
  score: number;
  reached: boolean[];
  frontierSize: number;
  memoSize: number;
  routeTables: number;
  routeSize: number;
  /** Coarse-state → its complete value frontier (only when `returnFrontiers`). */
  frontiers?: Map<string, Int8Array[]>;
  /** Only with `conditionalFrontier`: card-major values, -1 when card is illegal in a layout. */
  conditionalProfiles?: { cards: (Card | null)[]; outcomes: Int8Array; plan: Plan }[];
  /** Root result rows, only when trickFrontier is requested. */
  outcomeFrontier?: Int8Array[];
}

/** Exact product representation of a defensive root's conditional frontier.
 * Each visible card starts a separate public history. Every factor keeps its
 * entire child frontier; a complete route chooses one row from each factor.
 * This is not a vector of separately chosen branch optima.
 */
export interface ConditionalFactors {
  factors: { card: Card | null; outcomes: Int8Array[] }[];
}

export interface ConditionalFactorResult extends ConditionalFactors {
  memoSize: number;
  routeTables: number;
}

interface Node {
  hands: (number[] | null)[]; // per layout: [S, W, N, E], null once eliminated
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  entries: number;
  played: number[];
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}

const isDeclarer = (seat: Seat): boolean => seat === NORTH || seat === SOUTH;
const seatAt = (leader: Seat, offset: number): Seat => ((leader + offset) % 4) as Seat;

/** Public, layout-independent key of a decision — shared by the search and the replay. */
function keyOfView(v: {
  leader: Seat;
  trick: (Card | null)[];
  tricksNS: number;
  entries: number;
  north: number;
  south: number;
  played: number[];
  tricks: { leader: Seat; cards: (Card | null)[] }[];
}): string {
  const trick = v.trick.map((c) => (c === null ? 'x' : c.toString(36))).join(',');
  const tricks = v.tricks
    .map((t) => `${t.leader}:${t.cards.map((c) => (c === null ? 'x' : c)).join(',')}`)
    .join(';');
  return `${v.leader}|${trick}|${v.tricksNS}|${v.entries}|${v.north}|${v.south}|${v.played.join(',')}|${tricks}`;
}

/**
 * Coarse *decision-state* key for phase 1 (HANDOFF §13.36): per-layout remaining
 * hands and aliveness plus the position, but NOT `played`/`tricks`. The frontier
 * values depend only on this, so the fine public history need not multiply the
 * memo keys. Route witnesses must never be reused across histories — phase 2
 * regenerates the action keys from the real history.
 */
/**
 * Coarse decision-state key, usable from outside the module: recovery queries
 * the phase-1 value frontiers by exactly this key.
 */
export function coarseStateKeyOf(
  hands: (number[] | null)[],
  leader: Seat,
  trick: (Card | null)[],
  tricksNS: number,
  entries: number,
): string {
  const mask = hands.map((h) => (h === null ? 'x' : h.join('.'))).join('|');
  const cards = trick.map((c) => (c === null ? 'x' : c.toString(36))).join(',');
  return `${mask}#${leader}|${cards}|${tricksNS}|${entries}`;
}

function stateKey(node: Node): string {
  return coarseStateKeyOf(node.hands, node.leader, node.trick, node.tricksNS, node.entries);
}

function viewKey(node: Node): string {
  const alive = node.hands.find((h) => h !== null) ?? [0, 0, 0, 0];
  return keyOfView({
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

function aliveLayouts(node: Node): number[] {
  const out: number[] = [];
  node.hands.forEach((h, i) => {
    if (h !== null) out.push(i);
  });
  return out;
}

const LEAF: Witness = { kind: 'leaf' };

function branches(children: Witness[]): Witness {
  return children.length === 1 ? children[0] : { kind: 'branches', children };
}

/** Expand a witness tree into the lookup table the `Plan` replays. */
function expand(witness: Witness): Map<string, Action> {
  const out = new Map<string, Action>();
  const walk = (w: Witness): void => {
    if (w.kind === 'leaf') return;
    if (w.kind === 'decision') {
      out.set(w.key, w.action);
      walk(w.child);
      return;
    }
    for (const child of w.children) walk(child);
  };
  walk(witness);
  return out;
}

/** Per-layout or root (card, layout) dominance. */
function prune(entries: Entry[], useProfile = false, checkBudget?: () => void,
  onPrune?: ExtractInput['onPrune']): Entry[] {
  if (entries.length <= 1) {
    if (onPrune) {
      const sample = { candidates: entries.length, unique: entries.length,
        dimensions: entries[0] ? (useProfile ? entries[0].profile! : entries[0].outcomes).length : 0 };
      onPrune(sample);
      onPrune({ ...sample, kept: entries.length, comparisons: 0 });
    }
    return entries;
  }
  const kept: Entry[] = [];
  const seen = new Set<string>();
  const unique: Entry[] = [];
  let scanned = 0;
  for (const entry of entries) {
    if (checkBudget && (++scanned & 255) === 0) checkBudget();
    const vector = useProfile ? entry.profile! : entry.outcomes;
    const signature = vector.join(',');
    if (seen.has(signature)) continue;
    seen.add(signature);
    unique.push(entry);
  }
  let comparisons = 0;
  onPrune?.({ candidates: entries.length, unique: unique.length,
    dimensions: unique[0] ? (useProfile ? unique[0].profile! : unique[0].outcomes).length : 0 });
  for (const entry of unique) {
    const vector = useProfile ? entry.profile! : entry.outcomes;
    const dominated = unique.some((other) => {
      if (checkBudget && (++comparisons & 4095) === 0) checkBudget();
      if (other === entry) return false;
      let everywhere = true;
      let strict = false;
      const otherVector = useProfile ? other.profile! : other.outcomes;
      for (let i = 0; i < vector.length; i++) {
        const mine = vector[i];
        const theirs = otherVector[i];
        if (mine < 0 || theirs < 0) continue;
        if (theirs < mine) {
          everywhere = false;
          break;
        }
        if (theirs > mine) strict = true;
      }
      return everywhere && strict;
    });
    if (!dominated) kept.push(entry);
  }
  onPrune?.({ candidates: entries.length, unique: unique.length,
    dimensions: unique[0] ? (useProfile ? unique[0].profile! : unique[0].outcomes).length : 0,
    kept: kept.length, comparisons });
  return kept;
}

function play(node: Node, seat: Seat, card: Card | null,
  runs?: readonly (readonly Card[])[]): Node {
  const run = card === null ? undefined : runs?.find((r) => r.includes(card));
  const hands = node.hands.map((h) => {
    if (h === null) return null;
    // A void discard is only possible where this seat really is out of cards.
    if (card === null) return h[seat] === 0 ? [...h] : null;
    const held = run ? run.find((c) => (h[seat] & (1 << c)) !== 0) : card;
    if (held === undefined || (h[seat] & (1 << held)) === 0) return null;
    const copy = [...h];
    copy[seat] &= ~(1 << held);
    return copy;
  });
  return {
    ...node,
    hands,
    trick: [...node.trick, card],
    played: card === null ? node.played : [...node.played, card],
  };
}

export function extractPlan(input: ExtractInput): ExtractResult {
  return runExtraction(input, false);
}

/** Numeric-only frontier for rational support; no Cartesian root materialisation. */
export function extractConditionalFactors(input: ExtractInput): ConditionalFactorResult {
  return runExtraction({ ...input, conditionalFrontier: true, coarseMemo: true }, true);
}

function runExtraction(input: ExtractInput, factoredRoot: false): ExtractResult;
function runExtraction(input: ExtractInput, factoredRoot: true): ConditionalFactorResult;
function runExtraction(input: ExtractInput, factoredRoot: boolean): ExtractResult | ConditionalFactorResult {
  if (input.tableRankRuns && (!input.trickFrontier || !input.coarseMemo || input.conditionalFrontier)) {
    throw new Error('table rank runs require coarse numeric trick-frontier search');
  }
  if (input.conditionalFrontier &&
      isDeclarer(seatAt(input.start.leader, input.start.trick.length))) {
    throw new Error('conditional profiles require a defensive root');
  }
  const n = input.layouts.length;
  const tableCard = (card: Card): Card =>
    input.tableRankRuns?.find((run) => run.includes(card))?.at(-1) ?? card;
  // The worker uses only (card, layout) numbers in this mode. A coarse memo
  // cannot supply replayable public-history keys, so retaining witnesses here
  // only wastes memory; the search work counter still enforces its budget.
  const countTricks = input.conditionalFrontier === true || input.trickFrontier === true;
  const valuesOnly = countTricks && input.coarseMemo === true;
  const memo = new Map<string, Entry[]>();
  let routeTables = 0;
  const startedAt = Date.now();
  const checkBudget = (): void => {
    const budget = input.budget;
    if (!budget) return;
    const reason = memo.size >= budget.maxMemoStates ? 'memo'
      : routeTables >= budget.maxWitnessNodes ? 'work'
      : Date.now() - startedAt >= budget.maxMillis ? 'time' : null;
    if (reason) throw new ExtractBudgetExceeded(reason, memo.size,
      routeTables, Date.now() - startedAt);
  };
  let startNode: Node;
  let rootCards: (Card | null)[] = [];
  let factors: ConditionalFactors['factors'] = [];

  const terminal = (node: Node, finalTricks: number): Entry[] => {
    const outcomes = new Int8Array(n).fill(-1);
    for (const i of aliveLayouts(node)) {
      outcomes[i] = countTricks ? finalTricks : Number(finalTricks >= input.target);
    }
    return [{ outcomes, witness: LEAF }];
  };

  const solve = (node: Node): Entry[] => {
    checkBudget();
    if (node.trick.length === 4) {
      const resolved = resolveTrick(node.leader, node.trick)!;
      const tricksNS = node.tricksNS + (resolved.nsTrick ? 1 : 0);
      const alive = node.hands.find((h) => h !== null)!;
      const lead = nextLead(resolved.winner, alive[NORTH], alive[SOUTH], node.entries);
      const tricks = [...node.tricks, { leader: node.leader, cards: [...node.trick] }];
      if (lead.stuck) return terminal(node, tricksNS);
      return solve({ ...node, leader: lead.leader, entries: lead.entries, trick: [], tricksNS, tricks });
    }

    const alive = node.hands.find((h) => h !== null);
    // Only settle once the trick is over: with cards still to come in this
    // trick, a side that has run out has not finished playing it yet.
    if (!alive || (node.trick.length === 0 && alive[NORTH] === 0 && alive[SOUTH] === 0)) {
      return terminal(node, node.tricksNS);
    }

    const key = input.coarseMemo ? stateKey(node) : viewKey(node);
    const cached = memo.get(key);
    if (cached) return cached;

    const seat = seatAt(node.leader, node.trick.length);
    let result: Entry[];

    if (isDeclarer(seat)) {
      const lead = node.trick.length === 0;
      const hand = alive[seat];
      if (!lead && hand === 0) {
        // A void declarer discards automatically; it is not a choice to record.
        result = solve(play(node, seat, null));
      } else {
        const actions: Action[] = [];
        for (const card of cardsOf(hand)) {
          actions.push({ fromNorth: seat === NORTH, card });
        }
        if (lead && seat === NORTH && alive[SOUTH] !== 0) {
          // North on lead may hand over to South for free.
          for (const card of cardsOf(alive[SOUTH])) actions.push({ fromNorth: false, card });
        }
        if (lead && seat === SOUTH && node.entries > 0 && alive[NORTH] !== 0) {
          for (const card of cardsOf(alive[NORTH])) actions.push({ fromNorth: true, card });
        }

        const all: Entry[] = [];
        for (const action of actions) {
          const handSeat = action.fromNorth ? NORTH : SOUTH;
          const child = play(node, handSeat, action.card);
          // Only a lead (or a hand-over lead) moves the lead; following does not.
          const next: Node = lead ? { ...child, leader: handSeat } : { ...child };
          for (const entry of solve(next)) {
            routeTables += 1; // candidate work count, also guards value-only search
            if (input.budget && (routeTables & 255) === 0) checkBudget();
            all.push({
              outcomes: entry.outcomes,
              witness: valuesOnly ? LEAF : { kind: 'decision', key, action, child: entry.witness },
            });
          }
        }
        result = prune(all, false, input.budget ? checkBudget : undefined, input.onPrune);
      }
    } else {
      const rootProfile = input.conditionalFrontier === true && node === startNode;
      // A void seat must still be given the null follow: without it, layouts
      // where that defender has run out simply vanish from the search.
      const cards = new Set<Card>();
      let anyVoid = false;
      for (const i of aliveLayouts(node)) {
        const h = node.hands[i]!;
        for (const c of cardsOf(h[seat])) cards.add(tableCard(c));
        if (h[seat] === 0) anyVoid = true;
      }
      const options: (Card | null)[] = [...cards];
      if (anyVoid) options.push(null);
      if (rootProfile) rootCards = [...options];

      const perCard = options.map((card) => solve(play(node, seat, card, input.tableRankRuns)));
      if (rootProfile && factoredRoot) {
        factors = options.map((card, i) => ({ card,
          outcomes: perCard[i].map((entry) => Int8Array.from(entry.outcomes)) }));
        // Only the numeric caller consumes this root; no route score, Plan or
        // min-vector is inferred by choosing one row from each factor.
        return [];
      }
      let combined: Entry[] = [{ outcomes: new Int8Array(n).fill(-1), witness: LEAF,
        profile: rootProfile ? new Int8Array(0) : undefined }];
      for (const childEntries of perCard) {
        const next: Entry[] = [];
        for (const base of combined) {
          for (const ce of childEntries) {
            const outcomes = new Int8Array(n);
            for (let i = 0; i < n; i++) {
              const a = base.outcomes[i];
              const b = ce.outcomes[i];
              if (a < 0) outcomes[i] = b;
              else if (b < 0) outcomes[i] = a;
              else outcomes[i] = Math.min(a, b);
            }
            routeTables += 1;
            if (input.budget && (routeTables & 255) === 0) checkBudget();
            // `branches()` collapses a single child, so the base may itself be a
            // decision or a leaf — it must not be dropped when merging.
            next.push({
              outcomes,
              witness: valuesOnly ? LEAF : branches([
                ...(base.witness.kind === 'branches'
                  ? base.witness.children
                  : base.witness.kind === 'leaf' ? [] : [base.witness]),
                ce.witness,
              ]),
              profile: rootProfile
                ? Int8Array.from([...(base.profile ?? []), ...ce.outcomes])
                : undefined,
            });
          }
        }
        combined = prune(next, rootProfile, input.budget ? checkBudget : undefined, input.onPrune);
        if (combined.length === 0) break;
      }
      result = combined;
    }

    memo.set(key, result);
    return result;
  };

  startNode = {
    hands: input.layouts.map((l) => [...l.hands]),
    leader: input.start.leader,
    trick: [...input.start.trick],
    tricksNS: input.start.tricksNS,
    entries: input.start.entries,
    played: [...input.start.played],
    tricks: input.start.tricks.map((t) => ({ leader: t.leader, cards: [...t.cards] })),
  };

  const frontier = solve(startNode);
  if (factoredRoot) return { factors, memoSize: memo.size, routeTables };
  let best = frontier[0];
  let bestScore = -Infinity;
  for (const entry of frontier) {
    let score = 0;
    for (let i = 0; i < n; i++) {
      if (entry.outcomes[i] >= (countTricks ? input.target : 1)) {
        score += input.layouts[i].weight;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  const route = valuesOnly ? new Map<string, Action>() : expand(best.witness);
  const planFromRoute = (actions: Map<string, Action>): Plan => ({
    lead(view) {
      if (input.coarseMemo) {
        throw new Error('coarse search route is not playable; use extractOptimalPlan');
      }
      const action = actions.get(keyOfView(view));
      if (!action) throw new Error(`extractor route lacks a lead decision for ${keyOfView(view)}`);
      return { fromNorth: action.fromNorth, card: action.card };
    },
    follow(view) {
      if (input.coarseMemo) {
        throw new Error('coarse search route is not playable; use extractOptimalPlan');
      }
      const action = actions.get(keyOfView(view));
      if (!action) throw new Error(`extractor route lacks a follow decision for ${keyOfView(view)}`);
      return action.card;
    },
  });
  const plan = planFromRoute(route);

  let frontiers: Map<string, Int8Array[]> | undefined;
  if (input.returnFrontiers) {
    frontiers = new Map();
    for (const [key, entries] of memo) {
      frontiers.set(key, entries.map((e) => Int8Array.from(e.outcomes)));
    }
  }

  return {
    plan,
    score: bestScore,
    reached: Array.from(best.outcomes, (o) => o >= (countTricks ? input.target : 1)),
    frontierSize: frontier.length,
    memoSize: memo.size,
    routeTables,
    routeSize: route.size,
    frontiers,
    outcomeFrontier: input.trickFrontier
      ? frontier.map((entry) => Int8Array.from(entry.outcomes)) : undefined,
    conditionalProfiles: input.conditionalFrontier
      ? frontier.map((entry) => ({
          cards: [...rootCards],
          outcomes: Int8Array.from(entry.profile!),
          plan: planFromRoute(valuesOnly ? route : expand(entry.witness)),
        }))
      : undefined,
  };
}

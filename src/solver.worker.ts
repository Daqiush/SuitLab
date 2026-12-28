/**
 * Solver worker endpoint.
 *
 * Exact solving is CPU-bound, so it runs off the main thread. The endpoint is
 * a plain function (`handleSolverRequest`) plus a thin `self.onmessage` hook,
 * which keeps it testable without a real Worker. Cancellation is enforced by
 * terminating the worker, so no cooperative checks are needed inside the
 * strategy frontier recursion.
 *
 * Solved problems stay in memory behind a `solverId`, so the warmed frontier
 * can answer "what is the exposed line's rate now?" during play without
 * re-solving from scratch on the main thread.
 */

import { generateProblem, problemFromHands, problemFromPayload, problemToPayload, type Problem } from './core/problem';
import { layoutWeights, type LineSolver, type LineState } from './core/line';
import { extractOptimalPlan } from './core/plan-recover';
import { ExtractBudgetExceeded, extractConditionalFactors, type ConditionalFactorResult,
  type ExtractInput } from './core/plan-extract';
import { bestDefensiveObservations, conditionalDefenceChoices, distinctConditionalObservations,
  preferNontrivialDefence } from './core/rational-support';
import { provenTrivialDefence, type ProofBudget } from './core/triviality';
import { DoubleDummySolver, EAST, NORTH, SOUTH, WEST, type Hands, type Seat } from './core/dd';
import { defenderEquivalenceClasses, distinctEqualValueObservations } from './core/equivalence';
import { GameHost } from './core/game-host';
import { mulberry32 } from './core/rng';
import { cardsOf, type Card } from './core/cards';
import { leadFromHand } from './core/rules';
import type {
  ManualSolveInput,
  MeasureLineInput,
  OptimalRouteInput,
  RationalSupportInput,
  ProblemPayload,
  SolverRequest,
  SolverResponse,
} from './core/solver-protocol';

/** A solved deal: the warmed solver plus its cloneable payload. */
export interface SolvedDeal {
  solver: LineSolver;
  payload: ProblemPayload;
}

export interface SolverWorkerDeps {
  solveManual(input: ManualSolveInput): SolvedDeal | null;
  generateRandom(seed: number): SolvedDeal | null;
}

function dealOf(problem: Problem | null): SolvedDeal | null {
  if (!problem || !problem.line) return null;
  return { solver: problem.line, payload: problemToPayload(problem) };
}

export function defaultSolverDeps(): SolverWorkerDeps {
  return {
    solveManual: (input) =>
      dealOf(
        problemFromHands(
          input.north,
          input.south,
          input.northEntries,
          input.openingLeader,
          input.target,
        ),
      ),
    generateRandom: (seed) => dealOf(generateProblem(mulberry32(seed))),
  };
}

/** Solved problems kept warm in the worker, keyed by the id handed to the UI. */
export interface SolverRegistry {
  store(solver: LineSolver, payload: ProblemPayload): number;
  measure(input: MeasureLineInput): number;
  /** Defender equivalence classes, computed on first request and cached. */
  classes(solverId: number): [Card, Card[]][];
  /** The deal's engine, hosted here so the UI never solves on its own thread. */
  host(solverId: number): GameHost;
  /**
   * Solve the verified optimal route for the layouts still possible and return
   * its per-layout outcome, aligned to `input.possible`.
   */
  optimalRoute(input: OptimalRouteInput): {
    reached: boolean[];
    complete: boolean;
    action: { fromNorth: boolean; card: Card };
    forcedReached?: boolean[];
    bestRate: number;
    playedRate: number;
  };
  rationalSupport(input: RationalSupportInput): { allowed: (Card | null)[][];
    recommended: (Card | null)[]; branches: (Card | null)[];
    trivial?: (Card | null)[];
    declarerSuccessRate: number; complete: boolean };
}

export function createSolverRegistry(options: {
  conditionalBudget?: NonNullable<ExtractInput['budget']>;
  trivialityBudget?: ProofBudget;
} = {}): SolverRegistry {
  const solvers = new Map<
    number,
    {
      solver: LineSolver;
      payload: ProblemPayload;
      classes: [Card, Card[]][] | null;
      host: GameHost | null;
    }
  >();
  let nextId = 1;

  return {
    store(solver, payload) {
      const id = nextId++;
      solvers.set(id, { solver, payload, classes: null, host: null });
      return id;
    },
    host(solverId) {
      const entry = solvers.get(solverId);
      if (!entry) throw new Error(`unknown solverId: ${solverId}`);
      if (entry.host === null) {
        // The host keeps its own warmed solver: the engine wants the deal's
        // problem object, and the snapshot restore is cheap compared to a solve.
        entry.host = new GameHost(problemFromPayload(entry.payload));
      }
      return entry.host;
    },
    optimalRoute(input) {
      const entry = solvers.get(input.solverId);
      if (!entry) throw new Error(`unknown solverId: ${input.solverId}`);
      const weights = layoutWeights(entry.payload.north, entry.payload.south, entry.payload.layouts);
      const layouts = input.possible.map((index: number) => {
        const layout = entry.payload.layouts[index];
        return {
          hands: [
            input.south,
            layout[WEST] & ~input.westPlayed,
            input.north,
            layout[EAST] & ~input.eastPlayed,
          ],
          weight: weights[index],
        };
      });
      const result = extractOptimalPlan({
        layouts,
        start: {
          leader: input.leader,
          trick: input.trick,
          tricksNS: input.tricksNS,
          entries: input.entries,
          played: input.played,
          tricks: input.tricks,
        },
        target: entry.payload.target,
      });
      // The route's own move at the requested node: the caller passes the
      // PRE-play state, so this is the move the player is being judged against.
      const seat = ((input.leader + input.trick.length) % 4) as Seat;
      const view = {
        leader: input.leader,
        trick: input.trick,
        tricksNS: input.tricksNS,
        north: input.north,
        south: input.south,
        entries: input.entries,
        played: input.played,
        tricks: input.tricks,
      };
      const action =
        input.trick.length === 0
          ? result.plan.lead(view, input.leader)
          : { fromNorth: seat === NORTH, card: result.plan.follow(view, seat)! };
      // If the player deviated, also solve the route *forced* by that card from
      // the post-card position: comparing these two per-layout outcomes is what
      // decides whether the deal betrays, without any double-dummy shortcut.
      let forcedReached: boolean[] | undefined;
      let forcedScore = result.score;
      const played = input.playedCard;
      if (played && (played.card !== action.card || played.fromNorth !== action.fromNorth)) {
        const handSeat = played.fromNorth ? NORTH : SOUTH;
        const lead = input.trick.length === 0
          ? leadFromHand(input.leader, handSeat, input.entries)
          : { leader: input.leader, entries: input.entries };
        const forcedLayouts = layouts.map((layout) => {
          const hands = [...layout.hands];
          hands[handSeat] &= ~(1 << played.card);
          return { hands, weight: layout.weight };
        });
        const forced = extractOptimalPlan({
          layouts: forcedLayouts,
          start: {
            leader: lead.leader,
            trick: [...input.trick, played.card],
            tricksNS: input.tricksNS,
            entries: lead.entries,
            played: [...input.played, played.card],
            tricks: input.tricks,
          },
          target: entry.payload.target,
        });
        forcedReached = forced.reached;
        forcedScore = forced.score;
      }
      return {
        reached: result.reached,
        complete: result.complete,
        action,
        forcedReached,
        bestRate: result.score,
        // The player's own route when they deviated; otherwise the same route.
        playedRate: forcedReached ? forcedScore : result.score,
      };
    },
    rationalSupport(input) {
      const entry = solvers.get(input.solverId);
      if (!entry) throw new Error(`unknown solverId: ${input.solverId}`);
      const seat = ((input.leader + input.trick.length) % 4) as Seat;
      if (seat !== WEST && seat !== EAST) throw new Error('rational support requires a defensive turn');
      if (input.possible.length === 0) return {
        allowed: [], recommended: [], branches: [], declarerSuccessRate: 0, complete: true,
      };
      const weights = layoutWeights(entry.payload.north, entry.payload.south, entry.payload.layouts);
      const layouts = input.possible.map((index) => {
        const layout = entry.payload.layouts[index];
        if (!layout) throw new Error(`unknown layout: ${index}`);
        return { hands: [input.south, layout[WEST] & ~input.westPlayed,
          input.north, layout[EAST] & ~input.eastPlayed] as Hands, weight: weights[index] };
      });
      const start = { leader: input.leader, trick: input.trick, tricksNS: input.tricksNS,
        entries: input.entries, played: input.played, tricks: input.tricks };
      // Classes/representatives are fixed BEFORE educational priority. A class
      // is postponed only if EVERY raw member proves over legality-only L.
      const prioritise = (
        branches: (Card | null)[], actions: (Card | null)[],
        global: { cards: (Card | null)[]; declarerSuccessRate: number },
        choose: (eligible: (Card | null)[]) => typeof global,
        equivalent: (a: Card | null, b: Card | null) => boolean,
        complete = true,
      ) => {
        const proved = provenTrivialDefence(entry.payload.layouts,
          input, actions, options.trivialityBudget).cards;
        const representative = new Map(actions.map(card => {
          const rep = branches.find(other => equivalent(card, other));
          if (rep === undefined) throw new Error('defensive class lacks a representative');
          return [card, rep] as const;
        }));
        const trivial = branches.filter(rep => actions.filter(card => representative.get(card) === rep)
          .every(card => proved.includes(card)));
        const ordinary = actions.filter(card => !trivial.includes(representative.get(card)!));
        const choice = preferNontrivialDefence(global, ordinary.length ? choose(ordinary) : undefined,
          input.aim ?? 'betray');
        // Keep rational admissibility separate from training feasibility. A
        // correct declarer must not be sent down a known losing observation.
        // In fallback mode DD failure proves cooperation impossible, but DD
        // success in every layout does NOT prove a common winning policy.
        const feasible = branches.filter(rep => actions.some(card => {
          if (representative.get(card) !== rep) return false;
          const rate = choose([card]).declarerSuccessRate;
          return input.aim === 'cooperate' ? rate > 1e-12 : !complete || rate < 1 - 1e-12;
        }));
        const explored = feasible.length ? feasible : branches;
        return { branches: explored, trivial: trivial.filter(card => explored.includes(card)),
          recommended: [...new Set(choice.cards.map(card => representative.get(card)!))],
          declarerSuccessRate: choice.declarerSuccessRate };
      };
      let result: ConditionalFactorResult;
      try {
        result = extractConditionalFactors({ layouts, start, target: entry.payload.target,
          budget: options.conditionalBudget ??
            { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 1_000 },
        });
      } catch (error) {
        if (!(error instanceof ExtractBudgetExceeded)) throw error;
        // An incomplete route basis cannot rule out a legal defensive card.
        const allowed: (Card | null)[][] = layouts.map((layout) => {
          const legal = cardsOf(layout.hands[seat]);
          return legal.length === 0 ? [null] : legal;
        });
        // Keep the fallback search off the UI thread too. This is a heuristic
        // over legal layouts, not a claim that rational route coverage exists.
        const solver = new DoubleDummySolver();
        const actions = [...new Set(allowed.flat())];
        const scores = actions.map((card) => {
          let mass = 0;
          let successes = 0;
          let tricks = 0;
          for (let slot = 0; slot < layouts.length; slot++) {
            if (!allowed[slot].includes(card)) continue;
            const layout = layouts[slot];
            const hands = [...layout.hands] as Hands;
            if (card !== null) hands[seat] &= ~(1 << card);
            const total = input.tricksNS + solver.solve({ hands,
              leader: input.leader, trick: [...input.trick, card],
              northEntries: input.entries }).tricks;
            mass += layout.weight;
            successes += layout.weight * Number(total >= entry.payload.target);
            tricks += layout.weight * total;
          }
          return { card, success: successes / mass, tricks: tricks / mass };
        });
        const choose = (eligible: (Card | null)[]) => {
          const selected = scores.filter(score => eligible.includes(score.card));
          const bestSuccess = input.aim === 'cooperate'
            ? Math.max(...selected.map((score) => score.success))
            : Math.min(...selected.map((score) => score.success));
          const tiedTricks = selected.filter((score) =>
            Math.abs(score.success - bestSuccess) <= 1e-12).map((score) => score.tricks);
          const bestTricks = input.aim === 'cooperate'
            ? Math.max(...tiedTricks) : Math.min(...tiedTricks);
          const preferred = selected.filter((score) =>
            Math.abs(score.success - bestSuccess) <= 1e-12 &&
            Math.abs(score.tricks - bestTricks) <= 1e-12).map((score) => score.card);
          return { cards: preferred, declarerSuccessRate: bestSuccess };
        };
        const global = choose(actions);
        const preferred = global.cards;
        // Without a complete route basis none of the other legal observations
        // has been ruled out. Keep the heuristic first for the initial deal,
        // and expose the others to the branch explorer.
        const liveHands = layouts.map((layout) => layout.hands);
        const branches = distinctEqualValueObservations(liveHands, seat,
          [...preferred, ...actions.filter((card) => !preferred.includes(card))], allowed);
        return { allowed, ...prioritise(branches, actions, global, choose,
          (a, b) => distinctEqualValueObservations(liveHands, seat, [a, b], allowed).length === 1, false),
          complete: false };
      }
      const positions = new Map(input.possible.map((index, slot) => [index, {
        hands: layouts[slot].hands, ...start, target: entry.payload.target,
      }]));
      const choices = conditionalDefenceChoices(input.possible, seat, positions,
        input.possible, result, true);
      const choice = bestDefensiveObservations(input.possible,
        layouts.map((layout) => layout.weight), choices, result,
        entry.payload.target, input.aim);
      const liveHands = layouts.map((layout) => layout.hands);
      const profiles = result;
      const allowedByLayout = input.possible.map((index) => [...choices.get(index)!]);
      const rationalCards = [...new Set(input.possible.flatMap((index) => choices.get(index)!))];
      // Named-card runs need no table lookup. Load the provisional x groups
      // only when at least two lower cards could actually merge.
      const xClasses = rationalCards.filter((card) => card !== null && card < 8).length > 1
        ? new Map<Card, Card[]>(this.classes(input.solverId)) : undefined;
      const branches = distinctConditionalObservations(liveHands, profiles,
          [...choice.cards, ...rationalCards.filter((card) => !choice.cards.includes(card))],
          allowedByLayout, seat, xClasses);
      return { allowed: allowedByLayout,
        ...prioritise(branches, rationalCards, choice,
          eligible => bestDefensiveObservations(input.possible, layouts.map(l => l.weight), choices,
            result, entry.payload.target, input.aim, eligible),
          (a, b) => distinctConditionalObservations(liveHands, profiles, [a, b],
            allowedByLayout, seat, xClasses).length === 1),
        complete: true };
    },
    measure(input) {      const entry = solvers.get(input.solverId);
      if (!entry) throw new Error(`unknown solverId: ${input.solverId}`);
      // Denominator is every layout; ruled-out branches just keep playing
      // optimally because the forced cards do not match there.
      return entry.solver.rateAlongPath(input.steps);
    },
    classes(solverId) {
      const entry = solvers.get(solverId);
      if (!entry) throw new Error(`unknown solverId: ${solverId}`);
      if (entry.classes !== null) return entry.classes;
      const { payload } = entry;
      const targets = [payload.target - 1, payload.target, payload.target + 1].filter(
        (value) => value >= 1 && value <= payload.roundLimit,
      );
      const state: LineState = {
        south: payload.south,
        north: payload.north,
        westPlayed: 0,
        eastPlayed: 0,
        leader: payload.openingLeader,
        trick: [],
        entries: payload.northEntries,
        tricksNS: 0,
        tricksPlayed: 0,
      };
      const weights = layoutWeights(payload.north, payload.south, payload.layouts);
      const ids = defenderEquivalenceClasses(payload.layouts, weights, state, { targets });
      entry.classes = [...ids.entries()].map(([card, id]) => [
        card,
        id.split(',').map((value) => Number(value)),
      ]);
      return entry.classes;
    },
  };
}

export function handleSolverRequest(
  request: SolverRequest,
  deps: SolverWorkerDeps = defaultSolverDeps(),
  registry: SolverRegistry = createSolverRegistry(),
): SolverResponse {
  try {
    switch (request.type) {
      case 'solve-manual': {
        const deal = deps.solveManual(request.input);
        return {
          type: 'completed',
          requestId: request.requestId,
          solverId: deal ? registry.store(deal.solver, deal.payload) : 0,
          problem: deal ? deal.payload : null,
        };
      }
      case 'generate-random': {
        const deal = deps.generateRandom(request.seed);
        return {
          type: 'completed',
          requestId: request.requestId,
          solverId: deal ? registry.store(deal.solver, deal.payload) : 0,
          problem: deal ? deal.payload : null,
        };
      }
      case 'measure-line':
        return {
          type: 'line-rate',
          requestId: request.requestId,
          rate: registry.measure(request.input),
        };
      case 'optimal-route':
        return {
          type: 'optimal-route',
          requestId: request.requestId,
          ...registry.optimalRoute(request.input),
        };
      case 'rational-support':
        return {
          type: 'rational-support',
          requestId: request.requestId,
          ...registry.rationalSupport(request.input),
        };
      case 'defender-classes':
        return {
          type: 'defender-classes',
          requestId: request.requestId,
          classes: registry.classes(request.solverId),
        };
      case 'game-view':
        return {
          type: 'game-view',
          requestId: request.requestId,
          view: registry.host(request.solverId).view(),
        };
      case 'game-command':
        return {
          type: 'game-view',
          requestId: request.requestId,
          view: registry.host(request.solverId).command(request.command),
        };
      case 'cancel':
        return { type: 'cancelled', requestId: request.requestId };
      default:
        return {
          type: 'failed',
          requestId: (request as { requestId: number }).requestId,
          error: `unsupported request: ${String((request as { type?: unknown }).type)}`,
        };
    }
  } catch (error) {
    return {
      type: 'failed',
      requestId: (request as { requestId: number }).requestId,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Wire the endpoint to a dedicated worker scope (skipped in tests/Node). */
const scope = globalThis as unknown as {
  postMessage?: (message: unknown) => void;
  onmessage?: ((event: { data: SolverRequest }) => void) | null;
  document?: unknown;
};

if (typeof scope.postMessage === 'function' && scope.document === undefined) {
  const post = scope.postMessage.bind(scope);
  const registry = createSolverRegistry();
  scope.onmessage = (event) => {
    post(handleSolverRequest(event.data, defaultSolverDeps(), registry));
  };
}

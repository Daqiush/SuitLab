import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { DoubleDummySolver, NORTH, SOUTH, type Hands } from '../src/core/dd';
import { Game } from '../src/core/game';
import { LineSolver, layoutWeights } from '../src/core/line';
import { coarseStateKeyOf, extractPlan } from '../src/core/plan-extract';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { problemFromHands, problemToPayload, type Problem } from '../src/core/problem';
import { highestOf, lowestOf, routeValue, type Plan } from '../src/core/route-value';
import { createSolverRegistry } from '../src/solver.worker';

const Q = 10;
const K = 11;
const A = 12;
const hands: Hands = [hand('A2'), hand('76543'), hand('QJT9'), hand('K8')];
const start = { leader: SOUTH, trick: [], tricksNS: 0, entries: 1,
  played: [], tricks: [] };

// Deliberately spend the entry on Q. When East ducks with 8, South preserves
// A with 2; the second round is J-K-A. South is now void with no entry left.
const queenFirst: Plan = {
  lead(view, leader) {
    if (view.played.length === 0) return { fromNorth: true, card: Q };
    return { fromNorth: leader === NORTH,
      card: highestOf(leader === NORTH ? view.north : view.south) };
  },
  follow(view, seat) {
    const mask = seat === NORTH ? view.north : view.south;
    return seat === SOUTH && (mask & (1 << A)) && view.trick.includes(K)
      ? A : lowestOf(mask);
  },
};

const knownDeal = (entries: number, target = 4): Problem => {
  const layouts = [hands];
  const line = new LineSolver(layouts, layoutWeights(hands[NORTH], hands[SOUTH], layouts),
    target, entries, 'low', SOUTH);
  return { north: hands[NORTH], south: hands[SOUTH], layouts, line,
    northEntries: entries, openingLeader: SOUTH, roundLimit: 4,
    target, targetKind: 'push', successRate: line.probability(), layoutCount: 1,
    ddValues: [new DoubleDummySolver(Infinity).solveValue({ hands, leader: SOUTH, northEntries: entries })] };
};

describe('finite North entries across route search, replay and the worker', () => {
  it('spends the entry before replaying the first North card, so Q first takes only two tricks', () => {
    const replay = routeValue(hands, queenFirst, { leader: SOUTH, target: 4, northEntries: 1 });
    expect(replay).toEqual({ tricks: 2, reached: false });
  });

  it('stores the Q child at zero entries with the exact two-trick value', () => {
    const result = extractPlan({ layouts: [{ hands, weight: 1 }], start, target: 4,
      coarseMemo: true, trickFrontier: true, returnFrontiers: true });
    const afterQ = [...hands];
    afterQ[NORTH] &= ~(1 << Q);
    const key = coarseStateKeyOf([afterQ], NORTH, [Q], 0, 0);
    expect(result.frontiers!.get(key)?.map(row => row[0])).toEqual([2]);
  });

  it('rejects a plan that asks for North with no entry', () => {
    expect(() => routeValue(hands, queenFirst,
      { leader: SOUTH, target: 4, northEntries: 0 })).toThrow(/entry/i);
  });

  it('does not charge an entry when North was already on lead', () => {
    expect(routeValue(hands, queenFirst, { leader: NORTH, target: 4, northEntries: 1 }))
      .toEqual({ tricks: 4, reached: true });
  });

  it('does not charge an entry when North follows to a South lead', () => {
    const problem = knownDeal(1, 3);
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const answer = registry.optimalRoute({ solverId, possible: [0],
      north: hands[NORTH], south: hand('A'), westPlayed: hand('3'), eastPlayed: 0,
      leader: SOUTH, trick: [0, 1], tricksNS: 0, entries: 1, played: [0, 1], tricks: [],
      playedCard: { fromNorth: true, card: Q } });
    expect(answer.action).not.toEqual({ fromNorth: true, card: Q });
    expect(answer.forcedReached).toEqual([true]);
  });

  it.each([1, 2, Infinity])('matches the actual game state after a forced handover with %s entries', (entries) => {
    const problem = knownDeal(entries);
    const game = new Game(problem);
    game.dynamicDefence = true;
    game.routeAuthoritative = true;
    const before = game.routeInput();
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));
    const answer = registry.optimalRoute({ ...before, solverId,
      playedCard: { fromNorth: true, card: Q } });
    expect(answer.action).not.toEqual({ fromNorth: true, card: Q });

    game.play(true, Q);
    const after = game.routeInput();
    expect(after.entries).toBe(entries - 1);
    const remaining: Hands = [after.south, hands[1], after.north, hands[3]];
    const exact = new DoubleDummySolver(Infinity).solveValue({ hands: remaining,
      leader: after.leader, trick: after.trick, northEntries: after.entries });
    expect(exact).toBe(entries === 1 ? 2 : 4);
    expect(answer.forcedReached).toEqual([exact >= 4]);
    expect(answer.playedRate > 0).toBe(exact >= 4);

    const recovered = extractOptimalPlan({ layouts: [{ hands: remaining, weight: 1 }], target: 4,
      start: { ...start, leader: after.leader, trick: after.trick,
        entries: after.entries, played: after.played, tricks: after.tricks } });
    expect(routeValue(remaining, recovered.plan, { target: 4,
      from: { hands: remaining, leader: after.leader, trick: after.trick,
        tricksNS: 0, entries: after.entries, played: after.played, tricks: after.tricks } }).reached)
      .toBe(exact >= 4);
  });

  it.each([1, 2])('recovers and strictly replays all 64 KQJ84|T2 layouts with %s entries', (entries) => {
    const problem = problemFromHands(hand('KQJ84'), hand('T2'), entries, SOUTH, 4)!;
    expect(problem).not.toBeNull();
    const weights = layoutWeights(problem.north, problem.south, problem.layouts);
    const result = extractOptimalPlan({
      layouts: problem.layouts.map((hands, i) => ({ hands, weight: weights[i] })),
      target: 4, start: { ...start, entries } });
    expect(result.complete).toBe(true);
    expect(result.score / weights.reduce((sum, weight) => sum + weight, 0))
      .toBeCloseTo(problem.successRate, 12);
    problem.layouts.forEach((layout, i) => {
      expect(routeValue(layout, result.plan, { target: 4, leader: SOUTH, northEntries: entries }).reached,
        `layout ${i}`).toBe(result.reached[i]);
    });
  }, 30_000);
});

import { describe, expect, it } from 'vitest';
import { cardsOf, hand } from '../src/core/cards';
import { SOUTH, WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { opponentLayouts, type Problem } from '../src/core/problem';

function game(): Game {
  const north = hand('A2'), south = hand('KQ3');
  const layouts = opponentLayouts(north, south);
  const problem: Problem = { north, south, layouts, northEntries: 2, openingLeader: SOUTH,
    roundLimit: 3, target: 2, targetKind: 'safe', successRate: 1,
    layoutCount: layouts.length, ddValues: [] };
  const result = new Game(problem);
  result.routeAuthoritative = true;
  result.dynamicDefence = true;
  return result;
}
function reply(g: Game, trivial: number[], recommended = [4, 5, 6]): number | null {
  g.play(false, 1);
  const input = g.rationalInput();
  g.applySuggestedDefence({ instanceId: input.instanceId, version: input.version, indices: input.possible,
    allowed: input.possible.map(i => {
      const cards = cardsOf(g.problem.layouts[i][WEST]);
      return cards.length ? cards : [null];
    }), branches: [4, 5, 6], recommended, trivial, declarerSuccessRate: 1, complete: true });
  return g.trick[1];
}

describe('trivial reactions are last without renumbering branches', () => {
  it('starts with ordinary recommendations and still visits every postponed alternative', () => {
    const g = game();
    const visits = [reply(g, [4])];
    for (let n = 0; n < 2; n++) {
      expect(g.nextBranch()).toBe(true);
      visits.push(reply(g, [4]));
    }
    expect(visits.slice(0, 2)).not.toContain(4);
    expect(visits[2]).toBe(4);
    expect(new Set(visits)).toEqual(new Set([4, 5, 6]));
    expect(g.nextBranch()).toBe(false);
  });

  it('keeps the same saved observation when an unproved class becomes proved on replay', () => {
    const g = game();
    const first = reply(g, []);
    const plan = [...g.branchPlan];
    g.restart(plan);
    expect(reply(g, [first!])).toBe(first);
    expect(g.branchPlan).toEqual(plan);
    expect(g.undoCard()).toBe(true);
    expect(reply(g, [first!])).toBe(first);
  });

  it('does not replace the only goal-feasible recommendation with a nontrivial branch', () => {
    expect(reply(game(), [4], [4])).toBe(4);
  });

  it('explores a later ordinary reaction before an earlier trivial one, preserving all combinations', () => {
    const g = game();
    // Exercise the branch scheduler independently of defensive search. Options
    // retain their shuffled indices; only the saved alternative priority varies.
    const pick = (g as unknown as { pickTie(options: number[], preferred: number[], trivial: number[]): number })
      .pickTie.bind(g);
    const visited: string[] = [];
    for (let n = 0; n < 5; n++) {
      const a = pick([4, 5], [4], [5]);
      const b = pick([6, 7], [6], []);
      visited.push(`${a},${b}`);
      if (!g.nextBranch()) break;
    }
    expect(visited.slice(0, 2)).toEqual(['4,6', '4,7']);
    expect(new Set(visited)).toEqual(new Set(['4,6', '4,7', '5,6', '5,7']));
    expect(visited).toHaveLength(4);
  });
});

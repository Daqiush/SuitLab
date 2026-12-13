import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { opponentLayouts, type Problem } from '../src/core/problem';

function deal(): Problem {
  const north = hand('A2');
  const south = hand('KQ3');
  const layouts = opponentLayouts(north, south);
  return { north, south, layouts, northEntries: 2, openingLeader: SOUTH,
    roundLimit: 3, target: 2, targetKind: 'safe', successRate: 1,
    layoutCount: layouts.length, ddValues: [] };
}

describe('next defensive branch', () => {
  it('changes the earliest available defensive tie before later ties', () => {
    const game = new Game(deal());
    const encountered: number[][] = [[0, 0]];
    game.branchPlan = [0, 0];
    game.branchChoices = [2, 2];

    for (let n = 0; n < 3; n++) {
      expect(game.nextBranch()).toBe(true);
      const prefix = [...game.branchPlan];
      if (n === 0) expect(prefix).toEqual([1]);
      // Replay fills unspecified later ties with their first deterministic choice.
      const full = [...prefix, ...Array(2 - prefix.length).fill(0)];
      encountered.push(full);
      game.branchPlan = full;
      game.branchChoices = [2, 2];
      if (n === 1) expect(game.hasMoreBranches()).toBe(true);
    }
    expect(new Set(encountered.map((plan) => plan.join(',')))).toEqual(
      new Set(['0,0', '1,0', '0,1', '1,1']),
    );
    expect(game.nextBranch()).toBe(false);
  });

  it('shuffles alternatives at the same early tie reproducibly', () => {
    const game = new Game(deal());
    game.branchPlan = [0, 0];
    game.branchChoices = [3, 2];
    expect(game.nextBranch()).toBe(true);
    expect(game.branchPlan).toEqual([2]);
  });

  it('repeats the branch order for the same deal', () => {
    const first = new Game(deal());
    const second = new Game(deal());
    for (const game of [first, second]) {
      game.branchPlan = [0, 0];
      game.branchChoices = [2, 2];
      expect(game.nextBranch()).toBe(true);
    }
    expect(first.branchPlan).toEqual(second.branchPlan);
  });

  it('cannot vary a forced first card, but still varies a later tie', () => {
    const game = new Game(deal());
    game.branchPlan = [0, 0];
    game.branchChoices = [1, 2];
    expect(game.nextBranch()).toBe(true);
    expect(game.branchPlan).toEqual([0, 1]);
  });

  it('visits every combination when unspecified later choices prefer a nonzero index', () => {
    const game = new Game(deal());
    let actual = [1, 1];
    const visited: string[] = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      visited.push(actual.join(','));
      game.branchPlan = actual;
      game.branchChoices = [2, 2];
      if (!game.nextBranch()) break;
      // A preferred card need not be slot zero after the per-node shuffle.
      actual = [...game.branchPlan, ...Array(2 - game.branchPlan.length).fill(1)];
    }
    expect(visited).toHaveLength(4);
    expect(new Set(visited)).toEqual(new Set(['0,0', '0,1', '1,0', '1,1']));
  });

  it.each([
    { counts: [2, 3, 2], defaults: [1, 2, 1] },
    { counts: [3, 2, 2], defaults: [2, 1, 0] },
  ])('exhausts a deeper discovered branch tree with $counts choices', ({ counts, defaults }) => {
    const game = new Game(deal());
    const expected = counts.reduce<number[][]>((prefixes, count) =>
      prefixes.flatMap(prefix => Array.from({ length: count }, (_, i) => [...prefix, i])), [[]]);
    const visited: string[] = [];
    let actual = [...defaults];
    for (let attempt = 0; attempt <= expected.length; attempt++) {
      visited.push(actual.join(','));
      game.branchPlan = actual;
      game.branchChoices = [...counts];
      if (!game.nextBranch()) break;
      actual = [...game.branchPlan, ...defaults.slice(game.branchPlan.length)];
    }
    expect(visited).toHaveLength(expected.length);
    expect(new Set(visited)).toEqual(new Set(expected.map(plan => plan.join(','))));
    expect(game.hasMoreBranches()).toBe(false);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { Game } from '../src/core/game';
import { Problem, generateProblem, opponentLayouts } from '../src/core/problem';

beforeAll(() => {
  // Keep tie-branching deterministic inside tests.
  Game.randomiseTiesByDefault = false;
});

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('game engine', () => {
  it('succeeds when North/South always play an optimal card', () => {
    const rng = seededRng(2026);
    const problem = generateProblem(rng);
    const game = new Game(problem);

    for (let step = 0; step < 30 && game.status === 'playing'; step++) {
      const options = game.options();
      expect(options.length).toBeGreaterThan(0);
      const best = options.filter((o) => o.optimal);
      const chosen = best[Math.floor(rng() * best.length)];
      game.play(chosen.fromNorth, chosen.card);
      if (game.awaitingClear) game.clearTrick();
    }

    expect(game.status).toBe('success');
    expect(game.tricksNS).toBeGreaterThanOrEqual(problem.target);
  });

  it('refutes a deliberately suboptimal card', () => {
    const rng = seededRng(11);
    let refuted = false;

    for (let attempt = 0; attempt < 12 && !refuted; attempt++) {
      const game = new Game(generateProblem(rng));
      if (game.status !== 'playing') continue;
      const options = game.options();
      const bad = options.find((o) => !o.optimal);
      if (!bad) continue;
      game.play(bad.fromNorth, bad.card);
      // The slip is recorded by the metric, which the UI measures in the worker;
      // here we run the same routine directly.
      game.applyMeasuredRate(game.measureRate());
      expect(game.deviation).not.toBeNull();
      expect(game.status).toBe('playing');
      for (let step = 0; step < 20 && game.status === 'playing'; step++) {
        const next = game.options();
        if (next.length === 0) break;
        game.play(next[0].fromNorth, next[0].card);
        if (game.awaitingClear) game.clearTrick();
      }
      expect(game.status).toBe('failed');
      refuted = true;
    }

    expect(refuted).toBe(true);
  });

  it('charges a North entry when North is asked to lead after South wins', () => {
    const north = hand('A2');
    const south = hand('KQ3');
    const layouts = opponentLayouts(north, south);
    const problem: Problem = {
      north,
      south,
      northEntries: 2,
      openingLeader: 0 as const,
      roundLimit: 2,
      target: 2,
      targetKind: 'safe',
      successRate: 1,
      layoutCount: layouts.length,
      layouts,
      ddValues: [],
    };

    const game = new Game(problem);
    game.play(false, 11); // South's king (card index 11) wins the first trick
    expect(game.currentSeat).toBe(2); // North still has to follow
    const follow = game.options()[0];
    game.play(follow.fromNorth, follow.card);
    if (game.awaitingClear) game.clearTrick();

    expect(game.canLeadFromNorth).toBe(true);
    const before = game.northEntries;
    const entry = game.options().find((o) => o.entryLead);
    expect(entry).toBeTruthy();
    game.play(true, entry!.card);
    expect(game.northEntries).toBe(before - 1);
  });

  it('never exposes more layouts than the deal allows', () => {
    const rng = seededRng(77);
    const problem = generateProblem(rng);
    const game = new Game(problem);
    expect(game.possible.length).toBe(problem.layouts.length);
    expect(game.possible.length).toBe(problem.layoutCount);
  });

  it('wins every optimal line across several different deals', () => {
    const rng = seededRng(31415);
    for (let deal = 0; deal < 6; deal++) {
      const problem = generateProblem(rng);
      const game = new Game(problem);
      for (let step = 0; step < 30 && game.status === 'playing'; step++) {
        const options = game.options();
        const best = options.filter((o) => o.optimal);
        expect(best.length).toBeGreaterThan(0);
        game.play(best[0].fromNorth, best[0].card);
        if (game.awaitingClear) game.clearTrick();
      }
      expect(game.status).toBe('success');
    }
  });
});

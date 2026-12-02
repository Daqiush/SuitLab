import { describe, expect, it } from 'vitest';
import { cardsOf, hand } from '../src/core/cards';
import { WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands } from '../src/core/problem';

describe('a defensive decision with frozen rational support', () => {
  const deal = () => {
    const problem = problemFromHands(hand('AT98'), hand('K432'), Infinity, 0, 3);
    if (!problem) throw new Error('expected deal');
    const game = new Game(problem);
    game.routeAuthoritative = true;
    game.dynamicDefence = true;
    return game;
  };

  it('waits before defence, excludes an irrational but legal layout, and restores it on undo', () => {
    const game = deal();
    game.play(false, 11); // South K, West to play.
    expect(game.currentSeat).toBe(WEST);
    expect(game.trick).toEqual([11]);
    const input = game.rationalInput();
    const excluded = input.possible.find((index) => {
      const west = game.problem.layouts[index][WEST];
      return (west & (1 << 3)) !== 0 && cardsOf(west).length > 1;
    });
    if (excluded === undefined) throw new Error('missing test layout');
    const allowed = input.possible.map((index) => {
      const legal = cardsOf(game.problem.layouts[index][WEST]);
      if (legal.length === 0) return [null];
      return index === excluded ? legal.filter((card) => card !== 3) : legal;
    });
    const ledgerBeforeObservation = game.measureRate();
    expect(game.applyDefensiveObservation({
      instanceId: input.instanceId, version: input.version, indices: input.possible,
      allowed, complete: true, card: 3,
    })).toBe(true);
    expect(game.consistentLayouts()).toContain(excluded); // West could legally play 5.
    expect(game.rationalLayouts()).not.toContain(excluded); // But it was irrational there.
    expect(game.routeInput().possible).toEqual(game.rationalLayouts());
    expect(game.view().possibleLayouts).toBe(game.rationalLayouts().length);
    expect(game.measureRate()).toBe(ledgerBeforeObservation);
    expect(game.rationalEvents()).toHaveLength(1);
    expect(game.trick[1]).toBe(3);

    expect(game.undoCard()).toBe(true);
    expect(game.rationalLayouts()).toContain(excluded);
    expect(game.rationalEvents()).toHaveLength(0);
    expect(game.trick).toEqual([]);
  });

  it('rejects a stale defensive answer before changing the table', () => {
    const game = deal();
    game.play(false, 11);
    const input = game.rationalInput();
    const allowed = input.possible.map((index) => {
      const legal = cardsOf(game.problem.layouts[index][WEST]);
      return legal.length === 0 ? [null] : legal;
    });
    expect(game.applyDefensiveObservation({
      instanceId: input.instanceId, version: input.version - 1, indices: input.possible,
      allowed, complete: true, card: 3,
    })).toBe(false);
    expect(game.trick).toEqual([11]);
    expect(game.rationalEvents()).toHaveLength(0);
  });

  it('does not pin a layout from a fixed route when dynamic defence is enabled', () => {
    const game = deal();
    const indices = game.rationalLayouts();
    expect(game.applyRouteAnswer({
      instanceId: game.instanceId, version: game.routeVersion,
      route: { fromNorth: false, card: 0 },
      played: { fromNorth: false, card: 11 },
      reached: indices.map((_, slot) => slot === 0),
      forcedReached: indices.map(() => false),
      bestRate: 0.5, playedRate: 0.25, indices,
    })).toBe(true);
    expect(game.refutation).toBeNull();
    expect(game.rationalLayouts()).toEqual(indices);
    expect(game.consistentLayouts()).toEqual(indices);
  });

  it('keeps every legal card when the route basis is incomplete', () => {
    const game = deal();
    game.play(false, 11);
    const input = game.rationalInput();
    const holdingFive = input.possible.find((index) =>
      (game.problem.layouts[index][WEST] & (1 << 3)) !== 0);
    if (holdingFive === undefined) throw new Error('missing West 5 layout');
    expect(game.applyDefensiveObservation({
      instanceId: input.instanceId, version: input.version, indices: input.possible,
      allowed: input.possible.map(() => []), complete: false, card: 3,
    })).toBe(true);
    expect(game.rationalLayouts()).toContain(holdingFive);
    expect(game.rationalEvents()[0].allowed.get(holdingFive)).toContain(3);
  });

  it('applies the recommended supported card and records a tied branch', () => {
    const game = deal();
    game.play(false, 11);
    const input = game.rationalInput();
    const allowed = input.possible.map((index) => {
      const legal = cardsOf(game.problem.layouts[index][WEST]);
      return legal.length === 0 ? [null] : legal;
    });
    expect(game.applySuggestedDefence({
      instanceId: input.instanceId, version: input.version,
      indices: input.possible, allowed, recommended: [3],
      declarerSuccessRate: 0.5, complete: true,
    })).toBe(true);
    expect(game.trick[1]).toBe(3);
    expect(game.rationalEvents()[0].observed).toBe(3);
  });

  it('continues with legal defence when a complete route basis is unavailable', () => {
    const game = deal();
    game.play(false, 11);
    const input = game.rationalInput();
    expect(game.applySuggestedDefence({
      instanceId: input.instanceId, version: input.version,
      indices: input.possible, allowed: input.possible.map(() => []),
      recommended: [], declarerSuccessRate: 0, complete: false,
    })).toBe(true);
    expect(game.rationalEvents()).toHaveLength(1);
    expect(game.rationalLayouts().length).toBeGreaterThan(0);
    expect(game.trick).toHaveLength(2);
    expect(game.status).toBe('playing');
  });

  it('warns only when a complete frontier rules out the intended result', () => {
    const game = deal();
    const best = game.bestRate();
    const choice = game.options().find((option) => Math.abs(option.winRate - best) < 1e-9);
    if (!choice) throw new Error('expected an optimal opening card');
    game.play(choice.fromNorth, choice.card);
    expect(game.defenceAim).toBe('cooperate');
    const input = game.rationalInput();
    const allowed = input.possible.map((index) => {
      const legal = cardsOf(game.problem.layouts[index][game.currentSeat]);
      return legal.length === 0 ? [null] : legal;
    });
    const card = allowed[0][0];
    expect(game.applySuggestedDefence({
      instanceId: input.instanceId, version: input.version,
      indices: input.possible, allowed, recommended: [card],
      declarerSuccessRate: 0, complete: true,
    })).toBe(true);
    expect(game.rationalLayouts().length).toBeGreaterThan(0);
    expect(game.status).toBe('halted');
    expect(game.message).toBe('分布无法继续题意。');
  });
});

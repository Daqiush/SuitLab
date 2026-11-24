import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { NORTH } from '../src/core/dd';
import { GameHost } from '../src/core/game-host';
import { problemFromHands } from '../src/core/problem';
import { createSolverRegistry, handleSolverRequest } from '../src/solver.worker';
import { problemToPayload } from '../src/core/problem';

/**
 * A deal with no hidden cards: every round is forced, so the host can be driven
 * through a whole deal without any solver cost.
 */
function certainDeal(target: number) {
  const problem = problemFromHands(hand('AKQJT98'), hand('765432'), Infinity, NORTH, target);
  if (!problem) throw new Error('expected a certain deal');
  return problem;
}

/** Play out the whole deal through the host, collecting every trick. */
function playOut(host: GameHost): ReturnType<GameHost['view']> {
  let view = host.view();
  while (view.status === 'playing') {
    if (view.awaitingClear) {
      view = host.command({ type: 'clear' });
      continue;
    }
    const move = view.legalMoves[0];
    if (!move) break;
    view = host.command({ type: 'play', fromNorth: move.fromNorth, card: move.card });
  }
  return view;
}

describe('game host', () => {
  it('drives a deal and reports cloneable views', () => {
    const host = new GameHost(certainDeal(1));
    const start = host.view();

    expect(structuredClone(start)).toEqual(start);
    expect(start.status).toBe('playing');
    expect(start.legalMoves.length).toBeGreaterThan(0);
    expect(start.target).toBe(1);

    const end = playOut(host);
    expect(end.status).toBe('success');
    expect(end.tricksNS).toBe(7); // the whole suit was played out
    expect(end.trick).toHaveLength(0);
    expect(end.tricks).toHaveLength(7);
  });

  it('keeps a finished trick on the table until the collect command', () => {
    const host = new GameHost(certainDeal(1));
    let view = host.view();
    while (!view.awaitingClear) {
      const move = view.legalMoves[0];
      view = host.command({ type: 'play', fromNorth: move.fromNorth, card: move.card });
    }

    expect(view.trick).toHaveLength(4);
    expect(view.legalMoves).toHaveLength(0);
    expect(view.status).toBe('playing');

    view = host.command({ type: 'clear' });
    expect(view.trick).toHaveLength(0);
    expect(view.status).toBe('playing'); // the target is in, the deal goes on
  });

  it('prefetches the next decision without changing what it reports', () => {
    const host = new GameHost(certainDeal(1));
    const first = host.view();
    const again = host.view();

    expect(again).toEqual(first);
    // Prefetching fills the option cache, so a repeated query is the same list.
    expect(host.engine.options()).toBe(host.engine.options());
    expect(host.engine.bestRate()).toBeGreaterThanOrEqual(0);
  });

  it('answers the worker protocol with the same view as the local host', () => {
    const problem = certainDeal(1);
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line!, problemToPayload(problem));

    const opened = handleSolverRequest(
      { type: 'game-view', requestId: 1, solverId },
      undefined,
      registry,
    );
    expect(opened.type).toBe('game-view');
    if (opened.type !== 'game-view') return;

    const local = new GameHost(problem).view();
    expect(opened.view.legalMoves).toEqual(local.legalMoves);
    expect(opened.view.status).toBe(local.status);
    expect(opened.view.target).toBe(local.target);

    const move = opened.view.legalMoves[0];
    const played = handleSolverRequest(
      {
        type: 'game-command',
        requestId: 2,
        solverId,
        command: { type: 'play', fromNorth: move.fromNorth, card: move.card },
      },
      undefined,
      registry,
    );
    expect(played.type).toBe('game-view');
    if (played.type !== 'game-view') return;
    expect(played.view.tricksNS + played.view.trick.filter((card) => card !== null).length)
      .toBeGreaterThanOrEqual(1);
  });
});

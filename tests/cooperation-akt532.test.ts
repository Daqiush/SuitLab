import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { createSolverRegistry } from '../src/solver.worker';
import { provenTrivialDefence } from '../src/core/triviality';

const budget = { maxMemoStates: 200_000, maxWitnessNodes: 300_000, maxMillis: 20_000 };
describe('AT532|KJ94: optimal K must receive cooperation', () => {
  const p = problemFromHands(hand('AT532'), hand('KJ94'), Infinity, SOUTH, 5)!;
  it('recognises the forcing J lead after East physically shows void', () => {
    expect(provenTrivialDefence(p.layouts, { north: hand('AT53'), south: hand('J94'),
      westPlayed: hand('6'), eastPlayed: 0, leader: SOUTH, trick: [11, 4, 0],
      entries: Infinity, tricks: [] }, [null], { maxNodes: 100_000, maxMillis: 2_000 }).cards).toEqual([null]);
  });
  it.each([false, true])('omits the West void from cooperation branches (fallback=%s)', fallback => {
    const r = createSolverRegistry({ conditionalBudget: fallback ? { ...budget, maxMemoStates: 1 } : budget });
    const id = r.store(p.line!, problemToPayload(p));
    const a = r.rationalSupport({ solverId: id, possible: p.layouts.map((_, i) => i), north: p.north,
      south: hand('J94'), westPlayed: 0, eastPlayed: 0, leader: SOUTH, trick: [11], tricksNS: 0,
      entries: Infinity, played: [11], tricks: [], aim: 'cooperate' });
    expect(a.allowed.some(row => row.includes(null))).toBe(true); // Legal/rational, but unsuitable for cooperation.
    expect(a.branches).not.toContain(null);
    expect(new Set(a.branches)).toEqual(new Set(fallback ? [4, 5, 6, 10] : [4, 10]));
  });
  it('filters guaranteed success in betrayal only with a complete public route basis', () => {
    const run = (complete: boolean) => {
      const r = createSolverRegistry({ conditionalBudget: complete ? budget : { ...budget, maxMemoStates: 1 } });
      return r.rationalSupport({ solverId: r.store(p.line!, problemToPayload(p)),
        possible: p.layouts.map((_, i) => i), north: p.north, south: hand('J94'),
        westPlayed: 0, eastPlayed: 0, leader: SOUTH, trick: [11], tricksNS: 0,
        entries: Infinity, played: [11], tricks: [], aim: 'betray' });
    };
    const exact = run(true), fallback = run(false);
    expect(exact.allowed.some(row => row.includes(10))).toBe(true);
    expect(exact.branches).not.toContain(10);
    expect(fallback.complete).toBe(false);
    expect(fallback.branches).toContain(10); // Per-layout DD success cannot justify removal.
  });
  it('visits all cooperative classes, with ordinary East follow first and no warning', () => {
    const r = createSolverRegistry({ conditionalBudget: budget });
    const id = r.store(p.line!, problemToPayload(p));
    const g = new Game(p); g.routeAuthoritative = true; g.dynamicDefence = true;
    const reply = () => {
      const input = g.rationalInput();
      const a = r.rationalSupport({ solverId: id, ...input, aim: g.defenceAim });
      g.applySuggestedDefence({ ...a, instanceId: input.instanceId, version: input.version, indices: input.possible });
    };
    const seen: string[] = [];
    for (let n = 0; n < 10; n++) {
      g.play(false, 11); expect(g.defenceAim).toBe('cooperate'); reply();
      expect(g.trick[1]).not.toBeNull();
      g.play(true, 0); reply();
      if (n === 0) expect(g.trick[3]).not.toBeNull();
      expect(g.status).toBe('playing'); expect(g.message).not.toContain('无法');
      seen.push(`${g.trick[1]}/${g.trick[3]}`);
      if (!g.nextBranch()) break;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.some(x => x.endsWith('/null'))).toBe(true); // Kept, postponed, still successful.
  });
});

/** SuitPlay-style table pipeline: contiguous defender ranks become count
 * groups before route search, then full trick rows determine the x cutoff.
 * FUN_00486768/004866e4 perform the original pre-search rank normalisation;
 * the display part is ported separately in suitplay-x.ts.
 */
import { cardsOf, countOf, type Card } from './cards';
import { EAST, WEST, type Hands, type Seat } from './dd';
import { extractPlan, ExtractBudgetExceeded, type ExtractInput } from './plan-extract';
import { suitplayXClasses } from './suitplay-x';

const DEFAULT_BUDGET = { maxMemoStates: 250_000, maxWitnessNodes: 500_000, maxMillis: 10_000 };

/** Numeric form of FUN_004878b8/00487da4/004880b0/00488130:
 * retain best target/expectation rows and unbeaten matchpoint rows, then retain
 * the worst matchpoint opponent needed to explain each selected row.
 * Equal nontrivial target rates do not dominate different success sets.
 */
export function selectSuitplayRows(
  rows: readonly Int8Array[], weights: readonly number[], checkBudget?: () => void,
): Int8Array[] {
  if (rows.length === 0) return [];
  if (rows.some((row) => row.length !== weights.length) ||
      weights.some((w) => !Number.isFinite(w) || w <= 0)) {
    throw new Error('invalid weighted SuitPlay result rows');
  }
  const mass = weights.reduce((a, b) => a + b, 0);
  const scores = rows.map((row) => Array.from({ length: 13 }, (_, j) =>
    row.reduce((score, tricks, i) => score + Number(tricks >= j + 1) * weights[i], 0)));
  const means = rows.map((row) => row.reduce((sum, tricks, i) => sum + tricks * weights[i], 0));
  const bestGoals = Array.from({ length: 13 }, (_, j) => Math.max(...scores.map((s) => s[j])));
  const bestMean = Math.max(...means);
  const scoreDominates = (a: number, b: number): boolean => means[a] > means[b] &&
    scores[a].every((value, j) => value >= scores[b][j] &&
      (value !== scores[b][j] || value === 0 || value === mass ||
        rows[a].every((tricks, i) => (tricks >= j + 1) === (rows[b][i] >= j + 1))));
  const worst = rows.map(() => 0);
  const opponent = rows.map(() => -1);
  let comparisons = 0;
  for (let i = 0; i < rows.length; i++) {
    checkBudget?.();
    for (let j = i + 1; j < rows.length; j++) {
      if ((++comparisons & 255) === 0) checkBudget?.();
      const margin = rows[i].reduce((sum, tricks, slot) =>
        sum + Math.sign(tricks - rows[j][slot]) * weights[slot], 0);
      if (margin < worst[i]) { worst[i] = margin; opponent[i] = j; }
      if (-margin < worst[j]) { worst[j] = -margin; opponent[j] = i; }
    }
  }
  const unbeaten = opponent.some((i) => i < 0);
  const selected = new Set<number>();
  for (let i = 0; i < rows.length; i++) {
    checkBudget?.();
    if (opponent[i] < 0 || (!rows.some((_, j) => scoreDominates(j, i)) &&
        (means[i] === bestMean || scores[i].some((v, j) =>
          v === bestGoals[j] && v > 0 && v < mass)))) selected.add(i);
  }
  // Without an unbeaten line, the original keeps the counterexample chain
  // for every selected line. Otherwise it recomputes opponents within the
  // selected set, which does not add further rows.
  if (!unbeaten) {
    for (const i of selected) {
      const other = opponent[i];
      if (other >= 0) selected.add(other);
    }
  }
  return rows.filter((_, i) => selected.has(i));
}

export function suitplayTable(
  layouts: readonly Hands[], weights: readonly number[], leader: Seat, entries: number,
  budget: NonNullable<ExtractInput['budget']> = DEFAULT_BUDGET,
): { classes: Map<Card, string>; rows: Int8Array[]; complete: boolean;
  memoSize: number; workItems: number } {
  const startedAt = Date.now();
  if (layouts.length !== weights.length) throw new Error('table weights differ from layouts');
  const defenderMask = layouts.reduce((mask, h) => mask | h[WEST] | h[EAST], 0);
  const cards = cardsOf(defenderMask);
  const singleton = new Map(cards.map((c) => [c, String(c)]));
  if (layouts.length === 0) return { classes: singleton, rows: [], complete: true,
    memoSize: 0, workItems: 0 };

  const runs: Card[][] = [];
  for (const card of cards) {
    const last = runs.at(-1);
    if (last?.at(-1) === card - 1) last.push(card);
    else runs.push([card]);
  }
  const masks = runs.map((run) => run.reduce((mask, c) => mask | (1 << c), 0));
  const compressed: ExtractInput['layouts'] = [];
  const byKey = new Map<string, number>();
  const physicalToGroup = layouts.map((hands, i) => {
    const canonical: Hands = [...hands];
    for (let j = 0; j < runs.length; j++) {
      const count = countOf(hands[WEST] & masks[j]);
      const west = runs[j].slice(0, count).reduce((mask, c) => mask | (1 << c), 0);
      canonical[WEST] = (canonical[WEST] & ~masks[j]) | west;
      canonical[EAST] = (canonical[EAST] & ~masks[j]) | (masks[j] & ~west);
    }
    const key = canonical.join(',');
    let index = byKey.get(key);
    if (index === undefined) {
      index = compressed.length;
      compressed.push({ hands: canonical, weight: 0 });
      byKey.set(key, index);
    }
    compressed[index].weight += weights[i];
    return index;
  });
  try {
    const result = extractPlan({ layouts: compressed, target: 1,
      start: { leader, entries, trick: [], tricksNS: 0, played: [], tricks: [] },
      trickFrontier: true, tableRankRuns: runs, coarseMemo: true, budget });
    const allRows = result.outcomeFrontier!.map((row) =>
      Int8Array.from(physicalToGroup.map((index) => row[index])));
    const rows = selectSuitplayRows(allRows, weights, () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed >= budget.maxMillis) {
        throw new ExtractBudgetExceeded('time', result.memoSize, result.routeTables, elapsed);
      }
    });
    return { classes: suitplayXClasses(layouts, rows), rows, complete: true,
      memoSize: result.memoSize, workItems: result.routeTables };
  } catch (error) {
    if (!(error instanceof ExtractBudgetExceeded)) throw error;
    return { classes: singleton, rows: [], complete: false,
      memoSize: error.memoStates, workItems: error.workItems };
  }
}

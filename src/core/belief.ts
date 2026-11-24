import { Card } from './cards';

export interface BeliefEntry {
  index: number;
  mass: number;
}

export type Belief = readonly BeliefEntry[];
export type CardSupport = readonly (Card | null)[];

export interface BeliefBranch {
  card: Card | null;
  /** Probability of observing this branch from the parent belief. */
  mass: number;
  /** Normalized posterior after observing `card`. */
  posterior: Belief;
}

const MASS_EPSILON = 1e-15;

export function totalMass(belief: Belief): number {
  return belief.reduce((sum, entry) => sum + entry.mass, 0);
}

export function massOf(belief: Belief, index: number): number {
  return belief.find((entry) => entry.index === index)?.mass ?? 0;
}

export function normalizeBelief(entries: readonly BeliefEntry[]): Belief {
  const combined = new Map<number, number>();
  for (const entry of entries) {
    if (!Number.isFinite(entry.mass) || entry.mass <= MASS_EPSILON) continue;
    combined.set(entry.index, (combined.get(entry.index) ?? 0) + entry.mass);
  }
  const total = [...combined.values()].reduce((sum, mass) => sum + mass, 0);
  if (total <= MASS_EPSILON) return [];
  return [...combined]
    .sort(([left], [right]) => left - right)
    .map(([index, mass]) => ({ index, mass: mass / total }));
}

export function initialBelief(
  weights: readonly number[],
  indices: readonly number[] = weights.map((_, index) => index),
): Belief {
  return normalizeBelief(indices.map((index) => ({ index, mass: weights[index] ?? 0 })));
}

export function beliefKey(belief: Belief): string {
  return belief.map(({ index, mass }) => `${index.toString(36)}:${mass.toPrecision(12)}`).join(',');
}

function supportKey(card: Card | null): string {
  return card === null ? 'x' : card.toString(36);
}

function normalizedSupport(support: CardSupport): (Card | null)[] {
  const unique = new Map<string, Card | null>();
  for (const card of support) unique.set(supportKey(card), card);
  return [...unique.values()].sort((left, right) => (left ?? -1) - (right ?? -1));
}

export function splitBelief(
  belief: Belief,
  supports: ReadonlyMap<number, CardSupport>,
): Map<string, BeliefBranch> {
  const raw = new Map<string, { card: Card | null; entries: BeliefEntry[] }>();
  for (const entry of belief) {
    const support = normalizedSupport(supports.get(entry.index) ?? []);
    if (support.length === 0) throw new Error(`missing defender support for layout ${entry.index}`);
    const share = entry.mass / support.length;
    for (const card of support) {
      const key = supportKey(card);
      const branch = raw.get(key);
      if (branch) branch.entries.push({ index: entry.index, mass: share });
      else raw.set(key, { card, entries: [{ index: entry.index, mass: share }] });
    }
  }

  const result = new Map<string, BeliefBranch>();
  for (const [key, branch] of raw) {
    const mass = branch.entries.reduce((sum, entry) => sum + entry.mass, 0);
    if (mass <= MASS_EPSILON) continue;
    result.set(key, {
      card: branch.card,
      mass,
      posterior: normalizeBelief(branch.entries),
    });
  }
  return result;
}

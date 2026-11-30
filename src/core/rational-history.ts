import type { Card } from './cards';

export type DefensiveAction = Card | null;

export interface FrozenRationalEvent {
  readonly publicKey: string;
  readonly supportBefore: readonly number[];
  readonly observed: DefensiveAction;
  readonly allowed: ReadonlyMap<number, readonly DefensiveAction[]>;
}

/**
 * History support only. The caller must supply a sound rational-action set
 * calculated before each defensive card is revealed. This class does not
 * decide rationality or assert that the defender can force the target down.
 */
export class RationalHistory {
  readonly layouts: readonly number[];
  readonly events: readonly FrozenRationalEvent[];

  constructor(layouts: readonly number[], events: readonly FrozenRationalEvent[] = []) {
    this.layouts = [...layouts];
    this.events = [...events];
  }

  observe(
    observed: DefensiveAction,
    allowedAtDecision: ReadonlyMap<number, readonly DefensiveAction[]>,
    publicKey: string,
  ): RationalHistory {
    const allowed = new Map<number, readonly DefensiveAction[]>();
    for (const layout of this.layouts) {
      const options = allowedAtDecision.get(layout);
      if (!options || options.length === 0) {
        throw new Error(`missing rational defence options for layout ${layout}`);
      }
      allowed.set(layout, [...options]);
    }
    const remaining = this.layouts.filter((layout) => allowed.get(layout)!.includes(observed));
    return new RationalHistory(remaining, [
      ...this.events,
      { publicKey, supportBefore: [...this.layouts], observed, allowed },
    ]);
  }

  status(desiredLayouts: readonly number[]): 'supported' | 'no-rational-layout' | 'no-desired-layout' {
    if (this.layouts.length === 0) return 'no-rational-layout';
    const desired = new Set(desiredLayouts);
    return this.layouts.some((layout) => desired.has(layout))
      ? 'supported'
      : 'no-desired-layout';
  }
}

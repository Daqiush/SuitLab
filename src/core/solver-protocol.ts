import type { Hands, Seat } from './dd';
import type { LineSolverSnapshot } from './line';
import type { TargetKind } from './problem';

export const RANDOM_SOLVE_TIMEOUT_MS = 10_000;

export interface ManualSolveInput {
  north: number;
  south: number;
  northEntries: number;
  openingLeader?: Seat;
  target?: number;
}

export interface ProblemPayload {
  north: number;
  south: number;
  northEntries: number;
  openingLeader: Seat;
  roundLimit: number;
  target: number;
  targetKind: TargetKind;
  successRate: number;
  layoutCount: number;
  layouts: Hands[];
  ddValues: number[];
  lineSnapshot: LineSolverSnapshot;
}

export type SolverRequest =
  | { type: 'solve-manual'; requestId: number; input: ManualSolveInput }
  | { type: 'generate-random'; requestId: number; seed: number }
  | { type: 'cancel'; requestId: number };

export type SolverResponse =
  | { type: 'completed'; requestId: number; problem: ProblemPayload | null }
  | { type: 'timed-out'; requestId: number }
  | { type: 'cancelled'; requestId: number }
  | { type: 'failed'; requestId: number; error: string };

export function isTerminalSolverResponse(value: unknown): value is SolverResponse {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === 'completed' || type === 'timed-out' || type === 'cancelled' || type === 'failed';
}

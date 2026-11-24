# Cancellable Solver Worker Design

## Goal

Prevent exact strategy-frontier calculations from freezing the interface while preserving exact results. Random problem generation abandons any one candidate after 10 seconds; a manually entered deal continues in the background until it finishes or the user cancels it.

## Architecture

Move problem construction and exact line solving behind a dedicated Web Worker. The main thread owns rendering and the current request identity; the worker owns CPU-intensive analysis and `LineSolver` instances.

The protocol has four messages:

```text
main -> worker: solve-manual(requestId, input)
main -> worker: generate-random(requestId, seed, timeoutMs=10000)
main -> worker: cancel(requestId)
worker -> main: completed(requestId, problem)
worker -> main: failed | cancelled | timed-out(requestId)
```

Every result carries its request ID. The main thread accepts a result only when it matches the current request, so cancellation, a new request, or navigation cannot be overwritten by a late worker response.

## Manual deals

A manual deal has no ordinary time limit. The busy state remains visible while the worker continues exact computation. A minimal `取消` control terminates the current worker request. Cancellation produces no partial probability and leaves the previous playable problem unchanged.

Because JavaScript cannot interrupt a CPU-bound worker message cooperatively until its call stack yields, cancellation terminates the worker and creates a fresh worker for the next request. This guarantees prompt cancellation even inside a large frontier product.

## Random generation

The main thread starts a 10-second timer for each random-generation request. If the timer expires, it terminates that worker, creates a fresh worker, and starts another random candidate. A timed-out candidate is silently discarded; it never becomes a problem and never contributes an approximate value.

The 10-second limit is wall-clock behavior requested by the user. Tests use an injected timer/worker factory rather than waiting in real time.

## UI behavior

- Reuse the existing busy indicator.
- Add only the required `取消` control while a manual solve is running.
- Do not add explanatory copy, badges, subtitles, or timeout messages.
- Random-generation timeout and retry are silent.
- Starting a newer solve implicitly cancels and supersedes the older request.

## Failure handling

- Worker exceptions are reported through the existing error-report path.
- A cancelled or stale result is ignored.
- A random request may retry with a new candidate after timeout or ordinary degeneracy.
- No truncated frontier is scored; results are either exact or absent.

## Boundaries

The worker protocol transports serializable problem data, not class instances. Because `Problem.line` is a pre-warmed `LineSolver` used during later play, the worker also returns a structured-clone-safe solver snapshot containing the exact memoized frontiers needed by that problem. The main thread restores a `LineSolver` from this snapshot before constructing `Game`; it must not repeat the root search.

The snapshot uses plain records, arrays, maps, and typed arrays only. Worker-only temporary state is released when the worker is terminated. Snapshot round-trip tests must prove that headline probability, opening moves, and a representative continuation query match the original solver.

## Tests

- Manual solve continues beyond 10 seconds until completion.
- Manual cancel terminates the worker and preserves the previous problem.
- A late result from a cancelled request is ignored.
- Random generation terminates a candidate at 10 seconds and retries silently.
- A result arriving before 10 seconds cancels its timer and is accepted.
- Worker failure uses the existing reporting path.
- No new explanatory UI text is introduced; the only new label is `取消`.

## Non-goals

- Returning an approximate probability when exact search is interrupted.
- Making every pathological holding finish quickly.
- Adding special-case suit-combination heuristics in the same change.

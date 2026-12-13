import './style.css';
import { Card, cardsOf, countOf, hand, handText, labelOf } from './core/cards';
import { Game, MoveOption } from './core/game';
import { EAST, NORTH, SEAT_LABELS, SOUTH, Seat, WEST } from './core/dd';
import { Problem, formatEntries, parseEntries } from './core/problem';
import type { ManualSolveInput, SolverRequest, SolverResponse } from './core/solver-protocol';
import { ProblemSession } from './problem-session';
import { SolverClient } from './solver-client';

const SUIT = '♠';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};

const statsEl = $('stats');
const northEl = $('north');
const southEl = $('south');
const westEl = $('west');
const eastEl = $('east');
const trickEl = $('trick');
const messageEl = $('message');
const busyEl = $('busy');
const reportEl = $('report');
const reportReasonEl = $('report-reason');
const reportBodyEl = $('report-body');
const reportDownloadEl = $<HTMLAnchorElement>('report-download');
const branchEl = $<HTMLButtonElement>('branch');
const dealNoEl = $('deal-no');
const dealKindEl = $('deal-kind');
const dealFormEl = $<HTMLFormElement>('deal-form');
const inputNorthEl = $<HTMLInputElement>('input-north');
const inputSouthEl = $<HTMLInputElement>('input-south');
const inputEntriesEl = $<HTMLInputElement>('input-entries');
const inputTargetEl = $<HTMLInputElement>('input-target');
const inputLeaderEl = $<HTMLSelectElement>('input-leader');
const historyEl = $('history');
const cancelEl = $<HTMLButtonElement>('cancel-solve');

let problem: Problem | null = null;
let game: Game | null = null;
let defenderClassesLoad: { problem: Problem; promise: Promise<void> } | null = null;
let currentOptions: MoveOption[] = [];
/** Legal moves for the current decision (cheap; no rates). */
let currentMoves: { fromNorth: boolean; card: Card; entryLead: boolean }[] = [];
let showHint = false;
let busy = false;
let dealIndex = 0;
/** Animate the hands only right after a fresh deal, never on every render. */
let dealAnimating = false;
/** Cards already in the trick at the previous render, so only new ones animate. */
let prevTrickSlots = new Map<number, Card | null>();

/** Exact solving happens in a worker; these two own its lifetime. */
class BrowserSolverWorker {
  private handler: ((event: { data: SolverResponse }) => void) | null = null;

  constructor(private readonly worker: Worker) {
    worker.onmessage = (event) => this.handler?.({ data: event.data as SolverResponse });
  }

  get onmessage(): ((event: { data: SolverResponse }) => void) | null {
    return this.handler;
  }

  set onmessage(handler: ((event: { data: SolverResponse }) => void) | null) {
    this.handler = handler;
  }

  postMessage(message: SolverRequest): void {
    this.worker.postMessage(message);
  }

  terminate(): void {
    this.worker.terminate();
  }
}

const solverClient = new SolverClient({
  createWorker: () =>
    new BrowserSolverWorker(new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' })),
});

/** True while the deal being solved came from the URL or the setup row. */
let pendingUrlFix = false;

function setBusy(value: boolean): void {
  busy = value;
  busyEl.classList.toggle('hidden', !value);
}

const session = new ProblemSession(solverClient, {
  onProblem: (built) => installProblem(built, pendingUrlFix),
  onBusy: setBusy,
  onManual: (solving) => cancelEl.classList.toggle('hidden', !solving),
  onError: (error) => fileReport('后台求解失败', error),
});

/** Which optional panels the player wants to see. */
interface StatVisibility {
  rate: boolean;
  best: boolean;
  history: boolean;
}

const STAT_VISIBILITY_KEY = 'suitlab.statVisibility';

function loadStatVisibility(): StatVisibility {
  try {
    const raw = localStorage.getItem(STAT_VISIBILITY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StatVisibility>;
      return {
        rate: parsed.rate !== false,
        best: parsed.best !== false,
        history: parsed.history === true,
      };
    }
  } catch {
    /* ignore unreadable storage */
  }
  return { rate: true, best: true, history: false };
}

let statVisibility = loadStatVisibility();

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function cardFace(card: Card, extraClass = ''): string {
  return `<span class="rank">${labelOf(card)}</span><span class="suit">${SUIT}</span>`;
}

function makeButton(
  card: Card,
  classes: string,
  onClick?: () => void,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `card ${classes}`.trim();
  button.dataset.card = String(card);
  button.innerHTML = cardFace(card);
  if (onClick) {
    button.addEventListener('click', onClick);
  } else {
    button.setAttribute('aria-disabled', 'true');
  }
  return button;
}

function makeStaticCard(card: Card, classes: string): HTMLDivElement {
  const div = document.createElement('div');
  div.className = `card ${classes}`.trim();
  div.innerHTML = cardFace(card);
  return div;
}

function seatLabel(title: string, subtitle?: string): HTMLDivElement {
  const div = document.createElement('div');
  div.className = 'seat-label';
  div.innerHTML = `<b>${title}</b>${subtitle ? `<span>${subtitle}</span>` : ''}`;
  return div;
}

function optionFor(fromNorth: boolean, card: Card): MoveOption | undefined {
  return currentOptions.find((o) => o.fromNorth === fromNorth && o.card === card);
}

/** Cheap legality lookup: never triggers a solver run. */
function moveFor(fromNorth: boolean, card: Card): { entryLead: boolean } | undefined {
  return currentMoves.find((move) => move.fromNorth === fromNorth && move.card === card);
}

function renderHand(seat: 'north' | 'south', mask: number, container: HTMLElement): void {
  const seatId = seat === 'north' ? '北 · North' : '南 · South';
  container.replaceChildren(seatLabel(seatId));

  const handDiv = document.createElement('div');
  handDiv.className = dealAnimating ? 'hand dealt' : 'hand';

  const cards = cardsOf(mask).sort((a, b) => b - a);
  cards.forEach((card, index) => {
    const move = moveFor(seat === 'north', card);
    const option = showHint ? optionFor(seat === 'north', card) : undefined;
    const classes: string[] = [];
    if (move) classes.push('legal');
    if (move?.entryLead) classes.push('entry-card');
    if (option && option.optimal) classes.push('hint');

    const button = makeButton(
      card,
      classes.join(' '),
      move ? () => void playCard(seat === 'north', card) : undefined,
    );
    button.style.setProperty('--i', String(index));
    handDiv.append(button);
  });
  container.append(handDiv);

  if (showHint) {
    const optimal = currentOptions
      .filter((o) => o.optimal && o.fromNorth === (seat === 'north'))
      .sort((a, b) => b.card - a.card);
    if (optimal.length > 0) {
      const note = document.createElement('div');
      note.className = 'hand-note';
      note.textContent = optimal
        .map((o) => `${labelOf(o.card)}${o.entryLead ? '（北领出）' : ''}`)
        .join(' ');
      container.append(note);
    }
  }
}

/** Seat label only: the defenders' cards are not shown (see the history panel). */
function renderDefender(seat: 'west' | 'east', container: HTMLElement): void {
  const title = seat === 'west' ? '西 · West' : '东 · East';
  container.replaceChildren(seatLabel(title));
}

function renderTrick(): void {
  if (!game) return;
  trickEl.replaceChildren();

  if (game.trick.length === 0) {
    if (game.status === 'halted') {
      prevTrickSlots = new Map();
      return;
    }
    const hint = document.createElement('div');
    hint.className = 'trick-hint';
    if (game.status === 'success') {
      hint.innerHTML = '<span>目标达成</span>';
    } else if (game.status === 'failed') {
      hint.innerHTML = '<span>本局结束</span>';
    } else if (game.leader === NORTH) {
      hint.innerHTML = '<span>北家领出下一墩</span>';
    } else if (game.leader === SOUTH) {
      hint.innerHTML = '<span>南家领出</span>';
    } else {
      hint.innerHTML = '<span>东西出牌中…</span>';
    }
    trickEl.append(hint);
    prevTrickSlots = new Map();
    return;
  }

  const bySeat = new Map<number, Card | null>();
  game.trick.forEach((card, index) => {
    bySeat.set((game!.trickLeader + index) % 4, card);
  });

  const order: { seat: number; name: string }[] = [
    { seat: NORTH, name: 'north' },
    { seat: SOUTH, name: 'south' },
    { seat: WEST, name: 'west' },
    { seat: EAST, name: 'east' },
  ];

  const nextSlots = new Map<number, Card | null>();
  for (const { seat, name } of order) {
    const slot = document.createElement('div');
    slot.className = `trick-slot ${name}`;
    if (!bySeat.has(seat)) {
      slot.classList.add('empty');
    } else {
      const card = bySeat.get(seat) ?? null;
      nextSlots.set(seat, card);
      const isNew = !prevTrickSlots.has(seat) || prevTrickSlots.get(seat) !== card;
      if (card == null) {
        const discard = document.createElement('div');
        discard.className = isNew ? 'void-marker just-played' : 'void-marker';
        discard.textContent = 'PASS';
        discard.title = '缺门垫牌';
        slot.append(discard);
      } else {
        slot.append(makeStaticCard(card, isNew ? 'played just-played' : 'played'));
      }
    }
    trickEl.append(slot);
  }
  prevTrickSlots = nextSlots;
}

/** The ledger display waits for defender classes, which affect decision rates. */
function classesReady(): boolean {
  return problem?.defenderClasses !== undefined;
}

function renderStats(): void {  if (!problem || !game) return;
  const view = game.view();
  // The ledger remains defined while a trick waits to be collected and after
  // the last card. Wait for defender classes before displaying decision rates.
  const known = classesReady() && game.measuredRate !== null;
  const currentBest = !known ? '—' : formatRate(view.bestWinRate);

  const stats: { key: string; value: string; unit?: string; accent?: boolean; done?: boolean }[] = [
    { key: '目标', value: `≥ ${view.target}`, unit: '墩', accent: true },
    { key: '北家进手', value: formatEntries(view.northEntries) },
    { key: '南家进手', value: formatEntries(Number.POSITIVE_INFINITY) },
    { key: '已得', value: `${view.tricksNS}`, unit: `/ ${problem.roundLimit} 墩`, done: view.tricksNS > 0 },
  ];

  if (statVisibility.rate) {
    stats.push({ key: '题目成功率', value: formatRate(problem.successRate) });
  }
  if (statVisibility.best) {
    stats.push({ key: '当前最优', value: currentBest });
  }

  stats.push({ key: '可能分布', value: `${view.possibleLayouts}`, unit: `/ ${problem.layoutCount}` });

  statsEl.replaceChildren(
    ...stats.map((item) => {
      const div = document.createElement('div');
      div.className = `stat${item.accent ? ' accent' : ''}${item.done ? ' done' : ''}`;
      const k = document.createElement('span');
      k.className = 'k';
      k.textContent = item.key;
      const v = document.createElement('span');
      v.className = 'v';
      v.textContent = item.value;
      if (item.unit) {
        const u = document.createElement('span');
        u.className = 'u';
        u.textContent = item.unit;
        v.append(u);
      }
      div.append(k, v);
      return div;
    }),
  );
}

/** Success rates are shown with two decimals. */
function formatRate(rate: number): string {
  return `${(rate * 100).toFixed(2)}%`;
}

function deviationText(deviation: { rate: number; bestRate: number } | null): string {
  if (!deviation) return '';
  return `成功率 ${formatRate(deviation.rate)}，最优为 ${formatRate(deviation.bestRate)}。`;
}

function renderMessage(): void {
  if (!game) return;
  messageEl.className = 'message';
  if (game.status === 'halted') {
    messageEl.classList.add('failure');
    messageEl.textContent = game.message;
    return;
  }
  if (game.awaitingClear) {
    messageEl.textContent = '';
    return;
  }
  if (game.status === 'success') {
    messageEl.classList.add('success');
    messageEl.innerHTML = '<span class="stamp">达标</span>';
    return;
  }
  if (game.status === 'failed') {
    messageEl.classList.add('failure');
    messageEl.innerHTML = `<span class="stamp">未达标</span>${deviationText(game.deviation)}`;
    return;
  }
  // Mid-deal feedback only: the verdict itself waits for the last trick, and
  // this line follows the 当前最优 spoiler toggle.
  if (game.deviation && statVisibility.best && classesReady()) {
    messageEl.classList.add('failure');
    messageEl.textContent = deviationText(game.deviation);
    return;
  }

  if (warmingUp) {
    // Approved copy (AGENTS.md): the deal is being prepared before play starts.
    messageEl.textContent = '牌局预热中';
  } else if (game.canLeadFromNorth) {
    messageEl.textContent = '南家领出。';
  } else if (game.canLeadFromSouth) {
    messageEl.textContent = '北家领出。';
  } else if (game.currentSeat === NORTH) {
    messageEl.textContent = game.trick.length === 0 ? '北家领出。' : '北家跟牌。';
  } else if (game.currentSeat === SOUTH) {
    messageEl.textContent = game.trick.length === 0 ? '南家领出。' : '南家跟牌。';
  } else {
    messageEl.textContent = '东西出牌中…';
  }
}

function renderMasthead(): void {
  if (!problem) return;
  dealNoEl.textContent = String(dealIndex).padStart(3, '0');
  const rate = statVisibility.rate ? ` · ${formatRate(problem.successRate)}` : '';
  dealKindEl.textContent = `${problem.target} 墩${rate}`;
}

/** Optional panel: the tricks already played, oldest first. */
function renderHistory(): void {
  if (!game) return;
  historyEl.classList.toggle('hidden', !statVisibility.history);
  if (!statVisibility.history) return;

  const seats = ['南', '西', '北', '东'] as const;
  historyEl.replaceChildren(
    ...game.view().tricks.map((trick, index) => {
      const row = document.createElement('div');
      row.className = 'history-trick';
      const label = document.createElement('span');
      label.className = 'k';
      label.textContent = String(index + 1);
      const cards = document.createElement('span');
      cards.className = 'v';
      cards.textContent = trick.cards
        .map((card, slot) => {
          if (card === null) return '—';
          const seat = (trick.leader + slot) % 4;
          return `${seats[seat]}${handText(1 << card)}`;
        })
        .join(' ');
      row.append(label, cards);
      return row;
    }),
  );
}

function render(): void {
  if (!problem || !game) return;

  // Rendering only needs legality, which is cheap; the rated move list (and its
  // one solver run per card) is only paid for when the hint is on.
  currentMoves = game.status === 'playing' ? game.legalMoves() : [];
  currentOptions = showHint && game.status === 'playing' ? game.options() : [];

  if (game.status === 'playing' && game.northSouthToPlay && currentMoves.length === 0) {
    fileReport('没有合法出牌但牌局仍在进行', new Error('empty legal moves'));
    return;
  }

  renderStats();
  renderMasthead();
  renderHand('north', game.north, northEl);
  renderHand('south', game.south, southEl);
  renderDefender('west', westEl);
  renderDefender('east', eastEl);
  renderTrick();
  renderHistory();
  renderMessage();
  // Always available: the player may jump to the next branch at any point, and
  // the click reports when there is none left.
  branchEl.classList.remove('hidden');
  dealAnimating = false;
}

async function playCard(fromNorth: boolean, card: Card): Promise<void> {
  if (!game || game.status !== 'playing' || busy || warmingUp) return;
  if (!moveFor(fromNorth, card)) return;

  const instanceId = game.instanceId;
  const version = game.routeVersion;
  const stillCurrent = (): boolean =>
    !!game && game.instanceId === instanceId && game.routeVersion === version;
  // Opt-in instrumentation (`?timing=1`): no interface text is added.
  const timing = new URLSearchParams(location.search).has('timing');
  const clickedAt = performance.now();
  let routeDoneAt = clickedAt;
  let playDoneAt = clickedAt;

  busy = true;
  render();
  try {
    // 1. The prefetched answer for this position.
    const optimal = await optimalRouteFor(instanceId, version);
    if (!stillCurrent()) return;
    if (!optimal) {
      fileReport('路线计算失败', new Error('最优路线无答案'));
      return;
    }

    // 2. Following the optimal route: use it as it stands. Otherwise ask once
    //    more for the route this card forces — we accept that click may wait.
    //    If that request fails there is no fallback: judging the player's card
    //    with the optimal route's answer would silently mis-score the move.
    let answer = optimal;
    const followed = optimal.route.fromNorth === fromNorth && optimal.route.card === card;
    if (!followed) {
      const second = await forcedRouteFor(instanceId, version, fromNorth, card);
      if (!stillCurrent()) return;
      if (!second) {
        fileReport('路线计算失败', new Error('强制路线无答案'));
        return;
      }
      answer = second;
    }

    routeDoneAt = performance.now();
    game.applyRouteAnswer({ ...answer, instanceId, version, played: { fromNorth, card } });
    game.play(fromNorth, card);
    playDoneAt = performance.now();
  } finally {
    busy = false;
    const renderAt = performance.now();
    render();
    if (timing) {
      console.log(
        `[timing] 点击→路线答案 ${(routeDoneAt - clickedAt).toFixed(1)}ms | ` +
          `防守选牌+推进 ${(playDoneAt - routeDoneAt).toFixed(1)}ms | ` +
          `渲染 ${(performance.now() - renderAt).toFixed(1)}ms | ` +
          `合计 ${(performance.now() - clickedAt).toFixed(1)}ms`,
      );
    }
    void refreshRate();
  }
  void resumeDynamicDefence();
}

// ---- verified route answers (HANDOFF §13.64–13.67) -------------------------

interface RouteAnswer {
  route: { fromNorth: boolean; card: Card };
  reached: boolean[];
  forcedReached?: boolean[];
  bestRate: number;
  playedRate: number;
  indices: number[];
}

/** Requests in flight or already answered, keyed by the state they belong to. */
const optimalRoutes = new Map<string, Promise<RouteAnswer | null>>();
const forcedRoutes = new Map<string, Promise<RouteAnswer | null>>();
let warmingUp = false;

const routeKey = (instanceId: number, version: number): string => `${instanceId}:${version}`;

function requestRoute(
  instanceId: number,
  version: number,
  playedCard?: { fromNorth: boolean; card: Card },
): Promise<RouteAnswer | null> {
  const current = game;
  if (!current || current.instanceId !== instanceId || current.routeVersion !== version) {
    return Promise.resolve(null);
  }
  const { instanceId: _id, version: _v, ...request } = current.routeInput();
  return session
    .optimalRoute(playedCard ? { ...request, playedCard } : request)
    .then((answer) => {
      if (!answer) return null;
      // Drop anything that no longer belongs to the state it was requested for.
      if (!game || game.instanceId !== instanceId || game.routeVersion !== version) return null;
      return {
        route: answer.action,
        reached: answer.reached,
        forcedReached: answer.forcedReached,
        bestRate: answer.bestRate,
        playedRate: answer.playedRate,
        indices: request.possible,
      } satisfies RouteAnswer;
    })
    .catch(() => null);
}

/** The optimal route for a position; the prefetch and a click share one promise. */
function optimalRouteFor(instanceId: number, version: number): Promise<RouteAnswer | null> {
  const key = routeKey(instanceId, version);
  const hit = optimalRoutes.get(key);
  if (hit) return hit;
  const pending = requestRoute(instanceId, version);
  optimalRoutes.set(key, pending);
  return pending;
}

/** The route forced by a specific card, for the click that deviates. */
function forcedRouteFor(
  instanceId: number,
  version: number,
  fromNorth: boolean,
  card: Card,
): Promise<RouteAnswer | null> {
  const key = `${routeKey(instanceId, version)}:${fromNorth ? 'N' : 'S'}${card}`;
  const hit = forcedRoutes.get(key);
  if (hit) return hit;
  const pending = requestRoute(instanceId, version, { fromNorth, card });
  forcedRoutes.set(key, pending);
  return pending;
}

/** Warm the next position's optimal route while the player is thinking. */
function prefetchRoute(): void {
  // A completed trick remains on the table until it is collected. It is not
  // a declarer decision, so there is no route action to look up yet.
  if (!game || !game.northSouthToPlay) return;
  void optimalRouteFor(game.instanceId, game.routeVersion);
}

/** Resolve defensive turns off-thread, one public observation at a time. */
let defenceRequestKey: string | null = null;
async function resumeDynamicDefence(): Promise<void> {
  try {
    await resumeDynamicDefenceInner();
  } catch (error) {
    fileReport('后台求解失败', error);
  }
}

async function resumeDynamicDefenceInner(): Promise<void> {
  const current = game;
  if (!current?.dynamicDefence) {
    prefetchRoute();
    return;
  }
  while (game === current && current.status === 'playing' && !current.awaitingClear &&
      !current.northSouthToPlay) {
    const input = current.rationalInput();
    const defenceStartedAt = performance.now();
    const key = routeKey(input.instanceId, input.version);
    if (defenceRequestKey === key) return;
    defenceRequestKey = key;
    const { instanceId, version, ...request } = input;
    let answer;
    try {
      answer = await session.rationalSupport({ ...request, aim: current.defenceAim });
    } finally {
      if (defenceRequestKey === key) defenceRequestKey = null;
    }
    if (game !== current || current.routeVersion !== version) return;
    if (!answer) {
      fileReport('后台求解失败', new Error('防守路线无答案'));
      return;
    }
    const defenceAnsweredAt = performance.now();
    try {
      current.applySuggestedDefence({ ...answer, instanceId, version,
        indices: request.possible });
    } catch (error) {
      fileReport('后台求解失败', error);
      return;
    }
    const defenceAppliedAt = performance.now();
    render();
    if (new URLSearchParams(location.search).has('timing')) {
      console.log(`[timing] 防守 Worker ${(defenceAnsweredAt - defenceStartedAt).toFixed(1)}ms | ` +
        `冻结+推进 ${(defenceAppliedAt - defenceAnsweredAt).toFixed(1)}ms | ` +
        `渲染 ${(performance.now() - defenceAppliedAt).toFixed(1)}ms | ` +
        `合计 ${(performance.now() - defenceStartedAt).toFixed(1)}ms`);
    }
  }
  if (game === current) prefetchRoute();
}

/**
 * Block play until the first position's route is known, so the opening card is
 * answered from cache. The approved copy is「牌局预热中」(AGENTS.md: no other
 * interface text may be added without permission).
 */
async function warmUpRoute(): Promise<void> {
  const current = game;
  if (!current) return;
  warmingUp = true;
  render();
  try {
    // A branch/restart may change the version while this answer is in flight.
    // Keep the same deal blocked until its latest position has an answer.
    while (game === current) {
      const version = current.routeVersion;
      await optimalRouteFor(current.instanceId, version);
      if (current.routeVersion === version) break;
    }
  } finally {
    // An earlier Game's warm-up must not release a newer deal's barrier.
    if (game === current) {
      warmingUp = false;
      render();
    }
  }
}

/** Sync the displayed value and deviation from the in-memory ledger. */
function refreshRate(): void {
  if (!game) return;
  game.applyMeasuredRate();
  render();
}

function setHint(enabled: boolean): void {
  showHint = enabled;
  ($('hint') as HTMLButtonElement).textContent = enabled ? '隐藏提示' : '提示';
}
function syncStatToggles(): void {
  const pairs: [string, boolean][] = [
    ['toggle-rate', statVisibility.rate],
    ['toggle-best', statVisibility.best],
    ['toggle-history', statVisibility.history],
  ];
  for (const [id, on] of pairs) {
    const el = $(id) as HTMLButtonElement;
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
    el.classList.toggle('off', !on);
  }
}

function setStatVisibility(next: StatVisibility): void {
  statVisibility = next;
  try {
    localStorage.setItem(STAT_VISIBILITY_KEY, JSON.stringify(statVisibility));
  } catch {
    /* storage may be unavailable; the toggle still works for this session */
  }
  syncStatToggles();
  render();
}

/**
 * Optional deep link for reproducing a specific combination, e.g.
 * `/?n=AKJT7&s=9632&entries=1`. Useful to compare against SuitPlay.
 * Parsing stays synchronous; the solve itself goes to the worker.
 */
function dealFromQuery(): { input: ManualSolveInput | null; requested: boolean } {
  const query = new URLSearchParams(window.location.search);
  const n = query.get('n');
  const s = query.get('s');
  if (!n || !s) return { input: null, requested: false };
  try {
    const entries = parseEntries(query.get('entries') ?? '1', 1);
    const leaderParam = query.get('leader');
    const leader = leaderParam === 'n' ? NORTH : leaderParam === 's' ? SOUTH : undefined;
    const targetParam = query.get('target');
    const wanted = targetParam === null ? undefined : Number(targetParam);
    return {
      input: {
        north: hand(n),
        south: hand(s),
        northEntries: entries,
        openingLeader: leader,
        target: wanted !== undefined && Number.isFinite(wanted) ? wanted : undefined,
      },
      requested: true,
    };
  } catch {
    return { input: null, requested: true };
  }
}

const queryDeal = dealFromQuery();
/** The URL deal is used once; "新题" then deals at random. */
let pendingQueryDeal: ManualSolveInput | null = queryDeal.input;

/** Install a solved problem: the warmed solver rides along inside it. */
function installProblem(built: Problem, fixedUrl: boolean): void {
  problem = built;
  game = new Game(built);
  // The verified route owns distribution pinning from here on (§13.54).
  game.routeAuthoritative = true;
  game.dynamicDefence = true;
  void warmUpRoute();
  // Nothing has been played yet, so the exposed line's rate *is* the problem
  // rate: the first render needs no worker round trip.
  game.applyMeasuredRate(built.successRate);
  dealIndex += 1;
  setHint(false);
  dealAnimating = true;
  resetTrickAnimation();
  syncDealInputs();
  syncUrl(fixedUrl);
  render();
  void loadDefenderClasses();
}

/** Fill in the deal's equivalence classes once the worker has computed them. */
function loadDefenderClasses(): Promise<void> {
  const current = problem;
  if (!current || current.defenderClasses) return Promise.resolve();
  if (defenderClassesLoad?.problem === current) return defenderClassesLoad.promise;
  const promise = session.loadDefenderClasses().then((loaded) => {
    if (loaded && problem === current) void refreshRate();
  });
  defenderClassesLoad = { problem: current, promise };
  return promise;
}

function syncDealInputs(): void {
  if (!problem) return;
  inputNorthEl.value = handText(problem.north);
  inputSouthEl.value = handText(problem.south);
  inputEntriesEl.value = formatEntries(problem.northEntries);
  inputTargetEl.value = String(problem.target);
  inputLeaderEl.value = problem.openingLeader === NORTH ? 'n' : 's';
}

function syncUrl(fixed: boolean): void {
  const url = new URL(window.location.href);
  const timing = url.searchParams.has('timing');
  if (fixed && problem) {
    url.searchParams.set('n', handText(problem.north));
    url.searchParams.set('s', handText(problem.south));
    url.searchParams.set('entries', formatEntries(problem.northEntries));
    url.searchParams.set('target', String(problem.target));
    url.searchParams.set('leader', problem.openingLeader === NORTH ? 'n' : 's');
  } else {
    url.search = '';
    if (timing) url.searchParams.set('timing', '1');
  }
  history.replaceState(null, '', url);
}

function resetTrickAnimation(): void {
  prevTrickSlots = new Map();
}

/** Build a problem from the cards typed in the setup row. */
async function applyFixedDeal(): Promise<void> {
  if (session.busy) return;
  const northText = inputNorthEl.value.trim();
  const southText = inputSouthEl.value.trim();

  try {
    if (!northText && !southText) {
      messageEl.textContent = '请先填写南北两家的牌，例如 北 AKJT7 / 南 9632。';
      return;
    }
    const north = hand(northText);
    const south = hand(southText);
    if ((north & south) !== 0) {
      messageEl.textContent = '南北两家不能有同一张牌。';
      return;
    }
    const entries = parseEntries(inputEntriesEl.value, 1);
    const leader: Seat = inputLeaderEl.value === 'n' ? NORTH : SOUTH;
    const targetText = inputTargetEl.value.trim();
    const wantedTarget =
      targetText === '' || /^(auto|自动)$/i.test(targetText)
        ? undefined
        : Number(targetText);
    if (wantedTarget !== undefined && !Number.isFinite(wantedTarget)) {
      messageEl.textContent = '目标墩数要填数字，留空则自动选择。';
      return;
    }
    pendingUrlFix = true;
    const outcome = await session.solveManual({
      north,
      south,
      northEntries: entries,
      openingLeader: leader,
      target: wantedTarget,
    });
    if (outcome === 'unsolvable') {
      messageEl.textContent = wantedTarget === undefined
        ? '这个牌型太普通（会退化成必然打成或必失），换一组试试。'
        : `这个目标无法达成或牌型无解，试试更低的墩数。`;
    }
  } catch {
    messageEl.textContent = '牌面格式不对：只用 2-9 / T / J / Q / K / A，例如 AKJT7。';
  }
}

async function newProblem(): Promise<void> {
  if (session.busy) return;
  const input = pendingQueryDeal;
  const fromQuery = input !== null;
  pendingQueryDeal = null;
  pendingUrlFix = fromQuery;

  // A slow deal is expected for hard holdings: fixed deals offer the 取消
  // control, and random deals are retried silently after ten seconds.
  if (fromQuery) await session.solveManual(input);
  else await session.newRandom();

  if (queryDeal.requested && !queryDeal.input) {
    messageEl.textContent = '指定牌型过于平凡或无法出题，已改为随机出题。';
  }
}

function retryProblem(): void {
  if (!problem || session.busy) return;
  const current = problem;
  setBusy(true);
  requestAnimationFrame(() => {
    game = new Game(current);
    game.routeAuthoritative = true;
    game.dynamicDefence = true;
    void warmUpRoute();
    game.applyMeasuredRate(current.successRate);
    setHint(false);
    dealAnimating = true;
    resetTrickAnimation();
    setBusy(false);
    render();
  });
}

function fileReport(reason: string, error?: unknown, elapsedMs?: number): void {
  const lines: string[] = [];
  lines.push('SuitLab 错误报告');
  lines.push(`时间: ${new Date().toISOString()}`);
  lines.push(`原因: ${reason}`);
  if (elapsedMs !== undefined) lines.push(`耗时: ${Math.round(elapsedMs)} ms`);
  if (problem) {
    lines.push('');
    lines.push('题目:');
    lines.push(`  北家: ${handText(problem.north)}`);
    lines.push(`  南家: ${handText(problem.south)}`);
    lines.push(`  南北张数: ${countOf(problem.north)}+${countOf(problem.south)}`);
    lines.push(`  目标: ${problem.target} (${problem.targetKind})`);
    lines.push(`  北家进手: ${problem.northEntries}`);
    lines.push(`  轮数上限: ${problem.roundLimit}`);
    lines.push(`  分布数: ${problem.layoutCount}`);
  }
  if (game) {
    lines.push('');
    lines.push('状态:');
    lines.push(`  status=${game.status}`);
    lines.push(`  tricksNS=${game.tricksNS}, tricksPlayed=${game.tricksPlayed}`);
    lines.push(`  leader=${SEAT_LABELS[game.leader]}`);
    lines.push(`  trick=${JSON.stringify(game.trick)}`);
    lines.push(`  possible=${game.possible.length}`);
    lines.push(`  northEntries=${game.northEntries}`);
    lines.push(`  message=${game.message}`);
    try {
      lines.push('');
      lines.push('视图:');
      lines.push(JSON.stringify(game.view(), null, 2));
    } catch {
      lines.push('  (view() 失败)');
    }
  }
  if (error instanceof Error) {
    lines.push('');
    lines.push('错误:');
    lines.push(error.stack ?? error.message);
  } else if (error !== undefined) {
    lines.push('');
    lines.push(`错误: ${String(error)}`);
  }

  const text = lines.join('\n');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  reportDownloadEl.href = URL.createObjectURL(blob);
  reportDownloadEl.download = `suitlab-report-${Date.now()}.txt`;
  reportReasonEl.textContent = reason;
  reportBodyEl.textContent = text;
  reportEl.classList.remove('hidden');
}

$('new').addEventListener('click', () => void newProblem());
$('retry').addEventListener('click', retryProblem);
$('retry-branch').addEventListener('click', () => {
  if (!game || session.busy) return;
  // Same defensive branch, first trick again.
  game.restart(game.branchPlan);
  game.applyMeasuredRate(problem?.successRate ?? 0);
  setHint(false);
  dealAnimating = true;
  resetTrickAnimation();
  render();
  void resumeDynamicDefence();
});
$('undo-card').addEventListener('click', () => {
  if (!game || session.busy) return;
  if (!game.undoCard()) return;
  setHint(false);
  dealAnimating = false;
  resetTrickAnimation();
  render();
  void refreshRate();
  void resumeDynamicDefence();
});
$('branch').addEventListener('click', () => {
  if (!game) return;
  if (game.nextBranch()) {
    game.applyMeasuredRate(problem?.successRate ?? 0);
    setHint(false);
    dealAnimating = true;
    resetTrickAnimation();
    render();
    void refreshRate();
  } else {
    messageEl.textContent = '没有更多分支了。';
  }
  // nextBranch() invalidates the position version even when no alternative
  // has been discovered. Replace any now-stale in-flight defensive request.
  void resumeDynamicDefence();
});
dealFormEl.addEventListener('submit', (event) => {
  event.preventDefault();
  void applyFixedDeal();
});
$('hint').addEventListener('click', () => {
  setHint(!showHint);
  render();
});
$('toggle-rate').addEventListener('click', () => {
  setStatVisibility({ ...statVisibility, rate: !statVisibility.rate });
});
$('toggle-best').addEventListener('click', () => {
  setStatVisibility({ ...statVisibility, best: !statVisibility.best });
});
$('toggle-history').addEventListener('click', () => {
  setStatVisibility({ ...statVisibility, history: !statVisibility.history });
});
$('report-close').addEventListener('click', () => reportEl.classList.add('hidden'));
cancelEl.addEventListener('click', () => session.cancel());

// A finished trick stays on the table; clicking anywhere collects it.
document.addEventListener('click', (event) => {
  if (!game || !game.awaitingClear || busy) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('button, a, input, form, pre, .modal')) return;
  if (game.clearTrick()) {
    render();
    void refreshRate();
    void resumeDynamicDefence();
  }
});

window.addEventListener('error', (event) => {
  fileReport('未捕获的运行时错误', event.error ?? event.message);
});

syncStatToggles();
void newProblem();

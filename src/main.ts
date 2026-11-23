import './style.css';
import { Card, cardsOf, countOf, hand, handText, labelOf } from './core/cards';
import { Game, MoveOption } from './core/game';
import { EAST, NORTH, SEAT_LABELS, SOUTH, WEST } from './core/dd';
import { Problem, generateProblem, problemFromHands } from './core/problem';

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
const dealNoEl = $('deal-no');
const dealKindEl = $('deal-kind');

let problem: Problem | null = null;
let game: Game | null = null;
let currentOptions: MoveOption[] = [];
let showHint = false;
let busy = false;
let dealIndex = 0;

/** Which of the two spoiler statistics the player wants to see. */
interface StatVisibility {
  rate: boolean;
  best: boolean;
}

const STAT_VISIBILITY_KEY = 'suitlab.statVisibility';

function loadStatVisibility(): StatVisibility {
  try {
    const raw = localStorage.getItem(STAT_VISIBILITY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StatVisibility>;
      return { rate: parsed.rate !== false, best: parsed.best !== false };
    }
  } catch {
    /* ignore unreadable storage */
  }
  return { rate: true, best: true };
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

function renderHand(seat: 'north' | 'south', mask: number, container: HTMLElement): void {
  const seatId = seat === 'north' ? '北 · North' : '南 · South';
  container.replaceChildren(seatLabel(seatId));

  const handDiv = document.createElement('div');
  handDiv.className = 'hand';

  const cards = cardsOf(mask).sort((a, b) => b - a);
  cards.forEach((card, index) => {
    const option = optionFor(seat === 'north', card);
    const classes: string[] = [];
    if (option) classes.push('legal');
    if (option?.entryLead) classes.push('entry-card');
    if (option && showHint && option.optimal) classes.push('hint');

    const button = makeButton(
      card,
      classes.join(' '),
      option ? () => void playCard(seat === 'north', card) : undefined,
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

function renderDefender(seat: 'west' | 'east', playedMask: number, container: HTMLElement): void {
  const title = seat === 'west' ? '西 · West' : '东 · East';
  container.replaceChildren(seatLabel(title));

  const played = cardsOf(playedMask).sort((a, b) => b - a);
  if (played.length > 0) {
    const log = document.createElement('div');
    log.className = 'play-log';
    for (const card of played) log.append(makeStaticCard(card, 'played mini'));
    container.append(log);
  }
}

function renderTrick(): void {
  if (!game) return;
  trickEl.replaceChildren();

  if (game.trick.length === 0) {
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
    return;
  }

  const bySeat = new Map<number, Card | null>();
  game.trick.forEach((card, index) => {
    bySeat.set((game!.leader + index) % 4, card);
  });

  const order: { seat: number; name: string }[] = [
    { seat: NORTH, name: 'north' },
    { seat: SOUTH, name: 'south' },
    { seat: WEST, name: 'west' },
    { seat: EAST, name: 'east' },
  ];

  for (const { seat, name } of order) {
    const slot = document.createElement('div');
    slot.className = `trick-slot ${name}`;
    if (!bySeat.has(seat)) {
      slot.classList.add('empty');
    } else {
      const card = bySeat.get(seat);
      if (card == null) {
        const discard = document.createElement('div');
        discard.className = 'void-marker';
        discard.textContent = '垫';
        slot.append(discard);
      } else {
        slot.append(makeStaticCard(card, 'played'));
      }
    }
    trickEl.append(slot);
  }
}

function renderStats(): void {
  if (!problem || !game) return;
  const view = game.view();
  const currentBest = view.status === 'playing' && game.northSouthToPlay
    ? `${Math.round(view.bestWinRate * 100)}%`
    : '—';

  const stats: { key: string; value: string; unit?: string; accent?: boolean; done?: boolean }[] = [
    { key: '目标', value: `≥ ${view.target}`, unit: '墩', accent: true },
    { key: '已得', value: `${view.tricksNS}`, unit: `/ ${problem.roundLimit} 墩`, done: view.tricksNS > 0 },
  ];

  if (statVisibility.rate) {
    stats.push({ key: '题目成功率', value: `${Math.round(problem.successRate * 100)}%` });
  }
  if (statVisibility.best) {
    stats.push({ key: '当前最优', value: currentBest });
  }

  stats.push(
    { key: '北家进手', value: `${view.northEntries}` },
    { key: '可能分布', value: `${view.possibleLayouts}`, unit: `/ ${problem.layoutCount}` },
  );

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

function renderMessage(): void {
  if (!game) return;
  messageEl.className = 'message';
  if (game.status === 'success') {
    messageEl.classList.add('success');
    messageEl.innerHTML = `<span class="stamp">达标</span>${game.message || '目标达成。'}`;
    return;
  }
  if (game.status === 'failed') {
    messageEl.classList.add('failure');
    const optimal = game.northSouthToPlay
      ? currentOptions.filter((o) => o.optimal)
      : [];
    const hint = optimal.length
      ? ` 最优牌：${optimal
          .map((o) => `${o.fromNorth ? '北' : '南'}${labelOf(o.card)}`)
          .join(' / ')}（成功率 ${Math.round(optimal[0].winRate * 100)}%）。`
      : '';
    messageEl.innerHTML = `<span class="stamp">未完成</span>${game.message}${hint}`;
    return;
  }

  if (game.canLeadFromNorth) {
    messageEl.textContent = '南家赢了上一墩：点南家牌继续，或点北家牌领出（消耗 1 个北家进手）。';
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
  const rate = statVisibility.rate ? ` · 首攻 ${Math.round(problem.successRate * 100)}%` : '';
  dealKindEl.textContent = `${problem.target} 墩${rate}`;
}

function render(): void {  if (!problem || !game) return;

  currentOptions = game.status === 'playing' ? game.options() : [];

  if (game.status === 'playing' && game.northSouthToPlay && currentOptions.length === 0) {
    fileReport('没有合法出牌但牌局仍在进行', new Error('empty options'));
    return;
  }

  renderStats();
  renderMasthead();
  renderHand('north', game.north, northEl);
  renderHand('south', game.south, southEl);
  renderDefender('west', game.westPlayed, westEl);
  renderDefender('east', game.eastPlayed, eastEl);
  renderTrick();
  renderMessage();
}

async function playCard(fromNorth: boolean, card: Card): Promise<void> {
  if (!game || game.status !== 'playing' || busy) return;
  const option = currentOptions.find((o) => o.fromNorth === fromNorth && o.card === card);
  if (!option) return;

  const started = performance.now();
  busy = true;
  busyEl.classList.remove('hidden');
  await nextFrame();

  try {
    game.play(fromNorth, card);
  } catch (error) {
    fileReport('出牌时发生异常', error);
    return;
  } finally {
    busy = false;
    busyEl.classList.add('hidden');
  }

  const elapsed = performance.now() - started;
  if (elapsed > 5000) {
    fileReport(`本步计算耗时 ${Math.round(elapsed)} ms，可能卡死`, undefined, elapsed);
    return;
  }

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
 */
function problemFromQuery(): { problem: Problem | null; requested: boolean } {
  const query = new URLSearchParams(window.location.search);
  const n = query.get('n');
  const s = query.get('s');
  if (!n || !s) return { problem: null, requested: false };
  try {
    const entries = Number(query.get('entries') ?? '1');
    const problem = problemFromHands(hand(n), hand(s), Number.isFinite(entries) ? entries : 1);
    return { problem, requested: true };
  } catch {
    return { problem: null, requested: true };
  }
}

const queryDeal = problemFromQuery();

async function newProblem(): Promise<void> {
  if (busy) return;
  busy = true;
  busyEl.classList.remove('hidden');
  await nextFrame();

  const started = performance.now();
  try {
    const result = queryDeal.problem ?? generateProblem();
    problem = result;
    game = new Game(result);
    dealIndex += 1;
    setHint(false);
    if (queryDeal.requested && !queryDeal.problem) {
      messageEl.textContent = '指定牌型过于平凡或无法出题，已改为随机出题。';
    }
  } catch (error) {
    fileReport('生成题目失败', error);
    return;
  } finally {
    busy = false;
    busyEl.classList.add('hidden');
  }

  if (performance.now() - started > 8000) {
    fileReport('生成题目耗时过长', undefined, performance.now() - started);
    return;
  }

  render();
}

function retryProblem(): void {
  if (!problem || busy) return;
  const current = problem;
  busy = true;
  busyEl.classList.remove('hidden');
  requestAnimationFrame(() => {
    game = new Game(current);
    setHint(false);
    busy = false;
    busyEl.classList.add('hidden');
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
$('report-close').addEventListener('click', () => reportEl.classList.add('hidden'));

window.addEventListener('error', (event) => {
  fileReport('未捕获的运行时错误', event.error ?? event.message);
});

syncStatToggles();
void newProblem();

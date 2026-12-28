"""Real-page regression checks against a Vite server on 127.0.0.1:5199.

Requires Python Playwright and Chromium. No solver responses are mocked: the
optional delay only postpones delivery from a real Web Worker to test races.
Reports and screenshots go to the ignored reports/ directory.

Start npm run dev -- --port 5199, then run python tests/browser/flows.py.
Use --case branches rapid-branch to repeat selected checks.
"""
import argparse
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8")
OUT = Path("reports/browser-flows")
OUT.mkdir(parents=True, exist_ok=True)
BASE_URL = 'http://127.0.0.1:5199'

AUDIT = """(() => {
  const Native = window.Worker;
  window.__solverAudit = [];
  window.__solverDelay = {};
  window.__solverDelayByRequest = {};
  window.Worker = class extends Native {
    constructor(...args) {
      super(...args);
      this.live = true;
      this.addEventListener('message', event => {
        const data = event.data;
        window.__solverAudit.push({direction:'received', at:performance.now(), data});
        setTimeout(() => {
          if (!this.live) return;
          window.__solverAudit.push({direction:'delivered', at:performance.now(),
            data:{type:data.type, requestId:data.requestId}});
          this.callback?.(event);
        }, window.__solverDelayByRequest[data.requestId] ?? window.__solverDelay[data.type] ?? 0);
      });
    }
    set onmessage(callback) { this.callback = callback; }
    get onmessage() { return this.callback; }
    postMessage(data, ...args) {
      window.__solverAudit.push({direction:'sent', at:performance.now(), data});
      return super.postMessage(data, ...args);
    }
    terminate() { this.live = false; return super.terminate(); }
  };
  localStorage.setItem('suitlab.statVisibility', JSON.stringify({rate:true,best:true,history:true}));
})()"""

SNAPSHOT = """() => ({
  north: [...document.querySelectorAll('#north .card')].map(e => +e.dataset.card),
  south: [...document.querySelectorAll('#south .card')].map(e => +e.dataset.card),
  trick: Object.fromEntries(['south','west','north','east'].map(seat => [seat,
    document.querySelector('#trick .'+seat+' .rank')?.textContent ||
    (document.querySelector('#trick .'+seat+' .void-marker') ? 'PASS' : null)])),
  history: [...document.querySelectorAll('.history-trick .v')].map(e => e.textContent),
  stats: Object.fromEntries([...document.querySelectorAll('#stats .stat')].map(e =>
    [e.querySelector('.k').textContent, e.querySelector('.v').textContent])),
  message: document.querySelector('#message').textContent,
  verdict: document.querySelector('#message .stamp')?.textContent || null,
  report: document.querySelector('#report:not(.hidden)') ? document.querySelector('#report-body').textContent : null,
  legal: [...document.querySelectorAll('#north .legal, #south .legal')].map(e =>
    ({seat:e.closest('.seat').id, card:+e.dataset.card, hint:e.classList.contains('hint')}))
})"""


class Flow:
    def __init__(self, browser, name, query):
        self.name = name
        self.page = browser.new_page(viewport={"width": 1450, "height": 1100})
        self.errors, self.states = [], []
        self.actions = []
        self.details = {}
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.on("dialog", lambda dialog: (self.errors.append(dialog.message), dialog.dismiss()))
        self.page.add_init_script(AUDIT)
        self.page.goto(BASE_URL + "/?timing=1&" + query)
        self.page.wait_for_load_state("networkidle")
        self.page.wait_for_function("""() => document.querySelector('#north .legal, #south .legal') &&
          !document.querySelector('#message').textContent.includes('预热') &&
          [...document.querySelectorAll('#stats .stat')].find(e => e.querySelector('.k').textContent === '当前最优')?.querySelector('.v').textContent !== '—'""", timeout=90000)
        self.initial = self.snap("initial")

    def snap(self, label):
        state = self.page.evaluate(SNAPSHOT)
        self.states.append({"label": label, **state})
        assert not state["report"], state["report"]
        assert not self.errors, self.errors
        return state

    def phase(self):
        self.page.wait_for_function("""() => document.querySelector('#report:not(.hidden)') ||
          document.querySelector('#message .stamp') ||
          document.querySelector('#north .legal, #south .legal') ||
          document.querySelectorAll('#trick .trick-slot:not(.empty)').length === 4 ||
          document.querySelector('#message').textContent.includes('分布')""", timeout=90000)
        return self.snap("ready")

    def play(self, seat, card, duplicate=1):
        self.actions.append({"kind": "play", "seat": seat, "card": card})
        before = self.snap("before-play")
        locator = self.page.locator(f'#{seat} .card.legal[data-card="{card}"]')
        assert locator.count() == 1, (seat, card, before)
        locator.evaluate("(el, n) => { for (let i=0; i<n; i++) el.click(); }", duplicate)
        total = len(before["north"]) + len(before["south"])
        self.page.wait_for_function("""total => document.querySelector('#report:not(.hidden)') ||
          document.querySelectorAll('#north .card, #south .card').length < total""", arg=total, timeout=90000)
        return self.phase()

    def collect(self):
        state = self.snap("before-collect")
        assert all(v is not None for v in state["trick"].values()), state
        assert state["verdict"] is None, state
        self.page.wait_for_timeout(120)
        assert self.snap("retained-trick")["trick"] == state["trick"], "trick auto-cleared"
        self.actions.append({"kind": "collect"})
        self.page.locator('.board').click(position={"x": 12, "y": 12}, click_count=3, delay=20)
        return self.phase()

    def optimal(self):
        if self.page.locator('#hint').inner_text() == '提示':
            self.page.locator('#hint').click()
        state = self.snap("hints")
        choices = sorted((move for move in state["legal"] if move["hint"]),
            key=lambda move: (move["seat"] != "south", move["card"]))
        assert choices, state
        return self.play(choices[0]["seat"], choices[0]["card"])

    def finish(self, expected=None, keep_rate=False, allow_warning=False):
        for step in range(40):
            state = self.phase()
            if state["verdict"]:
                if expected:
                    assert state["verdict"] == expected, state
                return state
            if '分布无法' in state["message"]:
                assert allow_warning and state['message'] == '分布无法继续题意。', state
                assert state['verdict'] is None, state
                return state
            if keep_rate:
                assert state["stats"]["当前最优"] == self.initial["stats"]["当前最优"], state
            if all(v is not None for v in state["trick"].values()):
                self.collect()
            else:
                self.optimal()
        raise AssertionError("did not finish within 40 actions")

    def save(self):
        self.states.append({"label": "final-screenshot", **self.page.evaluate(SNAPSHOT)})
        self.page.screenshot(path=str(OUT / f'{self.name}.png'), full_page=True)
        (OUT / f'{self.name}.json').write_text(json.dumps({"states": self.states, "details": self.details,
            "errors": self.errors, "worker": self.page.evaluate("window.__solverAudit")},
            ensure_ascii=False, indent=2), encoding="utf-8")
        self.page.close()


def run_case(browser, name):
    queries = {
        "normal": 'n=AT98&s=K432&entries=inf&target=4&leader=s',
        "early-target": 'n=AKQJT98&s=765432&entries=inf&target=1&leader=n',
        "mistake": 'n=KQJ84&s=T2&entries=inf&target=4&leader=s',
        "finite": 'n=KQJ84&s=T2&entries=1&target=4&leader=s',
        "zero": 'n=AQJT987&s=65&entries=0&target=7&leader=n',
        "branches": 'n=AQJ763&s=95&entries=1&target=6&leader=s',
        "rapid": 'n=AT98&s=K432&entries=inf&target=4&leader=s',
        "rapid-branch": 'n=AT98&s=K432&entries=inf&target=4&leader=s',
        "rapid-restart": 'n=AT98&s=K432&entries=inf&target=4&leader=s',
        "zero-stuck": 'n=AQJT987&s=65&entries=0&target=6&leader=n',
        "cooperation-akt532": 'n=AT532&s=KJ94&entries=inf&target=5&leader=s',
        "trivial-king": 'n=AQJT987&s=65&entries=0&target=7&leader=s',
        "trivial-queen": 'n=AKJT9&s=8765&entries=0&target=5&leader=n',
    }
    flow = Flow(browser, name, queries[name])
    try:
        if name == 'cooperation-akt532':
            prefixes = []
            for branch in range(5):
                state = flow.play('south', 11)
                assert state['trick']['west'] != 'PASS', state
                state = flow.play('north', 0)
                prefixes.append((state['trick']['west'], state['trick']['east']))
                if branch == 0:
                    assert state['trick']['east'] != 'PASS', state
                flow.finish('达标', keep_rate=True)
                if branch < 4:
                    flow.page.locator('#branch').click()
                    flow.phase()
            assert len(set(prefixes)) == 5, prefixes
            assert any(east == 'PASS' for _, east in prefixes), prefixes
            flow.details['first_trick_branches'] = prefixes
        elif name == 'trivial-king':
            prefixes = []
            for attempt in range(6):
                state = flow.play('south', 3)
                prefixes.append(state['trick']['west'])
                replies = flow.page.evaluate("window.__solverAudit.filter(e => e.direction==='received' && e.data.type==='rational-support').map(e => e.data)")
                assert 11 in replies[-1]['trivial'] and 11 in replies[-1]['branches'], replies[-1]
                if attempt == 0:
                    assert prefixes[-1] != 'K', prefixes
                if prefixes[-1] == 'K':
                    flow.finish('达标')
                    break
                # Discover only this node's alternatives. Finishing each early
                # branch would intentionally queue many deeper ordinary choices
                # that must ALSO precede the deferred root K.
                flow.page.locator('#branch').click()
                flow.phase()
            else:
                raise AssertionError(('postponed K became unreachable', prefixes))
            flow.details['west_prefixes'] = prefixes
            # Undo/replay a decision on the late mechanical branch, too.
            flow.page.locator('#undo-card').click()
            flow.phase()
            flow.finish('达标')
        elif name == 'trivial-queen':
            state = flow.play('north', 12)
            reply = flow.page.evaluate("window.__solverAudit.filter(e => e.direction==='received' && e.data.type==='rational-support').at(-1).data")
            assert 10 in reply['trivial'] and None in reply['trivial'], reply
            assert 10 in reply['branches'] and None in reply['branches'], reply
            assert state['trick']['east'] not in ('Q', 'PASS'), state
            flow.finish('达标', keep_rate=True)
        elif name == 'normal':
            flow.play('south', 11)  # a different tied-optimal opening, South K
            final = flow.finish('达标', keep_rate=True)
            original_actions = list(flow.actions)
            last_decision = next(state for state in reversed(flow.states) if state['label'] == 'before-play')
            flow.page.locator('#undo-card').click()
            restored = flow.phase()
            for field in ('north', 'south', 'history', 'trick', 'stats'):
                assert restored[field] == last_decision[field], (field, restored, last_decision)
            flow.finish('达标', keep_rate=True)
            flow.page.locator('#retry-branch').click()
            flow.phase()
            for action in original_actions:
                if action['kind'] == 'collect':
                    flow.collect()
                else:
                    flow.play(action['seat'], action['card'])
            assert flow.snap('replayed-same-branch')['history'] == final['history']
        elif name == 'early-target':
            final = flow.finish('达标', keep_rate=True)
            assert len(final['history']) == 7, final
            assert not final['north'] and not final['south'], final
            assert any(state['label'] == 'before-collect' and len(state['history']) < 7 and
                int(state['stats']['已得'].split('/')[0]) >= 1 and state['verdict'] is None
                for state in flow.states), 'fixture did not reach the goal before the last trick'
        elif name == 'mistake':
            flow.play('south', 8)
            flow.play('north', 2)  # deliberately follow 4, rather than a picture
            flow.finish('未达标')
        elif name in ('finite', 'zero'):
            flow.finish('达标', keep_rate=True)
        elif name == 'branches':
            prefixes = []
            for branch in range(4):
                state = flow.play('south', 3)
                prefixes.append(state['trick']['west'])
                flow.details['west_prefixes'] = list(prefixes)
                flow.finish('达标' if branch == 0 else None, allow_warning=branch > 0)
                flow.page.locator('#branch').click()
                state = flow.phase()
                assert state['north'] == flow.initial['north'] and state['south'] == flow.initial['south'], state
            assert set(prefixes) == {'K', '2', '8', 'T'}, prefixes
        elif name == 'rapid-branch':
            flow.page.evaluate("window.__solverDelay['rational-support'] = 800")
            flow.page.locator('#south [data-card="0"]').click()
            flow.page.wait_for_function("window.__solverAudit.some(e => e.direction==='sent' && e.data.type==='rational-support')", timeout=60000)
            # No branch has been discovered yet. Asking for another one must
            # leave the current defensive turn live, even if no branch exists.
            flow.page.locator('#branch').evaluate('(el) => { for (let i=0; i<3; i++) el.click(); }')
            flow.page.wait_for_function("document.querySelector('#north .legal') || document.querySelector('#report:not(.hidden)')", timeout=10000)
            state = flow.snap('branch-during-pending-defence')
            assert state['trick']['west'] is not None, state
            flow.page.evaluate("window.__solverDelay = {}")
            flow.finish('达标', keep_rate=True)
        elif name == 'rapid-restart':
            flow.page.evaluate("window.__solverDelay['optimal-route'] = 1000")
            count = flow.page.evaluate("window.__solverAudit.filter(e => e.direction==='sent' && e.data.type==='optimal-route').length")
            flow.page.locator('#south [data-card="11"]').click()  # forced alternate route is in flight
            flow.page.wait_for_function("n => window.__solverAudit.filter(e => e.direction==='sent' && e.data.type==='optimal-route').length > n", arg=count, timeout=60000)
            flow.page.locator('#retry').evaluate('(el) => { el.click(); el.click(); }')
            flow.page.wait_for_function("n => window.__solverAudit.filter(e => e.direction==='sent' && e.data.type==='optimal-route').length >= n + 3", arg=count, timeout=60000)
            latest = flow.page.evaluate("window.__solverAudit.filter(e => e.direction==='sent' && e.data.type==='optimal-route').at(-1).data.requestId")
            flow.page.evaluate("id => window.__solverDelayByRequest[id] = 2500", latest)
            deadline = time.monotonic() + 30
            while True:
                # Read the barrier and delivery flag in one JS task. Otherwise
                # a legitimate delivery between two reads makes this test flaky.
                observation = flow.page.evaluate("id => ({ state: (" + SNAPSHOT + ")(), pending: "
                    "!window.__solverAudit.some(e => e.direction==='delivered' && e.data.requestId===id) })", latest)
                if not observation['pending']:
                    break
                assert time.monotonic() < deadline, 'new deal warm-up timed out'
                state = observation['state']
                flow.states.append({"label": "latest-warm-up-still-pending", **state})
                assert not state['report'] and not flow.errors, state
                assert '预热' in state['message'], state
                assert state['north'] == flow.initial['north'] and state['south'] == flow.initial['south'], state
                flow.page.wait_for_timeout(100)
            flow.page.evaluate("window.__solverDelay = {}; window.__solverDelayByRequest = {}")
            flow.phase()
            flow.finish('达标', keep_rate=True)
        elif name == 'zero-stuck':
            for attempt in range(16):
                state = flow.play('south', 3)  # finesse Q, then finesse again
                if state['trick']['west'] in ('K', 'PASS'):
                    flow.page.locator('#branch').click()
                    flow.phase()
                    continue
                state = flow.play('north', 10)
                if state['trick']['east'] == 'K' or '分布无法' in state['message']:
                    flow.page.locator('#branch').click()
                    flow.phase()
                    continue
                flow.collect()
                state = flow.play('south', 4)
                if '分布无法' in state['message']:
                    flow.page.locator('#branch').click()
                    flow.phase()
                    continue
                state = flow.play('north', 9)
                if state['verdict'] or all(v is not None for v in state['trick'].values()):
                    assert state['verdict'] is None, state
                    assert all(v is not None for v in state['trick'].values()), state
                    state = flow.collect()
                    assert state['verdict'] == '未达标', state
                    break
                flow.page.locator('#branch').click()
                flow.phase()
            else:
                raise AssertionError('did not reach the zero-entry losing branch')
        elif name == 'rapid':
            state = flow.play('south', 0, duplicate=6)
            assert len(state['north']) + len(state['south']) == 7, state
            flow.page.locator('#undo-card').click()
            flow.phase()
            assert flow.snap('undone')['north'] == flow.initial['north']
            assert flow.snap('undone')['south'] == flow.initial['south']
            # Delay a real defence answer, then undo before it can be applied.
            flow.page.evaluate("window.__solverDelay['rational-support'] = 500")
            sent = flow.page.evaluate("window.__solverAudit.filter(e => e.direction==='sent' && e.data.type==='rational-support').length")
            flow.page.locator('#south [data-card="0"]').click()
            flow.page.wait_for_function("n => window.__solverAudit.filter(e => e.direction==='sent' && e.data.type==='rational-support').length > n", arg=sent, timeout=60000)
            stale = flow.page.evaluate("window.__solverAudit.filter(e => e.direction==='sent' && e.data.type==='rational-support').at(-1).data.requestId")
            flow.page.locator('#undo-card').evaluate('(el) => { for (let i=0; i<6; i++) el.click(); }')
            flow.page.wait_for_function("id => window.__solverAudit.some(e => e.direction==='delivered' && e.data.requestId===id)", arg=stale, timeout=60000)
            state = flow.snap('undone-before-answer')
            assert state['north'] == flow.initial['north'] and state['south'] == flow.initial['south'], state
            assert all(v is None for v in state['trick'].values()), state
            assert state['stats'] == flow.initial['stats'], state
            flow.page.evaluate("window.__solverDelay = {}")
            flow.finish('达标', keep_rate=True)
        print(json.dumps({"case": name, "passed": True, "states": len(flow.states)}, ensure_ascii=False), flush=True)
    finally:
        flow.save()


def main():
    global BASE_URL
    parser = argparse.ArgumentParser()
    cases_all = ['normal', 'early-target', 'mistake', 'finite', 'zero', 'branches', 'rapid', 'rapid-branch', 'rapid-restart', 'zero-stuck', 'trivial-king', 'trivial-queen', 'cooperation-akt532']
    parser.add_argument('--case', nargs='+', choices=[*cases_all, 'all'], default=['all'])
    parser.add_argument('--port', type=int, default=5199)
    args = parser.parse_args()
    BASE_URL = f'http://127.0.0.1:{args.port}'
    cases = cases_all if 'all' in args.case else args.case
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            for name in cases:
                run_case(browser, name)
        finally:
            browser.close()


if __name__ == '__main__':
    main()

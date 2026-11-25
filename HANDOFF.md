# SuitLab

> 2026-11-25 更新。`codex/mixed-defence-beliefs` 已合回 `master`；第 1–8 节记录首次交接时的历史状态，当前进度以第 11–13 节为准。
> 下一个接手者先读 `AGENTS.md`；界面文案硬规则仍然有效。
>
> **接手时先看第 11 节：任务 1–7 已完成，遗留项与验证记录都在那里。**

## 1. 工作位置

- 主仓库：`D:\A0_bridge\BridgeSoftware\test\Suitplay_tester`
- 历史隔离 worktree：`D:\A0_bridge\BridgeSoftware\test\Suitplay_tester\.worktrees\mixed-defence-beliefs`（保留，相关提交已合回 `master`）。
- 当前主工作树分支：`master`。以下第 2–8 节不再是待办清单。

## 2. 已确认的算法结论

SuitPlay 的核心不是“每个分布挑一张防守牌再做标量贝叶斯搜索”，而是完整策略集合/前沿：

1. 终局生成按隐藏分布索引的结果向量。
2. 南北节点合并可选打法，保留非支配结果。
3. 东西节点枚举可见防守牌；庄家的完整条件策略确定后，同一分布可在多个防守观察分支中出现，东西方对重叠分布取庄家较差结果。
4. 最后才用空位概率权重评价目标成功率。

关键例子：

- 东家可能为单张 Q、单张 J、或 QJ 双张，权重分别为 2.83、2.83、3.39。
- 庄家完整策略：
  - Q/J 后都飞：5.66
  - Q/J 后都击落：3.39
  - 一边飞一边击落：2.83（QJ 选择使庄家失败的那张大牌）
- 因此 SuitPlay 选择“两边都飞”不需要假设 Q/J 各 50%。

反编译证据在 `SuitPlay.exe.c`：

- `FUN_00481c9c`：整数分布权重。
- `FUN_00484df0`：策略集合并与支配剪枝。
- `FUN_00484ec4`：策略集合笛卡尔组合。
- `FUN_004850ac` / `FUN_00485464`：南北合法牌递归。
- `FUN_004851f4` / `FUN_00485694`：东西合法牌递归。
- `FUN_004878b8`：最终按权重统计目标成功率。
- RTTI 字符串：`TEval`、`TTerm`、`TFactor`、`TStratSet`、`TProbStrat`。

详细设计：

- `docs/superpowers/specs/2026-11-24-mixed-defence-beliefs-design.md`
- `docs/superpowers/plans/2026-11-24-suitplay-strategy-frontier.md`

## 3. 已提交的策略前沿基础

最近相关提交：

```
6b605fd feat: add strategy frontier primitives
af6ee99 feat: combine adversarial observation branches
3bd35a0 feat: evaluate complete conditional strategies
974ce22 docs: design cancellable solver worker
802d300 docs: plan cancellable solver worker
be53ff2 feat: define solver worker protocol
```

已提交文件：

- `src/core/frontier.ts`
- `src/core/strategy-frontier.ts`
- `tests/frontier.test.ts`
- `tests/strategy-frontier.test.ts`
- `src/core/solver-protocol.ts`
- 相应设计/实施计划

已验证：

```
npm test -- tests/frontier.test.ts tests/strategy-frontier.test.ts
# 10 tests passed（最后一次在 evaluationKey 修改前为 10；修改后也单独跑过并通过）

npm test -- tests/solver-protocol.test.ts
# 4 tests passed
```

## 4. 历史快照：当时未提交的精确 LineSolver 改动（现已提交）

`src/core/line.ts` 有约 120 行未提交改动：

- `probability()`、`probabilityFor()`、`openingMoves()` 已切换到 `frontierSearch`。
- 终局使用全分布 `Int8Array` 成败向量。
- 南北节点使用 `unionFrontiers`。
- 东西节点按每张可见防守牌建立分支；同一分布可进入多个合法牌分支；组合时用 `adversarialMerge` 对重叠分布取最小值。
- 仍保留旧 `search / defenderValue / winSet`，所以当前是过渡状态。
- **重要：`successSet()` 仍走旧算法，与新概率算法不一致，不能当成完成。**

未提交的 `src/core/frontier.ts` 变更：

- `evaluationKey()` 改为只按 outcome 向量去重，不再包含策略标签。
- 原因：不同标签但相同结果的策略必须折叠，否则前沿爆炸。
- `tests/frontier.test.ts` 增加了对应测试，已红→绿验证。

## 5. 已取得的真实牌例结果

用未提交的精确前沿实现验证：

### 已通过

```
AKT82 | 64，目标 4：50.0621%
AT98  | K432，目标 4：9.0435%
KT83  | AJ74，目标 4 总体：52.8261%
KT83  | AJ74，目标 3：100%
AKT82 | 64，目标 3：90.7763975%
```

`AKT82|64` 目标 3 的旧测试值 `90.3727%` 是错的；用户最初 SuitPlay 截图显示 `90.7764%`。未提交测试已改为 `0.907764`。

### KT83 首攻 7 的重要修正

新前沿得到：

```
7 首攻：42.3913043%
```

旧测试是 `42.9565%`。调试脚本 `debug/kt83_frontier_diff.ts`（被 gitignore）比较了成功集合，证明旧数值把互不兼容的防守观察分支拼成一条线；不是单纯少/多一个分布。未提交测试已改为 `0.423913`。

曾尝试只保留双明手最优防守牌，结果仍为 `42.3913%`，所以差异不是“是否保留双明手较差防守牌”。该临时尝试已撤回，当前前沿仍枚举所有合法防守牌。

### 尚未完成

`AQ86|93` 目标 2 的精确运行超过 4 分钟，被手动中止，没有取得结果。用户补充：SuitPlay 处理该牌也约需一分钟，因此这是固有的策略前沿膨胀，但 TypeScript 当前实现仍偏慢。

不要声称完整基准已通过。

## 6. 历史快照：当时的测试状态（现已变化）

最后明确运行的红测试：

```
npm test -- tests/line-snapshot.test.ts
```

结果：2 项按预期失败，因为尚未实现：

- `LineSolver.snapshot()`
- `LineSolver.fromSnapshot()`
- `problemToPayload()`
- `problemFromPayload()`

`tests/line-snapshot.test.ts` 是未跟踪文件，已经完成 TDD 的 RED 阶段，下一步应实现最小快照功能。

没有运行完整 `npm test`，也没有运行最终 `npm run build`。

## 7. 后台求解与取消：用户已确认

用户确认：

- 手动牌例：后台继续精确计算，可随时取消。
- 随机出题：单次墙钟超时 **10 秒**，超时静默换题。
- 不返回截断/近似概率。
- 新界面文字只允许必要的最短 `取消`。

设计与计划：

- `docs/superpowers/specs/2026-11-24-cancellable-solver-worker-design.md`
- `docs/superpowers/plans/2026-11-24-cancellable-solver-worker.md`

已提交 Task 1：

- `src/core/solver-protocol.ts`
- `tests/solver-protocol.test.ts`
- 常量 `RANDOM_SOLVE_TIMEOUT_MS = 10_000`

Worker 设计的关键点：

- CPU 求解放入 Web Worker。
- 取消通过 `worker.terminate()` 保证立即生效。
- 每个请求有 `requestId`，迟到结果必须丢弃。
- 随机题超时后终止 Worker、创建新 Worker、静默重试。
- `Problem.line` 是类实例，不能直接 structured-clone。
- Worker 必须返回可克隆的 `LineSolverSnapshot`；主线程从快照恢复预热缓存，不能重新跑根搜索。

## 8. 历史快照：当时的下一步（现已完成）

按顺序：

1. **不要重新写测试。** 直接从 `tests/line-snapshot.test.ts` 的 RED 状态继续。
2. 在 `src/core/line.ts` 实现：
   - `LineSolverSnapshot`
   - `snapshot()`
   - `LineSolver.fromSnapshot()`
   - 至少序列化 `layouts / weights / target / northEntries / tieBreak / openingLeader / frontierMemo`
3. 在 `src/core/problem.ts` 实现：
   - `problemToPayload()`
   - `problemFromPayload()`
4. 把 `ProblemPayload.lineSnapshot` 从 `unknown` 收紧为 `LineSolverSnapshot`。
5. 运行：
   ```
   npm test -- tests/line-snapshot.test.ts
   npm test -- tests/frontier.test.ts tests/strategy-frontier.test.ts tests/solver-protocol.test.ts
   ```
6. 提交快照检查点后，再执行 Worker endpoint / client / UI 任务。
7. 回到策略前沿计划时，必须修复 `successSet()` 与新前沿不一致的问题，并决定如何从最优完整策略恢复运行时防守支持。

## 9. git 状态

分支 `codex/mixed-defence-beliefs` 的工作已全部提交，并已合回 `master`（worktree 目录 `.worktrees/mixed-defence-beliefs` 保留）。
`src/core/line.ts` 现在只有一条求解路径（策略前沿）；旧的双明手式 `search`/`winSet`/`defenderValue` 已删除。

## 10. 约束与注意事项

- 遵守 `AGENTS.md`：未经明确许可不增加解释性界面文案。
- 用户已明确许可的新增文字只有最短 `取消`。
- 一墩结束后的收牌交互等既有规则不变。
- 不要用预算耗尽后返回当前最佳值的方式伪装精确结果。
- 随机出题 10 秒超时是墙钟行为；测试必须用 fake worker/fake timer，不要真的等待 10 秒。
- 手动牌例没有普通超时，只有用户取消和极端安全故障。

## 11. 第 8 节任务的完成情况（2026-11-24）

第 8 节列的 7 步全部完成，其中第 7 步（`successSet()` 一致性）已修复：

| 提交 | 内容 |
|---|---|
| `4484ced` | `line.ts` 切换到完整条件策略前沿（精确 SuitPlay 算法） |
| `a8501be` | 快照层：`LineSolverSnapshot`、`snapshot()`/`fromSnapshot()`、`problemToPayload()`/`problemFromPayload()` |
| `90b61c4` | Worker 端点 `src/solver.worker.ts`；`mulberry32` 抽到 `src/core/rng.ts` |
| `f191782` | `src/solver-client.ts`：取消即 terminate、迟到结果丢弃、随机题 10 秒墙钟重试 |
| `6f0db9c` | `src/problem-session.ts`：新题解出前保留当前牌局，取消不动牌局 |
| `aad539f` | 界面接入 Worker，「取消」按钮只出现在手动出题的遮罩里 |
| `f4e3326` | `successSet()` 改用前沿策略，与 `probability()`/`openingMoves()` 同源 |

一致性测试（`tests/line-consistency.test.ts`）钉住了这次的修复：

```
KT83|AJ74 目标 4：根节点 successSet 加权 = probability() = 0.528261
                  首攻 7 之后 successSet 加权 = openingMoves(7) = 0.423913
```

验证记录（详细数据见 `docs/superpowers/plans/2026-11-24-cancellable-solver-worker.md` 末尾）：

```
聚焦套件 54 passed（含 game 5 项 91 s）
构建 ✓ 产出 dist/assets/solver.worker-*.js
浏览器：?n=KT83&s=AJ74&entries=inf&target=4 -> 4 墩 · 52.83%；新题 -> 随机新局；无控制台报错
```

### 遗留

1. `tests/problem.test.ts` 的精确基准（`AQ86|93` 目标 2 等）**单跑就要 10 分钟以上**（曾观察到超过 30 分钟），不能放在默认 `npm test` 路径上；用户已决定"跑不完就不跑"（随机出题本身有 10 秒上限，不会卡住用户）。若要恢复 CI，请拆成环境变量开启的重型套件，不要降低断言强度。
   `vite.config.ts` 里已把 `.worktrees/**` 排除出 vitest，否则项目内 worktree 的测试副本会让每个套件跑两遍。
2. `src/core/belief.ts`（贝叶斯信念模块）与 `tests/belief.test.ts` 目前没有被主流程使用，是那次"混合防守信念"实验的产物；要么接入，要么在下一轮清理时删掉。
3. `debug/` 下的脚本被 gitignore，其中 `kt83_frontier_diff.ts`、`ui_worker_smoke.py`、`ui_master_smoke.py`、`strip_legacy_path.py` 是本次调查的工具。

## 12. 2026-11-24 第二轮（指标口径 / 等价类 / 性能）

### 已完成

| 提交 | 内容 |
|---|---|
| `7821edd` | 「当前最优」= 暴露线在**全部**分布上的全局成功率（已被观察排除的分支按最优继续），因此单调不升、从题目成功率开始 |
| `8dbdc70` | 指标移入 Worker（`measure-line`/`line-rate`、`solverId` 注册表）；红线与两格同源；东西已出牌不再显示 |
| `834f84c` | 防守等价类随题下发；`下一分支` 按等价类去重；强制路径改为**可见状态签名**匹配 |
| `25e9dbc` | 等价类改为 Worker **惰性**计算（出题不再等 5~13 秒） |
| `a4ec82b` | 等价类到货前「当前最优」显示 `—` |
| `79f6132` | `options()` 按状态缓存；UI 渲染改用 `legalMoves()`；`play()` 不再枚举全部候选；记忆不再整表清空 |

关键结论：

- 「当前最优」**不能用"开局最优线的逐分布结果"顶替已排除分布**——那条线是加权最优、不是逐分布上界，会让指标回升（用户实测 45.06% → 48.45%）。正确写法是纯粹的 `rateAlongPath`：分母恒为全部分布，排除分支自然按最优继续。
- 等价类：防守牌按"交换后每个目标的最优线获胜集合都不变"归并；已与 SuitPlay 表对拍（`AKT83|52 → QJ/9/764`、`KT83|AJ74 → Q/9652`）。
- 记忆必须活到本题结束：原先 `frontierMemo.size > 200_000 → clear()` 让 `AKT83|5`（128 布局）每次点击都从零重算，出题 49 s、点击 48 s。改为"超过 500k 只淘汰最旧 1/10"后，出题 49 s → 14 s。

性能现状（同机，`Game.randomiseTiesByDefault` 关）：

```
AKT83|5 : 出题 14 s   options 1 ms（缓存）   play#1 113 ms   play#2 11.4 s
AKT83|52: 出题 4.6 s  options 0 ms           play#1  98 ms   play#2  2.4 s
```

### 遗留：把棋局引擎移入 Worker

**进度（2026-11-24 第三节）**：第 1、2、4 步已完成并测试通过，界面仍走本地引擎，所以这些都是纯增量、无回归风险。

- `src/core/game-host.ts`：`GameHost` + `GameCommand` + `GameViewData`。`GameViewData` 覆盖 UI 需要的一切（手牌、`legalMoves`、`tricks`、`tricksNS`、`northEntries`、`status`、`message`、`deviation`、`bestWinRate`、`measuredRate`、`awaitingClear`、`hasMoreBranches`…），全部可结构化克隆（测试里用 `structuredClone` 校验）。
- 协议：`game-view`（取当前视图）/`game-command`（`play | clear | undo | restart | branch`）→ 响应 `game-view`；Worker 的 `SolverRegistry.host(solverId)` 惰性创建并以 `solverId` 缓存该局的 `GameHost`。
- 预热（第 4 步）：`GameHost.prefetch()` 在每次出视图后调用 `options()` + `bestRate()`，把下一次 `play()` 要用的两次求值提前灌进记忆；等价类未到货时跳过（签名会变）。
- 测试 `tests/game-host.test.ts`（4 项）：整局驱动（含逐墩收牌、打满整门花色）、`awaitingClear` 期间不提供着法、协议视图与本地 `GameHost` 一致、预热不改变视图且 `options()` 命中缓存。

**还差**：第 3 步（`main.ts` 改为命令转发 + 按 `GameViewData` 渲染，删除页面里的 `Game` 与 `LineSolver`）、第 5 步（等价类改在 Worker 内直接调用）、第 6 步（浏览器整局验收）。**第 3 步是风险最大的一步，必须与 `tests/game*.test.ts` 的调用形态一起改，不要提交中间态。**

第 3 步清单（按此顺序做，每步都能单独验证）：

1. `ProblemSession` 增 `view()` / `command(cmd)`：转发 `game-view`/`game-command`，把 `GameViewData` 交给 `main.ts`。
2. `main.ts` 删除 `game: Game` 与 `currentOptions`/`currentMoves`，改为持有 `lastView: GameViewData`；`render()` 只读 `lastView`（手牌、`legalMoves`、`tricks`、`status`、`message`、`deviation`、`bestWinRate`）。
3. 所有按钮改成 `void send({type:'play'|...})`；`playCard`/收牌/回退/重来/下一分支都走命令。
4. 「提示」仍需要评分列表：给协议加 `game-options`（返回 `options()` 的数组）或在 `GameViewData` 里按需带上 `optimal` 标记。
5. 「复现牌型」表单与 `fileReport` 只依赖 `problem`，保持原样。
6. 测试：`game.test.ts`、`game-collect.test.ts`、`game-history.test.ts`、`game-metric.test.ts` 改为经 `GameHost` 调用（多数断言可直接复用 `GameViewData` 字段）。
7. 验收：`AKT83|5`、`AKT83|52` 每次点击（含首次到新状态）≤ ~100ms；整局无控制台报错。

**为什么值得做**：`play()` 仍有主线程计算——`successSet(possible, after)`（判断合作/背叛）与 `bestRate()`（判断是否最优）各一次前沿求解，加上 `choiceForDefence()` 里对每个候选牌 × 每个分布调用 `DoubleDummySolver.solve()`。对 128 布局的牌型，**第一次走到新状态**仍要等约 11 秒（同状态重复点击已被记忆覆盖）；终局那次测量最长约 10 秒（期间显示 `—`）。

**设计要点**：Worker 侧持唯一 `Game` 实例与预热好的 `LineSolver`；页面不再实例化 `LineSolver`（省一份记忆）。`Main` 变成"输入转发 + 渲染"。预热：Worker 在每次出完视图后，对当前节点每个合法着法算一次 `bestRate`/`successSet`，玩家点击时命中记忆即可瞬时返回。注意保持：一墩打完点击收牌（含最后一墩）、`回退一张牌`、`下一分支`（并列顺序不变）、失败只在打完后给结论、`AGENTS.md` 文案规则。

**风险**：跨线程的 `history`/快照要保持；`Math.random()` 的并列分支随机化会改成 Worker 内随机（沿用现有 seed 策略）；`game.test.ts`、`game-collect.test.ts`、`game-history.test.ts`、`game-metric.test.ts` 需要改调用形态。

## 13. 2026-11-24/25 第三轮：判分理论、防守语义、剩余工作

### 13.1 本轮提交

| 提交 | 内容 |
|---|---|
| `7e7a748` | 每一墩（含达到目标的最后一墩）都留在桌上等收牌，结论在收牌时给 |
| `913aed9` | 达到目标后仍打完整门花色；终局测量在飞时「当前最优」显示 `—` |
| `981a31d` | 「下一分支」任何位置都常驻可用 |
| `5b5f254` | 钉分布时从收窄过的 `possible` 退到「只受已亮牌约束」的集合（后手失误也能抓） |
| `6346637` | 防守并列时先「少让墩」（避免白送 QJ），再按节点打乱 |
| `b2d20c0` → `fe0aa69` | **已回滚**：曾按「双明手最优」过滤评价信念，见 13.3 的红线 |
| `bcdcf3c` / `7c2c079` | 引擎入 Worker 第 1、2、4 步：`GameHost` + `game-view`/`game-command` + 预热 |

### 13.2 判分理论（待逐分布验证的假设）

\[
v_\pi(D)=\min_{\delta}T(\pi,\delta,D),\qquad
P^*(g)=\max_{\pi}\sum_D p(D)\,\mathbf 1[v_\pi(D)\ge g]
\]

- π = 庄家的**完整条件策略**（只依赖已看到的牌）；D = 真实分布；δ = 该分布下的防守打法。
- “先固定 π，再逐分布取最坏防守”是用于对拍的假设；表中每个数字是否真是该路线下的**最低可得墩数**尚未证实，见 13.7 的反例调查。不能仅凭 A1/B6 一行把整个表解释成逐分布 `min`。
- 验收牌例 `AQJT987 | 65`（entries 0），SuitPlay 表：

```
Kxxx-  1  4.78%  A3 B3     Kxx-x  3 18.65% A7 B2
Kx-xx  3 20.35%  A7 B7     K-xxx  1  6.22% A7 B7
xxx-K  1  6.22%  A6 B6     xx-Kx  3 20.35% A1 B6
x-Kxx  3 18.65%  A2 B2     -Kxxx  1  4.78% A2 B2
```

  目标 7 → 选 A（45.2174%）；目标 6/5/4 → 选 B（均为 53.1304%）；目标 3 → B（57.9130%）；目标 2 → B（100%）。
  关键行 `W43 EK2`：A=1、B=6，与“对 A：东家第一次放小、第二次才吃 K；对 B：东家立即吃 K”相符。但这只是一个分布的对拍，尚不足以确定 SuitPlay 对所有分布的防守判定规则。

### 13.3 由此确定的三条硬约束（不要违反）

1. **不得用"是否双明手最优"预筛可能分布**。反例：`北 AQJT987 / 南 65 / 西 43 / 东 K2`，南出 5、西出 4、北出 Q 时，东家**放小 2**（扣住 K）是完全正常的防守，必须保留这个可能。凭空剪掉它等于给玩家一条推理（违反 `AGENTS.md` 的"不加提示"精神）。→ `b2d20c0` 因此回滚。
2. **不存在脱离庄家 π 的统一最优防守**：同一分布的防守选择会随着庄家后续路线而改变。`min_δ T(π,δ,D)` 是待验证的严格口径，不能先假定 SuitPlay 表每一格都按它取最小值。任何"先取全局最优防守、再等概率随机"的说法都必须先说明针对哪条 π。
3. **中途换钉住的分布，不能沿用原表的保证值**：随机防守后重算后验再改 π，必须重新分析双方策略。引擎目前不在中途改 D；"万劫不复"若要以 `v_π(D) < 目标` 保证，须先验证整条 π 与表的逐分布口径。

### 13.4 与实现的一处口径差异（必须记住，别混用）

现状「当前最优 / 强制路径」算的是 **"已打出的前缀 + 之后最优"**（给了庄家观测后偏离的自由），而表里的 `v_π(D)` 是 **整条 π 固定 + 逐分布最坏防守**。「当前最优」是跨分布的加权成功率，`v_π(D)` 是指定分布的墩数，两者不能直接比较。即使输出当前求解器选中的逐分布结果，加权最优策略也不保证在每个分布上优于固定路线 π。

要做表级对拍，必须把 π 的**全部后续（含条件分支）**编码进强制路径；`ForcedStep` 已支持按可见状态签名匹配，目前只填了"已发生"的部分。

### 13.5 历史卡点：第一版 `v_π(D)` 对照器（`debug/plan_value_check.ts`，gitignore）

已按 13.2 的公式搭了独立小搜索（π 固定、逐分布 `min_δ`），但**第一版结果错误**（所有分布 A≈B≈5-6 墩，与表里的 A1/B6、A7/B2 完全不符）。两处待修：

1. **π 的选牌逻辑**：判断"本墩南北是否已出牌"的表达式写错了，飞牌/兑现分支没按预期触发。要改写成显式状态机：`(本墩已出牌, K 是否已见, 上一墩谁赢) → 出哪张`。
2. **`entries: 0` 的领出/进手模型从未对拍过**：我们过去所有通过的 SuitPlay 对拍（`AKT83|52`、`KT83|AJ74`）都是 `entries: ∞`。表中 `W43 EK2 → A=1`（"南家缺门、北家没有进手，庄家停在 1 墩"）依赖 `entries: 0` 的语义，需按 SuitPlay 行为校准我们 `resolveTrick`/`nextLead` 的领出规则。

**原定执行顺序（已被 13.7 的部分对拍结果修订）**：

1. π 写成显式状态机，先用 `entries: ∞` 的已知牌例回归对照器（`AKT83|52`、`KT83|AJ74`），确认对拍能力可信。
2. 用 13.2 那张表的 A 列逐行校准 `entries: 0` 领出模型（`W43 EK2` 必须 A=1）。
3. 两条都对齐后，才把引擎的防守改成"针对已实现 π、在该分布上取 `min_δ`"（替换现在"聚合最小 + 事后钉分布"），判定改为"最终墩数 vs 目标"。

### 13.6 仓库状态

- 此处为 2026-11-24 的状态快照：当时 `master` 干净，测试 `game.test.ts`/`game-collect.test.ts`/`game-history.test.ts`/`game-host.test.ts`/`dd.test.ts` 等 26 项通过，构建通过。
- 新增测试：`tests/game-collect.test.ts`（最后一墩收牌、打满整门花色、结论只在收牌后）、`tests/game-host.test.ts`（Worker 持局与预热）。
- 已知未完成：13.5 的对照器与引擎防守语义、第 12 节的第 3 步（UI 切到 Worker 持局）、等价类尚未参与引擎防守。

### 13.7 2026-11-25 对照器复核

修正了交接文档的三个事实错误：第 13.2 节目标与成功率错位、第 13.4 节把跨分布成功率与逐分布墩数直接比较、第 1–8 节历史状态被误读为当前待办。

新增调查脚本 `debug/plan_value_check_v2.ts`（`debug/` 被 gitignore；与旧脚本并存）。它显式指定第一次 Q 飞牌、之后 A 继续 J 飞／B 兑现 A，东西枚举所有合法牌取最少墩数，墩末调用共用的 `resolveTrick`/`nextLead`。第一次实现曾在末墩结算前提前终止，已纠正。

逐张分布运行后，`W43 / EK2` 得 A1/B6，`W Kxx / E x` 得 A7/B2，与 SuitPlay 表吻合；但 `W Kxxx / E -` 得 A3/B2（表 A3/B3），`W x / E Kxx` 得 A1/B2（表 A2/B2，三种具体小牌），`W - / E Kxxx` 得 A1/B2（表 A2/B2）。这些差异集中在 4 个具体分布。若 A 在东家第一轮放小后真的仍从南家第二次飞 J，那么东家 Kxx/Kxxx 第二轮吃 J 可让南北只赢 1 墩；表却记 2。若 B 在西家 Kxxx 时第二轮兑现 A，西家第三轮 K 吃 J 可让南北只赢 2 墩；表却记 3。说明“表格每格就是固定 π 下的最少墩数”与这些可行防守分支矛盾，或我们的 A/B 后续并非 SuitPlay 实际路线。下一步要从 SuitPlay 的逐步 Play 栏取得这四类分布的 A/B 具体续打和防守，再决定表的语义；目前不能用这版对照器替换引擎防守。`entries: 0` 的规则也只能在 π 明确后判定是否另有差异。

### 13.8 用户确认的训练目标与历史防守约束（2026-11-25）

用户希望目标 7 时 A 路线安排成功分布、B 路线安排失败分布；目标 6 时反过来。但选出的真实分布必须能解释**此前每一张**防守牌，且防守牌在出牌当时应符合约定的理性标准，不能因为玩家后来选择 A/B 而回头改判。选定分布后不可中途更换；若候选集合为空，不能承诺必成或必败。

理性防守标准拟为：在该防守节点，优先减少庄家的目标成功机会；目标结果相同时，再减少庄家最终墩数。并列时允许随机。对某张已经亮出的防守牌，应记录当时仍可能使该牌理性的布局集合，后续只能在其交集内选布局。`西家先出 K、第二墩出小牌` 本身合法，不可一概排除；例如 Kx 与 Kxxx 的效果可能不同。

**实现尚未完成**：当前 `Game.choiceForDefence()` 在 `possible` 上聚合各候选牌的成功比例及双明手墩数；`consistent` 只用已亮牌做合法性过滤；失误时 `Game.play()` 可从 `consistent` 重新钉一个布局。这些都没有保存“先前防守牌在出牌当时理性”的历史证据。接下来要先确定完整条件策略 π 的评价口径（13.7 仍未对齐），再在每次防守前计算并冻结理性布局支持，并用这个支持约束钉布局。禁止用未来的 A/B 决策反向过滤历史，也不能仅以双明手最优预筛布局。

### 13.9 2026-11-25 已批准规格与本轮实现

- 规格：`docs/superpowers/specs/2026-11-25-rational-defence-history-design.md`；实施计划：`docs/superpowers/plans/2026-11-25-rational-defence-history.md`。其中 `H` 为历史合法且当时理性的布局支持集，不能拿现有 `consistent` 冒充它。两种警告分别是「无合理分布。」与「分布无法继续题意。」；前者优先检查。
- 本轮增加 `Game.haltIfNoContinuation(H, desired)` 边界接口与 `halted` 状态。调用者已经算出 `H` 和能呈现预期实际结果的子集后，接口按上述优先级停止牌局，保留可回退快照、已亮牌与求解出的偏离。`GameHost` 视图携带警告，界面只显示最短警告。现有合法性集合若为空，必然没有合理布局，`advance()` 会触发第一种警告。
- **不能把上述接口误读为完整实现**：完整路线对照器、当时理性判定、冻结 `H`、从 `H` 钉真实布局和第二种警告的运行时调用仍未实现。旧 `choiceForDefence()` 和从 `consistent` 回退选布局的逻辑仍在，不能声称已经兑现目标 7/6 的 A/B 训练效果。
- 新增 `tests/game-continuation.test.ts`，覆盖两种警告、停止自动防守、回退、重来和 `GameHost` 视图。新增 `tests/rational-defence-regression.test.ts`，直接用求解器验证 `AQJT987 | 65` 的目标 7/6 最优成功率分别约为 45.2174%/53.1304%，以及 `AKT83 | 52` 在南 2、西 7 后北家 T 的目标 4 成功率高于 8，且 T 达到该节点最佳率；这些是计算结果，没有牌面特判。聚焦测试 10 项通过，`npm run build` 和 `git diff --check` 通过。

### 13.10 2026-11-25 一次被撤销的对照器尝试（留给后来者，避免重复）

本轮按 Task 2 在 `src/core/route-comparator.ts` 建过完整条件计划对照器的骨架（`DeclarerPlan` 只依赖 `PublicView`；`worstOutcome()` 逐分布对防守取字典序最坏：先"是否达标"、再"南北墩数"；`LeadModel = 'app' | 'suitplay'` 可切换）。**它没有算对，已删除**（`tests/route-comparator.test.ts` 一并删除，未提交）：

```
16 行中 15 行不符（目标 6）：K432/- ours A5B5 vs A3B3；K43/2 ours A5B5 vs A7B2；
43/K2 ours A5B5 vs A1B6；4/K32 ours A5B5 vs A2B2 …
明牌兑现算例（南北握顶 5 张、计划"每次都出最大"）应为 5 墩，实得 2 墩
```

定位到的**基础控制流**问题（与 13.7 的结论一致：难点在墩的结算与领出，而不是 A/B 语义）：

1. `trickHistory` 被递归分支共享、从不回退 → `PublicView.tricks` 无界增长，π 的分支条件读到被污染的历史；
2. 明牌算例都算错，说明先要在 3 张牌玩具牌例上做单元级对照（每步断言墩数与领出），再谈 16 行表；
3. `entries: 0` 的领出模型仍只能用 SuitPlay 的逐步 Play 栏定标。

建议：下一位从 `debug/plan_value_check_v2.ts`（13.7，已能对上 `W43/EK2`、`W Kxx/E x`）继续，把它**提成模块时先补玩具牌例的单元测试**；不要基于未对齐的语义写 `src/core/` 模块，也不要用它替换引擎防守。

**第二次尝试（同日，仍失败，已删除）**：把 v2 抄成 `src/core/plan-comparator.ts`（复用共享的 `resolveTrick`/`nextLead`，把计划改写成只读 `PublicView`），结果再次不符：

```
K43/2   ours A1 B1  vs A7 B2      K4/32  ours A1 B1  vs A7 B7
43/K2   ours A1 B1  vs A1 B6      -/K432 ours A1 B1  vs A2 B2
432/K   ours A7 B7  vs A6 B6      明牌算例应为 5 墩，实得 3 墩
（16 行中 14 行不符；B 恒等于 A，说明 B 的分支从未生效）
```

新增证据（供下一步定位）：**B ≡ A 且数值低**，指向两条"提前结束"路径——`nextLead(..., entries).stuck` 被判真、以及"南北手上没牌"的终止条件被过早命中。而 v2 之所以能对上，是因为它的计划分支读的是**内部状态**（`kSeen`、`pos.trick.length`、`pos.tricksNS` 的组合），我的改写换成了 `view.tricksNS` 等公开量后条件失真。

**下一位的正确顺序**（避免第三次踩同一个坑）：

1. 先把 v2 **原样**移进 `src/core/`（保持它的内部状态与分支条件不变），补玩具牌例（3 张牌、每步断言领出与墩数）确保控制流正确；
2. 再用**同一个 16 行表**确认数字未变（此时应有 14 行吻合、4 行如 13.7 所述存疑）；
3. 最后才把计划重构成"只读 `PublicView`"，**每改一步都重跑这张表**；一旦某行变化，就是条件失真的位置。

### 13.11 2026-11-25 用户澄清：第二墩可免费回南家领出（解开对照器关键）

用户明确：**北家赢进后可以把领出免费交回南家**（南家进手无限），因此 line A 的第二墩是**南家领出、北家跟 `J` 再飞**，而不是"北家自己领 J"。`entries: 0` 切断的是**北家**的进手；防守方赢进后领出回到南家，若**南家已缺门**且**北家进手为 0**，则剩余墩数全失（即 `nextLead(...).stuck`）。

据此两行都能手推出来（此前算错的正是这两行）：

```
西 Kxx / 东 单张   A=7：墩1 南5 西小 北Q 东小 → Q 赢；墩2 交回南家领 6，北跟 J
                        西盖 K → 北改上 A 压掉，全兑现 = 7；西放小 → J 赢后再抓 K = 7
西 xx / 东 Kx      A=1：墩1 Q 赢（东扣 K）；墩2 南领 6、北 J、东盖 K → 东赢
                        墩3 领出回南家，但南家已缺门且北家进手 0 → 剩余墩全失 = 1
                   B=6：墩2 北家不回南家、自己领 A 拔 K
```

**结论性修正**：领出时"从北家领 / 免费交南家领"必须作为**计划 π 的一个决策**（只读公开历史），不能像前两次那样硬编码成"北家领出 ⇒ 一律交南家"（`pos.leader = SOUTH`）。π 的接口建议：

```ts
lead(view: PublicView): { fromNorth: boolean; card: Card };
follow(view: PublicView, seat: Seat): Card | null;
```

前两次移植失败的直接原因就是这个硬编码：它吞掉了 line B 的"北家自己领 A"，使 **B 恒等于 A**，也让 line A 的出牌次序在两种读法之间漂移。

### 13.12 2026-11-25 第三次对照器尝试（仍失败，已删除）

按 13.11 的结论重写：领出改为计划的决策（`lead(view, leader) -> {fromNorth, card}`，北家可自己领出或免费交南家），其余沿用共享的 `resolveTrick`/`nextLead`。结果仍不对，而且**明牌算例依旧算错**：

```
明牌算例（南北握顶 5 张、计划简单）：应为 5 墩，实得 3 墩
K43/2  ours A1 B2  vs A7 B2      43/K2  ours A1 B7  vs A1 B6
432/K  ours A7 B7  vs A6 B6      4/K32  ours A1 B2  vs A2 B2
（16 行中 15 行不符）
```

**关键新证据**：完全明牌、无隐藏分布、计划只需"出最低/出最高"的算例都算错 → 故障不在 A/B 语义、不在 `entries`，而在**基础控制流**。三次尝试都翻在同一处，最可疑的是 `nextLead` 的契约被理解错，或**领出交接时没有更新 `leader`**（第四次已确认后者是真实缺陷：在领出节点把牌交给另一手后未更新 `leader`，本墩座位顺序整体错位）。

**下一位的第一件事**：先给 `src/core/rules.ts` 的 `resolveTrick` / `nextLead` 写**单张牌级别的单元测试**——每种赢家（N/S/W/E）× 手牌剩余（有牌 / 缺门）× entries（0 / 1 / ∞），断言 `{leader, entries, stuck}`。把这两个原语钉死后再重建对照器。

### 13.13 2026-11-25 第四次尝试：纠正我先前写错的"明牌算例"期望

第四次在上面的基础上补了"领出交接必须设置 `leader`"这一修，结果明牌算例从 3 墩变成 2 墩。复盘后发现**错的是我的验收期望，不是实现**：

```
构造：南 JT（2 张）、西 987、北 AKQ（3 张）、东 65432，计划"领出方出最低、跟牌出最高"
南北总共 5 张牌，而每墩每手只出一张 → 南北最多只能参与 3 墩
→ 正确期望是 3 墩，不是 5 墩（第三次的 3 墩其实是对的）
```

所以 13.12 里"明牌算例应为 5 墩"的结论作废；请以 3 墩为准。第四次那版（含 `leader` 修正）实测把该算例变成 2 墩，属于**倒退**，同样没有留在仓库。

**给下一位的正确验收阶梯**（每步都必须是"已知答案"的小例子）：

1. `resolveTrick`/`nextLead` 的单拍单元测试（见 13.12），把"谁领出、花不花进手、是否 stuck"钉死；
2. 明牌 3 墩算例（`南 JT / 西 987 / 北 AKQ / 东 65432`，目标 3）——先让它稳定通过；
3. 再加"南北张数不等 + entries=0"的明牌算例，专门覆盖 `stuck` 与免费交南家两条路径；
4. 最后才上 `AQJT987 | 65` 的 16 行表；此时若仍有个别行不符，才回到 §13.7 的"表格语义存疑"去问 SuitPlay 的逐步 Play 栏。

### 13.14 2026-11-25 第五次：对照器成型，16/16 行全部对齐

按 13.13 的阶梯，先钉死原语、再建对照器，**成功**：

- `tests/rules.test.ts`（8 项）：把 `resolveTrick` / `nextLead` 的契约钉死——最高牌定赢家、North 赢进免费领出、South 有牌则领出回 South、South 缺门且 North 有牌则花一个进手、无进手则 `stuck`。
- `src/core/route-value.ts`：完整条件计划对照器。计划接口 `Plan { lead(view, leader) -> {fromNorth, card}; follow(view, seat) -> card }`；`PublicView` 给公开信息（leader、本墩、tricksNS、自己的牌、`played` 出牌序列、**已完成的墩历史**（含 null=垫牌））。领出由计划决定由北还是免费交南；防守在固定布局上取 `min`。复用共享的 `resolveTrick`/`nextLead`。
- `tests/route-value.test.ts`（2 项）：明牌 3 墩算例通过；`AQJT987 | 65` 的 **16 行全部精确对齐**。

**关键的收尾**（之前 5 行差 1 墩）：根因是 A/B 计划缺"看到垫牌就改路线"的条件分支，`stuck` 一直是对的。补齐三条垫牌适应规则后 16 行全对齐：

1. 第一墩西家垫牌（西缺门、东 K432）→ 第一墩北家出 **J**（深飞，不是 Q），第二墩**两线都拔 A**；
2. 第一墩东家垫牌（东缺门、西 K432）→ 第二墩**两线都继续飞**（B 不再拔 A）；
3. 第二墩南家出小、西家垫牌（x/Kxx）→ 北家出 **A**（两线）。

（之前 13.14 的"要在 nextLead 里补防守领小牌"是误判，已作废；`stuck` 判全失正确，未改。）

**遗留（与对照器无关）**：`tests/game-statistics.test.ts`（2 项）当前失败——它仍按旧的逐手条件率语义断言 `view.bestWinRate === max(options().map(o=>o.winRate))`，并在 `play()` 后直接断言 `game.deviation`；这两者早已随"指标移入 Worker"改成 `applyMeasuredRate()` + 暴露线全局率。该测试是 `cc4e001`（halt 接口）时代引入的过期断言，需按新架构重写。

### 13.15 下一步（对照器已可作引擎防守的依据）

对照器 `routeValue(hands, plan, {target, northEntries})` 已能精确给出"固定完整计划 π 在固定布局 D 下的最坏防守墩数"。据此落地 §13.9 的剩余工作：

1. 把 A/B 这类"计划 π"接到 `Game`：判断庄家动作最优性、从 `H`（历史合法且当时理性）钉布局、兑现目标 7/6 的 A/B 训练效果；
2. 实现"当时理性"判定（§13.9）：每张防守牌出前，按当时公开历史对各候选 π 比较，支配牌才剔除，并冻结 `R(h,D)`；
3. 把 `game-statistics.test.ts` 按新架构重写。

### 13.16 2026-11-25 判优与钉分布的分工（两 AGENT 复核后定稿）

**结论**：`successSet` 随信念集合变化**不是**剪枝 bug，而是"诚实最优（按整体信念优化）"的正常行为——它会为整体成功率牺牲个别"局部能赢"的分布。所以：

- **判优**保留 `probabilityFor`（当前可见信息下的整体最优），**不要**换成 `routeValue`；
- **`routeValue` 只用于"评价一条已选定路线在固定分布下的最坏结果"**，将来接管**钉分布**。

回归测试 `tests/route-value.test.ts` 第 3 项（`QJ76/942`，AKT83|5 目标 4，出 5 西 J 北 A 之后）同时钉住两件事：

1. 整体最优续打会牺牲它：`successSet(belief, stateAfterAce)` **不含**该分布；
2. 从**已出前缀**续算的固定路线能赢它：`routeValue([], plan, { from: prefix })` = **4 墩**。

**期间修掉的两处实现问题**：

1. `routeValue` 的记忆键原先只含 `hands|leader|trick|tricksNS|entries`，**漏了计划能读到的 `played` 顺序与已完成墩史** → 不同历史到达相同剩余牌会混用缓存。已把两者并入键（`2e0a932`）。
2. `routeValue` 原先**只能从开局算**，无法固定已亮出的防守牌 → 中途钉分布会让防守"改写"先前出牌。新增 `options.from: RouteStart`（剩余牌 + leader + tricksNS + entries + `played` + `tricks` + 当前 `trick`），从任意前缀续算（`4135f4c`）。

**下一步（顺序不可颠倒）**：

1. 先确定一条**跨分布共用、只依赖可见信息**的完整路线 π（§13.15 第 1 条）——这是唯一未解决的阻塞项；
2. 再让 `routeValue` 接管**钉分布**（从 `H` 里挑 `v_π(D) < target` 的分布，逐分布独立判定，不再用整体最优的胜利集）；
3. 判优仍用 `probabilityFor`；若将来 `H`（历史理性支持集）改变了庄家可推断的分布，还需核对传给它的信念集合。

**测试务必用 `routeValue` 本身**（不能只调两次 `successSet`），并且**必须带前缀**，否则会漏掉"从当前局面续算"这条路径。

### 13.17 2026-11-26 指标口径定案：固定 π 逐分布落，不重挑

**用户口径（硬规则）**：成功率要按"**原始情况下（排除发生之前）选定的最优打法**"来算，**不是**"排除之后再为每个分布另挑一条最优续打"。

即：

```
成功率 = Σ_D p(D) · 1[ v_π(D) ≥ 目标 ]，   v_π(D) = min_δ T(π, δ, D)
```

- π 是**一条固定的完整条件计划**（只依赖可见信息），**所有分布都用同一条 π 去落**；
- **已排除的分布（合法性排除、信念排除都一样）按其在这条 π 下的原始成败计入，不重挑、不"按最优继续"**；
- 分母恒为全部权重。

**当前实现的偏差**：`line.rateAlongPath` 在强制步不匹配的分支上让庄家"**按最优继续**"，等于给那些分布换了一条更有利的续打 ✗——这正是用户要排除的"畸形计算"。后果是**信念一收窄指标就被稀释**：实测 AKT83/5 出 南5 后指标 14.2112%，出 北3（判定为**并列最优、无失误**）后掉到 8.8820%，而对照的判优值是条件率 28.0994%（比值 8.8820/28.0994 ≈ 0.316 = 当前信念权重占比）。

**要改**：指标改成上面的 Σ 形式，`v_π(D)` 用 `route-row` 的 `routeValue`（固定 π、逐分布 `min_δ`，已 16/16 对齐 SuitPlay）逐分布算。判优仍用 `probabilityFor`（§13.16），红线沿用新指标。

**回归测试（先写、先失败，正好证明当前实现有偏）**：AKT83/5 目标 4——出 北3 后被判并列最优，**指标不应下降**；并断言"被排除分布按 π 的原始成败计入"。

### 13.18 2026-11-26 更正 13.17 的结论 + 新发现 options() 顺序依赖

按 13.17 写完测试后，用引擎把这几个"最优"**分开**查，13.17 里"指标下降 = 实现有偏"的结论**不成立**：

```
(a) 本节点局部最优：N3 = NK = NA = 28.0994%，optimal=true   （在"西亮 J"后的信念下并列最优）
(b) 全局路线：强制"西亮 J 时选北3"后，指标 8.8820% < 开局整体最优 14.2112%
    => 不存在任何"开局整体最优"的完整路线会在西亮 J 时选北3
```

**所以指标从 14.21% 掉到 8.88% 是合理结果**（局部并列最优 ≠ 属于全局最优路线；两者比较范围不同），不是缺陷。`tests/game-metric-scope.test.ts` 已按 (a)/(b)/(c) 三项分开钉住；13.17 原来的 `it.fails`"不应下降"已删除。

**新发现的真 bug（已用 `it.fails` 钉住）**：`game.options()` 的 `optimal` 标志**依调用顺序而变**：

```
冷调用 options()        : 8:Y T:Y 3:n K:n A:n   ← 错（把 ♠8/♠T 当最优）
先调 bestRate() 之后    : 3:Y K:Y A:Y 8:n T:n   ← 对
先调 measureRate() 之后 : 8:Y T:Y 3:n K:n A:n   ← 又错
```

在测试上下文里（多个 Game 先后创建），即便预热 `bestRate()` 后仍错 → 怀疑 `line.ts` 的前沿 memo / `forcedPath` 上下文在 `rateAlongPath`（强制路线，见 `measureRate`）与 `probabilityFor`（无强制路线）之间**共用而未区分键**，导致跨求值污染。这会让 UI 的"最优"徽章按渲染顺序显示错牌。

- 我试过给 `evaluateNsMove` 的状态补 `tricksPlayed`（与 `currentNodeState` 对齐）：**没修好，且让 `measureRate` 路径也变错**，已回退。
- **下一步**：查 `line.ts` 的前沿 memo 键与 `forcedPath`/`cardClass`/`exposedBudget` 的存放方式，确保"强制路线求值"与"普通求值"互不污染；修好后把 `game-metric-scope.test.ts` 里两个 `it.fails` 翻正。












### 13.19 2026-11-26 展示指标改为「失误扣减账本」

用户定义（取代 rateAlongPath 作为展示指标，也不用 exp）：

`
Q = P0
每次庄家出牌前，在同一个当前信念集合上算 best、chosen，并取该集合占开局总权重的比例 mass：
Q ← Q − mass × (best − chosen)        // 并列最优 best=chosen，不扣；Q 到 0 后保持 0
`

- 防守出牌只改当前信念集合，**不直接改 Q**；被排除分布此前的贡献不再重解；此前无失误则保留开局贡献。
- 这是**训练用累计失误指标**，不宣称是当前牌局条件成功概率，也不等于某条固定 π 的逐分布率；判定失误要**直接比较同源的 best 与 chosen**，不能靠展示指标是否下降反推。
- 已实现：LineSolver.massOf(belief) + Game 内 ledger（play() 里扣减，measureRate()/iew() 返回它）。AKT83/5 出北3（并列最优）因此**不再掉指标**。
- outeValue 与历史理性支持集 H 的钉分布工作是另一件事，不受影响。

**依赖 §13.18（求解器顺序依赖污染）**：账本里"次优扣减"的断言目前测不稳，已记 it.fails；先修污染再翻正。

### 13.20 2026-11-26 更正：AKT83/5「T 与 8 并列」目前只是合法性信念下的结论

（承接 13.19 之后的小牌判优调查）

**事实（合法信念下，西持 ♠2 的 64 个分布）**：出 ♠5、西出 ♠2 后，北出 T 与 8 的成功率相同（均 14.2112%），而 3/K/A 均 8.8820%。两者胜利集各 8 个、互不相同：

- 只 ♠T 赢（3 个）：`西 QJ42|东 976`、`西 QJ62|东 974`、`西 QJ72|东 964`（9 在东、QJ 在西）
- 只 ♠8 赢（3 个）：`西 9642|东 QJ7`、`西 9742|东 QJ6`、`西 9762|东 QJ4`（9 在西、QJ 在东）
- 两者都赢（5 个）：`西 7642|东 QJ9`、`西 J92|东 Q764`、`西 Q92|东 J764`、`西 QJ2|东 9764`、`西 QJ92|东 764`

**更正**：上述"各有 3 个独占分布 → 期望严格打平"**只在合法性信念（西持 ♠2）下成立**，不能升级为**历史理性信念**下的结论：

- `QJxx–9xx` 共 6 种；其中西**能**出 ♠2 的 3 种，不等于西**会**出 ♠2 的 3 种。
- 规格要求保留 `H = { D : 西在北家选 T/8 之前的出 2 ∈ R(h,D) }`（当时理性的防守牌）。**当前代码未实现 §13.9 的"当时理性"判定，H 尚未算出。**
- 不得用北家后续选 T/8 的结果倒推西家是否理性；须把西的 2/4/6/7/9/Q/J 放进**完整路线比较**，支配牌才剔除，且不能预设等概率。
- 小牌并不等价：北家有 3 与 8 → 西的 2<3、4/6/7 介于 3 与 8 之间、9>8；它们既可能传递不同信息，也可能直接改变这一墩归属。
- `QJ92` 落在"两者都赢"组，单独剔除不改变平局；**能改变平局的是两组"只赢一边"分布被不对称剔除**。

**下一步（顺序不可颠倒）**：①对西出 2 之前的每个分布算 `2 ∈ R(h,D)` 并**冻结**；②在留下的 `H` 上按**原始权重**重算 T/8；③检查 `H` 是否**不对称**地剔除了两组"只赢一边"的分布。

### 13.21 2026-11-26 「当时理性」= 南北与东西策略的互相对冲（不动点）

用户澄清：**理性不能单向定义**。庄家的候选完整路线 `Π` 与防守的理性牌集 `R` **互相决定**，必须求支配算子的**最大不动点**：

```
π ∈ Π_rat   ⟺  π 在"防守只用 R"的前提下不被其它 π′ 严格支配
c ∈ R(h,D)  ⟺  c 在"庄家只用 Π_rat"的前提下不被其它 c′ 严格支配
```

- 这是博弈论意义的"可理性化"集合，**不是**"先固定一边再筛另一边"。
- **13.9 的第一片（`src/core/rational.ts`）是单向的**：它拿人工指定的 5 条候选 π 去筛西家的牌。该片只钉住了**支配谓词**本身（严格优才支配、等价牌共存、恒非空），其"QJ92 出 2 不理性"等结论**只是示意，不是 `H`**。
- **反面教材**：已回滚的 `b2d20c0` 用"这张牌是不是双明手最优"预筛分布 —— 那是单向预设标准，违反 §13.3 的三条硬约束，**不得重蹈**。
- 实现路线：先由求解器前沿给出候选 π（非被支配的完整条件计划），再迭代 `(Π_rat, R)` 至不动点；每张防守牌出牌前**冻结**其 `c ∈ R(h,D)`，且**不得**用庄家后续选择倒推。
- 检验目标：`H = { D : 西出 2 ∈ R(h,D) }` 是否**不对称**地剔除两组"只赢一边"的分布——这决定 AKT83/5 里 T/8 在历史理性信念下是否仍平局。

### 13.22 2026-11-26 目标函数定案（每个分布 minimax，再按权重取最大成功率）+ `rational.ts` 暂定标注

**目标函数**（用户/AGENT 确认，即 §13.2）：

```
对固定 D：  v_π(D) = min_δ T(π, δ, D)        // 只要东西有"一条"符合规则且与历史相容的续打能挡住，D 就算失败
跨分布：    max_π  Σ_D p(D) · 1[ v_π(D) ≥ 目标 ]   // 取"成功分布的加权概率"最大
```

π 可依据**可见出牌**应对，但不得偷看 D。**不是** `max_π min_{D,δ} T`（那是"对所有可能分布都保证几墩"，另一个目标）。`route-value.ts` 已按此实现 `v_π(D)`（16/16 对齐 SuitPlay）。

**`src/core/rational.ts` 标注为暂定**（代码内已加 ⚠️ 注释）：**不得**接进 `Game`、**不得**据此宣布算出 `H`。四个已知缺陷：

1. 用的是**弱支配**（处处不差 + 至少一处更好），删路线后原严格优势可能消失、被删的牌会复活 → 集合未必单调缩小；
2. 停止条件只比**集合长度**，长度相同而成员不同会误判稳定；
3. `routeValue` 只约束"当前这张"防守牌，后续防守仍可用全部合法牌，未落实"后续也只用各节点 R"；
4. 求解器前沿只存**结果向量**，没有可重放的完整路线见证 π；候选集目前仍是人工 5 条。

**第 1 步（唯一正确起点）**：先从求解器前沿**提取可重放的完整条件路线 π**，并用**小型博弈测试**明确弱支配、集合恢复、停止条件；这些通过后，再实现迭代与"出牌时冻结 R"，最后才算西出 2 后的 `H` 与 T/8 权重。

### 13.23 2026-11-26 第 1 步进展与「计划提取器」设计（路线 B）

**已完成**：支配判定抽成纯函数 `nonDominated(vectors)`（`src/core/rational.ts`），`nonDominatedCards` 改为复用它；`tests/rational-kernel.test.ts` 用小博弈钉住：全等向量两张共存、弱支配删除、互有胜负共存、**非单调（删路线会让被删的牌复活）**。最后一条证明集合可能回弹 → **停止条件必须比每轮成员，不能比尺寸**。

**未完成**：从求解器前沿提取可重放的完整路线 π。求解器只存 `StrategyEval = {outcomes, constraint}`（结果向量），没有"节点→出牌"见证，`routeValue` 拿不到 π。路线 A（改前沿记录动作表）与路线 B（独立提取器）已定**先做 B**。

**提取器设计（下次直接按此实现）**：

1. 输入：起始 `RouteStart`（含已发生前缀）、仍可能的布局（hands+weight）、target。
2. 在**可观察状态树**上递归（状态键 = hands 组合 + leader + trick + tricksNS + entries）；**不是**在布局空间上搜。
3. 庄家节点：对每张合法牌算"该牌之后、存活分布上的加权成功率"，取 argmax；把 `可见签名 → 出牌` 记入动作表。
4. 防守节点：对全部合法牌取 min（即 §13.22 的 `min_δ`），枚举所有应对，保证 π 覆盖每种防守回牌。
5. 终局：`tricksNS ≥ target` 记 1、否则 0，按原始权相加。
6. 输出：`Plan {lead, follow}`，其 `lead/follow` 按 `PublicView` 查动作表（带兜底）；随后用 `routeValue` 逐分布重放，与前沿值**交叉校验**（必须一致，否则提取器有 bug）。
7. 注意：`Plan` 只能读 `PublicView`（不得偷看 D）；动作表键必须用与 `visibleSignature` 同源的可见状态，避免与 §13.18 的 memo 污染同类问题。

**仍未做**：把提取出的 π 用于 `(Π_rat, R)` 迭代、出牌时冻结 `R`、计算西出 2 后的 `H` 与 T/8 权重。⚠️ `rational.ts` 的 `hedgedRationality` 仍是暂定，勿接入 `Game`。

### 13.24 2026-11-26 §13.18 结案：冷 memo 顺序依赖已修

**结论：13.18 的两个修复已经生效，之前的"冷调用错值"是我误读。**

- 实测（`debug/cold_values.ts`）：出 ♠5 后引擎的防守出 **♠4**（不是 ♠J），此时 `N8/NT = 14.2112% optimal=true`、`N3/NK/NA = 8.8820%`，且**冷调用与预热后完全相同**。这与"西出 ♠2"的独立分析（`akt83_west2.ts`）一致 —— 所以"8/T 最优"本来就对；我先前拿"西出 J"那一支（3/K/A 最优）当基准，才误判成 bug。
- 原先的冷/热不一致来自 **多个 Game 共用一个 problem/line** 造成的 memo 污染，已由 `cardClass` 恢复修复（`1cc09fe`）；`options()` 的 `optimal` 也改用容差比较（同一次提交）。
- 新增回归测试（`tests/game-metric-scope.test.ts`）：**故意共用同一个 problem**，断言"冷调用 / 预热后 / 再次冷调用"三次 `options()` 费率完全一致。

**教训（记入工程方法）**：判断"某张牌是否最优"必须先确认**该局面下防守实际出了哪张牌**；拿另一支分支的结果当基准会得出假 bug。

### 13.25 2026-11-26 更正 §13.23 第 3 条：庄家节点不得立即取局部 argmax

**错在哪**：13.23 第 3 条让庄家节点立即按"局部加权成功率"取 argmax，会**过早丢掉完整路线**；末尾用 `routeValue` 交叉校验虽能发现错误，却救不回已丢的候选策略。

**Q/J 反例（必须钉住）**：分别看"见 Q"与"见 J"，局部胜率都偏向击落 QJ 的 **3.39%**；但把两种应对当作**同一条完整路线**比较，"两边都飞"能赢两个单张分布，共 **5.66%**。原因：**持 QJ 的防守方能挑庄家应对较差的那一支**，所以必须先组合各可见分支、再评分。

**改后的第 3 条（以此为准）**：

1. **庄家节点**：保留带**完整路线见证**（action table / 完整条件路线）的**非支配结果前沿**，**不**就地取 argmax；
2. **防守节点**：组合各张防守牌对应的条件分支，**对同一分布取较差结果**（即 §13.22 的逐分布 `min_δ`）；
3. **只在根节点**按**原始权重**在非支配前沿里选最高分路线；
4. 随后用 `routeValue` 逐分布重放，与前沿值**交叉校验**；
5. 先钉 **Q/J 的 5.66% vs 3.39%** 回归例，再扩到 AKT83/5。

第 1、4、5 条（可观察状态树递归、终局加权、输出 `Plan`）沿用。**实现放在隔离工作区 `test/suitlab-mainline`（分支 `mainline`）**，主树不动。

### 13.26 Q/J 回归例的正确牌例：北 AT98 / 南 K432 / 目标 4

**更正 13.25 里的牌例**：2.83 / 2.83 / 3.39 来自 **北 `AT98`、南 `K432`、目标 4**，**不是** `AKT83|52`。不要在后者上编 Q/J 路线来验收这组数字。

**出牌规格**：

```
南先兑现 K；若东跟 Q 或 J，南再出 3；西出小牌时：
    "飞"   = 北用 T
    "击落" = 北用 A
"两边都飞/击落" = 在"见东出 Q"与"见东出 J"两个观察分支上采用同一种应对。
若西在第二轮出另一张大牌，北仍须按所见牌应对 —— 这些条件分支不可省略。
```

**三个相关分布及其"获胜权重贡献"**：单张 Q = 2.83、单张 J = 2.83、QJ 双张 = 3.39。

```
两边都飞   = 5.66   ← 赢两个单张分布
两边都击落 = 3.39   ← 赢 QJ 双张
混合       = 2.83   ← 只赢一个单张
```

注意：这三个数只是**这三个分布的贡献**，不是整副牌总成功率。

**验收方式（两步）**：

1. 先用这三个已定分布做**前沿组合测试**：确认不会在"见 Q / 见 J"两个观察分支上各自取局部最高分（那会得到 2.83 的混合），而是把两分支作为**同一条完整路线**比较后才得 5.66；
2. 再用真实牌例配合 `routeValue` 校验完整计划。

**无需**为 `AKT83|52` 猜 Q/J 路线。

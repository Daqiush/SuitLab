# SuitLab

> 2026-11-24 交接（worktree `codex/mixed-defence-beliefs` 已合回 `master`）。
> 下一个接手者先读 `AGENTS.md`；界面文案硬规则仍然有效。
>
> **接手时先看第 11 节：任务 1–7 已完成，遗留项与验证记录都在那里。**

## 1. 工作位置

- 主仓库：`D:\A0_bridge\BridgeSoftware\test\Suitplay_tester`
- 当前隔离 worktree：`D:\A0_bridge\BridgeSoftware\test\Suitplay_tester\.worktrees\mixed-defence-beliefs`
- 当前分支：`codex/mixed-defence-beliefs`
- 不要在主工作树继续这项实验。
- 用户要求停止时，没有继续实现、没有提交未完成代码。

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

## 4. 当前未提交的精确 LineSolver 改动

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

## 6. 当前测试状态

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

## 8. 下一步精确入口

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

### 13.2 判分理论（用户定稿，作为实现基准）

\[
v_\pi(D)=\min_{\delta}T(\pi,\delta,D),\qquad
P^*(g)=\max_{\pi}\sum_D p(D)\,\mathbf 1[v_\pi(D)\ge g]
\]

- π = 庄家的**完整条件策略**（只依赖已看到的牌）；D = 真实分布；δ = 该分布下的防守打法。
- **先固定 π，再逐分布取最坏防守**；表里 `v_π(D)` 记的是"该路线在该分布下**最低可得墩数**"，同一张表再服务不同目标。
- 验收牌例 `AQJT987 | 65`（entries 0），SuitPlay 表：

```
Kxxx-  1  4.78%  A3 B3     Kxx-x  3 18.65% A7 B2
Kx-xx  3 20.35%  A7 B7     K-xxx  1  6.22% A7 B7
xxx-K  1  6.22%  A6 B6     xx-Kx  3 20.35% A1 B6
x-Kxx  3 18.65%  A2 B2     -Kxxx  1  4.78% A2 B2
```

  目标 7 → 选 A（45.2174%）；目标 6/5/4/3 → 选 B（53.1304/53.1304/57.9130/100%）。
  关键行 `W43 EK2`：A=1、B=6 —— **同一分布下，防守要针对不同 π 采用不同打法**（对 A：东家第一次放小、第二次才吃 K；对 B：东家立即吃 K）。第一次放小恰是对付 A 的最佳防守。

### 13.3 由此确定的三条硬约束（不要违反）

1. **不得用"是否双明手最优"预筛可能分布**。反例：`北 AQJT987 / 南 65 / 西 43 / 东 K2`，南出 5、西出 4、北出 Q 时，东家**放小 2**（扣住 K）是完全正常的防守，必须保留这个可能。凭空剪掉它等于给玩家一条推理（违反 `AGENTS.md` 的"不加提示"精神）。→ `b2d20c0` 因此回滚。
2. **不存在脱离庄家 π 的统一最优防守**：防守的"最优"是 `min_δ T(π,δ,D)`。任何"先取全局最优防守、再等概率随机"的说法都必须先说明针对哪条 π。
3. **中途换钉住的分布，不能沿用原表的保证值**：随机防守后重算后验再改 π，必须重新分析双方策略。所以引擎**不在中途改 D**；"万劫不复"要靠**选 D 时就保证 `v_π(D) < 目标`** 来实现。

### 13.4 与实现的一处口径差异（必须记住，别混用）

现状「当前最优 / 强制路径」算的是 **"已打出的前缀 + 之后最优"**（给了庄家观测后偏离的自由），而表里的 `v_π(D)` 是 **整条 π 固定 + 逐分布最坏防守**。因此：

```
我们的数  ≥  SuitPlay 表里的 v_π
```

要做表级对拍，必须把 π 的**全部后续（含条件分支）**编码进强制路径；`ForcedStep` 已支持按可见状态签名匹配，目前只填了"已发生"的部分。

### 13.5 当前卡点：`v_π(D)` 对照器（`debug/plan_value_check.ts`，gitignore）

已按 13.2 的公式搭了独立小搜索（π 固定、逐分布 `min_δ`），但**第一版结果错误**（所有分布 A≈B≈5-6 墩，与表里的 A1/B6、A7/B2 完全不符）。两处待修：

1. **π 的选牌逻辑**：判断"本墩南北是否已出牌"的表达式写错了，飞牌/兑现分支没按预期触发。要改写成显式状态机：`(本墩已出牌, K 是否已见, 上一墩谁赢) → 出哪张`。
2. **`entries: 0` 的领出/进手模型从未对拍过**：我们过去所有通过的 SuitPlay 对拍（`AKT83|52`、`KT83|AJ74`）都是 `entries: ∞`。表中 `W43 EK2 → A=1`（"南家缺门、北家没有进手，庄家停在 1 墩"）依赖 `entries: 0` 的语义，需按 SuitPlay 行为校准我们 `resolveTrick`/`nextLead` 的领出规则。

**执行顺序**（每步单独可验证）：

1. π 写成显式状态机，先用 `entries: ∞` 的已知牌例回归对照器（`AKT83|52`、`KT83|AJ74`），确认对拍能力可信。
2. 用 13.2 那张表的 A 列逐行校准 `entries: 0` 领出模型（`W43 EK2` 必须 A=1）。
3. 两条都对齐后，才把引擎的防守改成"针对已实现 π、在该分布上取 `min_δ`"（替换现在"聚合最小 + 事后钉分布"），判定改为"最终墩数 vs 目标"。

### 13.6 仓库状态

- `master` 干净；测试 `game.test.ts`/`game-collect.test.ts`/`game-history.test.ts`/`game-host.test.ts`/`dd.test.ts` 等 26 项通过；构建通过。
- 新增测试：`tests/game-collect.test.ts`（最后一墩收牌、打满整门花色、结论只在收牌后）、`tests/game-host.test.ts`（Worker 持局与预热）。
- 已知未完成：13.5 的对照器与引擎防守语义、第 12 节的第 3 步（UI 切到 Worker 持局）、等价类尚未参与引擎防守。



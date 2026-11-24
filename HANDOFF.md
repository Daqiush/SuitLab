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

# acw 蜂群协作：借鉴 DS-Bot 群聊机制的完整方案

> 分析对象：[Fei-Craft/DS-Bot](https://github.com/Fei-Craft/DS-Bot) 的群组聊天（Group Chats）协作机制。
> 目标：判断 DS-Bot 的群聊协作能否借鉴到 acw 蜂群（swarm），让 acw 的 orchestrate/synthesize 支持「动态对话式协作」，而非当前的一次性静态编排。

---

## 一、现状对比：acw 蜂群 vs DS-Bot 群聊

| 维度       | acw 蜂群（当前）                                         | DS-Bot 群聊                                                |
| ---------- | -------------------------------------------------------- | ---------------------------------------------------------- |
| 协作拓扑   | **星型**：lead 一次性 fan-out N 个 worker，结果回传 lead | **网状**：成员间可 @mention 直接对话、互相委派             |
| 委派方式   | lead 通过 `flow spawn` 静态派发子任务                    | `delegate_work` 动态委派，结果自动回传 caller              |
| 成员间通信 | 无（worker 互不可见，只与 lead 通信）                    | 群日志（ledger）+ @mention 三态路由（visible/invite/call） |
| 状态持久化 | roster.json + job-store（一次性，会话结束即散）          | SQLite coordination-db（works/calls/waits/inbox，跨会话）  |
| 共享记忆   | 无（靠 prompt 注入）                                     | 分级记忆（team/group/bot 三级 MEMORY.md）                  |
| 任务进度   | progress-monitor 按 job 聚合                             | group_task 任务板 + group_todo 待办                        |
| 阶段门控   | 无（refine 靠 lead 手动判 pass/revise）                  | `/goal`：objective → stages → 证据验证 → 阶段推进          |
| 交接/摘要  | 无                                                       | handoff note（上下文压缩/换段时自动生成）                  |
| 死循环防护 | 无                                                       | wait-cycle 检测（BFS 遍历等待图）                          |
| 结果结算   | wait 批量收集，一次性                                    | single-settlement barrier（SQL 触发器，不可重复结算）      |

**核心结论**：acw 当前蜂群是「一次编排、并行执行、合成收口」的**批处理模型**；DS-Bot 是「长驻 bot、动态对话、持续协调」的**常驻团队模型**。两者不是同一物种，**不能照搬**，但有四套**语义**值得抽取并移植到 acw 的轻量架构上。

---

## 二、值得借鉴的四套语义（按性价比排序）

### 语义 1：@mention 并行 + 三态消息路由（性价比最高，最易落地）

**DS-Bot 做法**：群内消息分三种路由：

- `visible`：只写入账本，0 个模型被唤醒（纯广播/记录）
- `invite`：授予 1 次发言机会（可 `[PASS]`），无欠交物
- `call`：Bot-to-Bot 显式委派，持久化到 SQLite，结果回传

`@Name` 在 Bot 自己的消息里是**纯展示**，不会真正唤醒或委派——真正的委派必须走 `delegate_work` 工具。这避免了「@ 了但没授权」的歧义。

**移植到 acw 的方案**：

- 在 `orchestrate()` 的 lead prompt 里，把「worker 选择表」升级为「worker 协作表」，允许 lead 指示 worker 之间通过**新增的 `acw flow handoff` 原语**直接传结果（见语义 2）。
- 新增一个**轻量 `mention` 路由标记**：worker 输出里用 `@worker-name` 是注释，不触发唤醒；真正要 worker 协作，必须走 `handoff` 原语。保持「显示 vs 授权」分离。
- 代价极低：只是 prompt 约定 + 一个原语，无需 SQLite。

### 语义 2：handoff 交接摘要（第二性价比）

**DS-Bot 做法**：`handoffs.js` 里，当上下文压缩或换段时，自动生成交接摘要（handoff note），携带「目标、来源、已完成事实、待办、证据文件」；结果超过阈值时落盘到 `<home>/handoff-results/<id>.txt`。

**移植到 acw 的方案**：

- acw 的 `continue --id <job-id> --prompt "<delta>"` 已有「续跑」能力，但缺**结构化交接摘要**。
- 新增 `acw flow handoff <job-id>` 原语：把 worker 的当前产出压缩成一段结构化 handoff note（目标 / 已完成 / 待办 / 证据 / 下一步），供另一个 worker 接手时注入。
- 这直接解决 acw 蜂群当前的痛点：worker 结果只有最终文本，缺乏「进行中状态 + 可接手上下文」。

### 语义 3：/goal 阶段门控（第三性价比，适合复杂多阶段任务）

**DS-Bot 做法**：`goals.js` 的状态机 `drafting → active ⇄ paused → complete|stopped`，核心是：

1. admin 与用户**对齐完成标准**（objective + acceptance + constraints）后才 start；
2. 拆成有序 stages，每阶段有 `acceptance`（"done when"）；
3. **证据验证**：admin 调用 `group_goal pass` 必须附 `evidence`，通过才 `current += 1` 推进下一阶段；
4. 连续 rework 达上限自动暂停。

**移植到 acw 的方案**：

- acw 已有 `refine()`（pass/revise/blocked 三态）和 `orchestrate()` 的 lead 汇总，但缺**跨 worker 的阶段门控**。
- 轻量方案：在 `orchestrate()` 支持 `stages` 参数，lead 按阶段推进，每阶段结束需产出 `acceptance` 证据再 fan-out 下一批 worker。
- 不必引入完整状态机，把「证据验证 + 阶段推进」作为 lead prompt 的强约束 + roster 里记录阶段即可。

### 语义 4：wait-cycle 死循环检测（防御性，成本低价值高）

**DS-Bot 做法**：`coordination-db.js` 的 `detectWaitCycle` 用 BFS 遍历等待图，检测 A→B→C→A 的互相等待死循环；发现即抛错并建议改用 ask。

**移植到 acw 的方案**：

- acw 目前 lead 一次性派发，天然无环（worker 不回派 lead）。但一旦引入语义 1/2 的 worker 间 handoff，就**可能产生环**。
- 在 handoff 原语里加一个极简的**环检测**：维护 `job -> 已接手链` 的 Map，handoff 时若目标已在链上则拒绝（环）。

---

## 三、不建议照搬的部分（及理由）

| DS-Bot 组件                                                          | 为何不适合 acw                                                                                        |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `groups.js` 常驻房间 + `room.log` 账本                               | acw 蜂群是**短生命周期任务**，不是常驻团队；引入账本/序号/对账是过度设计                              |
| `coordination-db.js` 的 5 表 SQLite（works/calls/inbox/waits/ready） | acw 坚持 **zero runtime dependencies**（AGENTS.md 硬约束），`node:sqlite` 可用但 5 表事务协调远超需要 |
| `memory.js` 三级 MEMORY.md + journal.jsonl                           | acw 蜂群无需跨会话记忆；现有 roster.json + trajectory 已够                                            |
| `memory-review` / `memory-tidy` 自动审查                             | 依赖「每 turn 结束自动跑一次模型审查」，与 acw 的无状态 worker 模型冲突                               |
| IM / 手机 App / 桌面 Electron 壳                                     | 与 acw 的 CLI + panel 定位无关                                                                        |
| 私有 bot、权限预设、隐私 scope                                       | acw 蜂群是同仓库协作者，无跨租户隔离需求                                                              |

**核心判断**：DS-Bot 是为「长驻、多用户、跨会话、有记忆」的团队设计的**重量级常驻架构**；acw 蜂群是「单任务、短生命、无状态」的**轻量编排框架**。直接照搬会违背 AGENTS.md 的 `zero runtime dependencies` 和 `<=600 行` 硬约束。

---

## 四、推荐落地路径（分三阶段，由轻到重）

### 阶段 A（本周可做，纯 prompt + 1 个原语）

1. 抽取「@mention 三态路由」语义 → 改 `buildOrchestrateLeadPrompt`，让 lead 明确区分「注释 @」和「真委派」。
2. 新增 `acw flow handoff <job-id>`：结构化交接摘要（目标/已完成/待办/证据）。
3. handoff 原语内置极简环检测（语义 4）。

### 阶段 B（下阶段，引入阶段门控）

4. `orchestrate()` 增加 `stages` 可选参数，lead 按阶段 fan-out + 证据验证推进。
5. roster.json 记录阶段状态，progress-monitor 按阶段渲染。

### 阶段 C（长期，视需要）

6. 若确有「跨会话、需记忆」的长期协作需求，再评估引入 `node:sqlite` 的**单表**协调（而非 DS-Bot 的 5 表），保持零依赖。

---

## 五、一句话总结

DS-Bot 群聊协作的**可借鉴价值**不在它的常驻架构，而在四套**协作语义**：**@mention 并行路由、handoff 交接摘要、/goal 阶段门控、wait-cycle 环检测**。acw 应抽取这四套语义，用「prompt 约束 + 轻量原语」的方式移植到现有 orchestrate/synthesize 上，而不是引入 DS-Bot 的重量级 SQLite 常驻团队实现。

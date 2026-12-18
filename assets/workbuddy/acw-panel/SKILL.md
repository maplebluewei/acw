---
name: acw-panel
description: 启动并在 WorkBuddy 结果区打开 acw PANEL 交互看板（蜂群列表 / 蜂巢图 / 任务详情 / 模型目录 / 删除）。当用户说「打开 acw 看板」「打开 acw panel」「看下看板」「看看蜂群任务」「open acw panel」「show acw board」，或要求把 acw 看板、蜂群图、任务面板开到预览区时使用。也适用于检查 panel 服务是否还在运行、需要重启 panel、或想切换看板工作区。
agent_created: true
---

# acw-panel：一句话打开 acw 看板

## Overview

把「定位 acw 仓库 → 启动本地 PANEL 服务 → 拿到带 token 的 localhost URL → 在右侧结果区打开可交互看板」封装为一次调用。看板直接读取真实 acw 状态数据，包含默认折叠的蜂群列表、`swarm · 名称` 前缀、蜂巢图、任务详情、宿主模型目录与删除操作。

## 触发后执行

始终按以下三步完成，不要只把 URL 打印给用户：

1. 运行技能自带脚本，取得 URL：
   ```bash
   node ~/.workbuddy/skills/acw-panel/scripts/open-panel.mjs --json
   ```
   从 JSON 中读取 `url`（以及 `repo`、`home`、`workspace`、`reused`）。默认输出也是纯 URL 一行。
2. 用 `present_files` 打开该 `url`，让看板出现在右侧结果区的网页预览页签；`cwd` 传 `repo` 或当前工作目录。
3. 用一句话回报结果：看板已打开、使用的工作区、是复用已有服务还是新启动的服务。若脚本失败或预览出现 500，不要只打印 URL：按下方「启动失败 / 500 回退」处理后再打开。

## 脚本行为（无需重复实现）

- **仓库定位**：依次尝试 `--repo`、`ACW_REPO`、当前目录向上 6 层、真实用户 home 下的 `acw` 及 `AISpace`/`Documents`/`Projects`/`IdeaProjects`/`src`/`repos` 一层子目录；通过 `bin/acw.mjs` + `src/panel/cli.mjs` 判定。
- **home 选择**：WorkBuddy 沙箱常把 HOME 覆盖为 `<realHome>/.wb-home-1`，其 `.acw/trajectories` 只有空测试目录。脚本在候选 home 中选 `.acw/trajectories/*/state.json` 数量最多的那个，避免看板空白。可用 `--home <dir>` 或 `ACW_PANEL_HOME` 覆盖。
- **服务常驻**：以 detached 子进程启动 `node bin/acw.mjs panel --json --no-open --home <home> --cwd <workspace>`，等待 JSON 输出并写入 `.runtime/panel.json`；进程不随脚本退出。
- **启动后首页校验**：拿到 URL 后连续两次请求 `/` 与 `/board.js`，要求都返回 200 且非空。仅监听成功、静态路由却返回 500 `Cannot serve /`（常见于 detached 进程继承沙箱文件读限制）时，脚本会杀掉该实例、不写 runtime、并报出带回退命令的明确错误，绝不返回坏 URL。
- **复用优先**：`.runtime/panel.json` 中的 URL 必须同时通过 `/api/workspaces` 与上述静态校验才复用；不健康则重新启动，不新开无谓端口。
- **工作区**：默认 `--cwd` 为当前工作目录，PANEL 内的工作区下拉可切换到其它 workspace。

## 启动失败 / 500 回退

若脚本报 `UI is unreadable`、`UI/static check failed`，或结果区页签打开后出现 `{"error":"Cannot serve /"}`：

1. 用后台任务方式在仓库目录启动服务（不依赖脚本的 detached 子进程）：
   ```bash
   cd <repo> && node bin/acw.mjs panel --json --no-open --home <home> --cwd <workspace>
   ```
   启动命令输出的 JSON 里取 `url`（`home`、`workspace` 可从脚本 `--json` 结果得到）。
2. 登记该 URL，脚本会再次做静态校验：
   ```bash
   node ~/.workbuddy/skills/acw-panel/scripts/open-panel.mjs --record <url> --json
   ```
3. 再用 `present_files` 打开返回的健康 URL；若结果区已有坏页签，可先关闭或覆盖它。
4. 仍失败时如实报出错误，并建议检查 `--repo` / `--home` 与沙箱文件读权限，不要打印可能返回 500 的 URL 当作成功。

## 可选参数

| 参数 | 用途 |
| --- | --- |
| `--force` | 忽略健康实例，强制新启一个服务并更新 runtime |
| `--repo <dir>` | 指定 acw 仓库路径 |
| `--home <dir>` | 指定 panel `--home`（决定 `ACW_HOME=~/.acw`） |
| `--cwd <dir>` | 指定看板初始工作区 |
| `--record <url>` | 把一个已在别处启动的 panel URL 登记为 runtime，便于后续复用 |
| `--json` | 输出结构化 JSON 而非纯 URL |

日志与状态文件位于技能目录 `.runtime/`（`panel.json`、`panel.out.json`、`panel.err.log`）。

## 注意事项

- 不要在执行结束时停止 panel 服务；服务需常驻，停止后结果区链接即失效。仅在用户明确要求关闭时才终止对应 pid。
- token 通过 URL query 传递，服务只绑定 `127.0.0.1`；不要把 URL 写入公开文档。
- 若结果区已有一个可访问的 acw panel 页签，直接复用即可，无需再跑脚本；也可先用 `--record` 登记它。
- 若看板为空，先检查 `home` 是否指向含真实轨迹数据的 home，再考虑 `--home` 覆盖或在 PANEL 内切换工作区。

# AURA AI · 技术架构说明

> 版本：v0.4（阶段一～三 + 升级：多模型讨论模式 / 供应商管理中心 / 桌面 0.4.0）· 2026-12-18
> 定位：Local-first 的通用 AI 智能体协作与自主执行平台（Windows 桌面应用）

## 1. 总体架构

```
┌──────────────────────────── AURA AI Desktop (Tauri 2 · WebView2) ───────────────────────────┐
│  apps/desktop  React 19 + TypeScript + Vite 8 + Tailwind v4 + Lucide                        │
│  ├─ 左侧导航（11 项，可折叠）   ├─ 中央工作区（最近对话 / 对话+任务会话 / 模型中心 / 智能体团队 / 规划中模块）│
│  └─ 右侧面板：空态六席说明 / 任务讨论室（TaskPanel）   └─ 主题（深色默认 / 浅色）              │
│                                                                                              │
│  src-tauri（Rust 薄壳，最小 capability）                                                      │
│    · 生成一次性会话令牌（32 字节随机，Hex）                                                   │
│    · 以 sidecar 方式拉起 Python 后端，经环境变量注入 AURA_AUTH_TOKEN / 端口                    │
│    · 仅暴露一个 IPC 命令 get_runtime_info() 给前端（拿端口与令牌）                             │
│    · 应用退出时杀死整个后端进程树（Job / kill_on_drop）                                        │
└──────────────────────────────────────────┬───────────────────────────────────────────────────┘
                                           │ HTTP 127.0.0.1:<随机端口> · Authorization: Bearer <token>
                                           │ SSE：/api/v1/conversations/{id}/messages（阶段二）
                                           │      /api/v1/tasks/{id}/events（阶段三，seq 可续传）
┌──────────────────────────────────────────▼───────────────────────────────────────────────────┐
│  backend（Python 3.13 · FastAPI · 独立可运行 · 打包为 PyInstaller onedir sidecar）          │
│                                                                                              │
│  api/           路由层：只做参数校验 + 调用服务，不写业务逻辑（system / providers / conversations / tasks / agents + sse.py）│
│  core/          配置（pydantic-settings）、令牌鉴权、讨论室护栏配置                              │
│  security/      权限分级、路径沙箱、凭据库封装（keyring）、命令策略与注入信封（阶段四）           │
│  models/        统一模型适配层：base（类型/HTTP/错误归一化）、adapters（三协议 + 测试连接）、registry（选服务/读凭据）│
│  orchestration/ 阶段三已落地：LangGraph 状态图（analyze → 讨论轮次 → verdict）、方案归一化与降级、  │
│                 后台运行器（暂停/继续/取消/重启恢复）、任务事件写入（task_events）               │
│  agents/        六席预置 Agent（提示词 / 职责 / 工具白名单），启动时幂等写入 agents 表           │
│  approvals/     任务级审批门已在阶段三落地（approvals 表 + /tasks/{id}/approve）；工具级审批与   │
│                 审批单过期 / 一次性消费 / TOCTOU 重校验在阶段四                                  │
│  tools/         Tool Gateway：注册、权限检查、审批拦截、审计、统一 execute()（阶段四）            │
│  memory/        四层记忆：会话上下文（阶段二）/ 任务状态（阶段三，LangGraph 检查点 + tasks）/   │
│                 项目记忆与用户长期偏好（阶段五）                                                 │
│  projects/      项目与知识库（导入、切分、检索；向量检索可插拔）（阶段五）                        │
│  storage/       SQLAlchemy 2.x async 模型 + 引擎；SQLite（WAL + 常驻连接）                       │
└──────────────────────────────────────────┬───────────────────────────────────────────────────┘
                                           │
     SQLite（WAL · 外键开启 · 备份/恢复）    本地文件系统（工作目录 / 产物 / 检查点 checkpoints.sqlite）   系统凭据库（keyring）
```

### 1.1 为什么是「Python 后端 + Tauri 壳」而不是纯 Rust 后端

- 智能体编排生态（LangGraph、MCP Python SDK、Playwright Python、文档解析）以 Python 为主，迭代快；
- 安全边界不依赖语言，而依赖**进程隔离 + 统一网关 + 后端强制执行**；
- 后端可独立运行、独立调试、独立测试（`uvicorn app.main:app`），Tauri 只是壳与进程管理者；
- 若某天需要更强的进程级沙箱，可在 Tool Gateway 的终端工具里替换为容器/Job Object 实现，接口不变。

### 1.2 前后端分离与通信约定

- 后端只监听 `127.0.0.1`，端口来自环境变量 `AURA_PORT`（Tauri 启动时选随机空闲端口；开发默认 `8765`）。
- 鉴权：除 `GET /healthz`（仅返回 `{"status":"ok"}`，无任何敏感信息）外，所有 `/api/v1/*` 必须携带 `Authorization: Bearer <token>`。
- 浏览器侧永远拿不到任意系统能力：前端只有 HTTP 客户端；Tauri 侧仅一个只读 IPC 命令。
- 实时事件：`text/event-stream`，每条事件形如 `id: N\ndata: <紧凑JSON>\n\n`；阶段二用于流式对话，阶段三的任务事件流沿用同一约定（事件持久化在 `task_events`，按 `seq` 重放 / 续传）。
- 错误统一为 `{ "error": { "code": "...", "message": "..." } }`（业务错误使用 FastAPI `detail`，前端统一读 `message` / `detail`）；未预期异常也返回 `{"error":{"code":"internal_error",...}}`，不把堆栈或请求内容回传给前端。

## 2. 任务生命周期（阶段三已落地前半段，阶段四～五完成后半段）

```
用户需求
  └─ Supervisor.analyze：判断复杂度（simple / complex）与关注点，复杂任务挑选 2–3 个席位   ← 阶段三 ✅
       ├─ simple → 总指挥直接产出轻量方案（不进讨论室）                                   ← 阶段三 ✅
       └─ complex → 讨论室（LangGraph 状态图，受 max_rounds / timeout / token_budget 约束） ← 阶段三 ✅
            R1 独立分析 → R2 交叉质询 → [R3 收敛表态]（每轮逐席发言并落库到任务会话）      ← 阶段三 ✅
            └─ Supervisor.verdict 融合发言：方案 + 步骤/依赖/负责席位 + 成本估算 + 风险 + 所需权限 + 交付物 + 未决分歧 ← 阶段三 ✅
            └─ 任务级审批门（人工批准 / 重新讨论 / 拒绝）                                 ← 阶段三 ✅
                 ├─ approve → 任务 approved（停在「等待阶段四工具执行」）                 ← 阶段三 ✅
                 ├─ reject  → 任务 rejected
                 └─ rework  → 旧审批单 expired，revision+1，新 thread_id 重新讨论
            └─ 执行：Supervisor 派发子任务，Executor 经 Tool Gateway 调工具               ← 阶段四
                 · 低风险：自动放行并记账
                 · 中风险：策略允许则执行，否则生成工具级审批单
                 · 高风险：一律挂起为审批单，人工批准后才继续
                 · 支持 pause / resume / cancel（阶段三已支持任务级暂停/继续/取消）
            └─ Reviewer 验收 → 交付成果 + 执行报告                                        ← 阶段四/五
```

**防死循环的三道闸**：`max_rounds`（默认 2，硬上限 3）、`timeout_seconds`（默认 240s）、`token_budget`（默认 24000）；超限时不再调用模型，由确定性降级方案 `synthesize_plan` 给出当前纪要并列出未决分歧（`degraded=true`），绝不伪造模型结论。

## 3. 核心数据模型（阶段一已建表，阶段二、三开始读写）

所有主键为 UUID 字符串（`TEXT`），所有时间戳为 UTC Unix 毫秒（`INTEGER`），所有表带 `created_at / updated_at`。

| 表 | 用途 | 关键字段（阶段三实际读写的以 ★ 标注） |
| --- | --- | --- |
| `projects` | 项目（数据隔离边界） | name, goal, workspace_dir, status |
| `conversations` | 对话（普通聊天 / 任务会话） | project_id, title, mode(chat/task) ★, model_provider_id ★, model_name ★, pinned |
| `messages` | 消息 | conversation_id, role(user/assistant/agent/system) ★, agent_id ★（讨论发言为席位 key）, content ★, content_type ★（`text` / `agent.r0` / `agent.r1` / `agent.r2`）, token_in/out ★, parent_id |
| `agents` | Agent 定义（预置 + 自定义） | key ★, name ★, role ★, description ★, system_prompt ★, model_provider_id, model_name, tool_allowlist(JSON) ★, budget_json, enabled ★, builtin ★ |
| `tasks` | 任务 | project_id, conversation_id ★, goal ★, complexity ★, status ★, plan_json ★, cost(JSON) ★, result(JSON) ★, error ★ |
| `task_events` | 任务事件（审计 + 断线重放） | task_id ★, seq ★, type ★, payload_json ★ |
| `approvals` | 审批单 | task_id ★, tool_call_id, risk_level ★, action ★（阶段三为 `plan.approve`）, target ★, requested_by ★（`supervisor`）, status ★, decided_by ★（`user`）, decided_at ★, decision_note ★, reason ★ |
| `tool_calls` | 工具调用记录（阶段四起写入） | task_id, step_id, agent_id, tool_name, args_json, result_json, status, risk_level, approval_id, duration_ms |
| `model_providers` | 模型供应商配置（**不含 API Key**） | name, kind(openai/anthropic/openai_compatible/ollama), base_url, default_model, fallback_models, api_key_ref(凭据库键名), enabled, is_default, last_test_status, last_test_at |
| `settings` | 应用级设置（KV，仅非敏感项） | key, value_json |
| `memories` | 记忆（四层，带 scope 隔离） | scope(conversation/task/project/user), scope_id, kind, content, source, pinned |
| `documents` / `document_chunks` | 知识库文档与切片（阶段五起使用） | project_id, title, mime, path, sha256 / document_id, ordinal, text, embedding_ref |

> API Key **永不入这些表**：`model_providers.api_key_ref` 只保存系统凭据库中的条目名（`keyring`：Windows Credential Manager / macOS Keychain / Linux Secret Service）。

## 4. 阶段二实现：凭据库、模型适配层与流式对话

### 4.1 凭据库（`app/security/credentials.py`）

- `SERVICE_NAME = "AURA-AI"`；每个模型服务的 Key 条目名为 `provider:<provider_id>`（`make_provider_ref`）。引用名本身不是秘密，可以入库、可以出现在接口响应里（字段 `api_key_ref`）。
- 读写删：`set_secret(ref, value)`（`strip`，拒绝空值）、`get_secret(ref) -> str | None`、`delete_secret(ref)`（条目不存在时幂等成功）。
- 掩码：`mask_secret(value)` 返回「前 3 + `…` + 后 4」；长度 ≤ 8 一律显示 `••••`。接口只返回 `has_key` 与 `key_hint`。
- **异常不降级**：任何 `keyring` 异常包装为 `CredentialError`，路由层映射 HTTP 503，消息中明确「不会以明文保存」；日志只记录 `type(exc).__name__`，不记录 `str(exc)`（避免把凭据带进日志）。
- 状态可见：`GET /system/status` 返回 `credentials: {backend, available, service}`（例如 `WinVaultKeyring`），模型中心与系统设置页直接展示。

### 4.2 统一模型适配层（`app/models/`）

```
会话 / 业务代码（ChatView 流式对话、任务编排节点 complete()）
      │  resolve_target(session, provider_id?, model?)  ← 读取配置 + 从凭据库取 Key
      ▼
ChatTarget { provider_id, provider_name, kind, base_url, api_key, model }
      │  stream_chat(target, turns, temperature?, max_tokens?, client?)
      ▼
OpenAICompatAdapter | AnthropicAdapter | OllamaAdapter
      │   AsyncIterator[StreamChunk]：type = delta(text) | usage(prompt/completion tokens) | done(finish_reason)
      ▼
SSE / JSON 事件 → 前端；usage 同时落库到 messages.token_in / token_out（阶段三任务里累计到 tasks.cost）
```

| 协议（`kind`） | 端点 | 关键约定 |
| --- | --- | --- |
| `openai` / `openai_compatible` | `POST {base}/chat/completions` | `stream: true`，`stream_options: {include_usage: true}`；`Authorization: Bearer`；`[DONE]` 结束；`choices[].delta.content`；`usage.prompt_tokens / completion_tokens` |
| `anthropic` | `POST {base}/messages` | `x-api-key` + `anthropic-version: 2023-06-01`；`max_tokens` 默认 1024；`system` 独立字段；事件 `message_start / content_block_delta(text_delta) / message_delta / message_stop / error` |
| `ollama` | `POST {base}/api/chat` | NDJSON；`message.content`；`done` 结束；`prompt_eval_count / eval_count / done_reason`；`options.num_predict`；不发送 `stream_options` |

- **Base URL 校验** `normalize_base_url(kind, raw)`：只允许 `http/https`；不得有空白；不得内嵌凭据（`@`）；必须含主机；≤300 字符；去尾部 `/`；未填写时回落到 `DEFAULT_BASE_URLS`（`openai_compatible` 必填）。HTTP 客户端 `follow_redirects=False`，3xx 统一映射为 `unexpected_redirect`。
- **错误归一化**（`ModelError(code, message, status)`）：HTTP 401/403 → `invalid_api_key`；404 → `not_found`；429 → `rate_limited`；400/422 → `bad_request`；5xx → `provider_unavailable`；`httpx.TimeoutException` → `timeout`；`ConnectError` → `unreachable`；其他网络错误 → `network_error`；流中途 `error` 对象 → `provider_error`；空回复 → `empty_response`。错误信息只截取上游 message 前 200 字，绝不拼接 Key 或请求头。
- **测试连接** `test_connection(target)`：发送「请只回复：ok」，`temperature=0.0`、`max_tokens=16`，返回 `{reply(≤200 字), latency_ms, prompt_tokens, completion_tokens}`；空回复抛 `empty_response`。临时测试（`POST /providers/test`）不读也不写数据库与凭据库。
- **解析优先级** `resolve_target()`：显式 `provider_id`（不存在 → `provider_not_found`，停用 → `provider_disabled`）→ 否则取 `enabled=true` 且 `is_default desc, created_at asc` 的第一条（没有 → `no_provider`）→ 模型为空 → `missing_model` → 非 ollama 缺 Key → `missing_api_key` → 凭据库不可用 → `credential_unavailable`。

### 4.3 会话与 SSE 协议（`app/api/routes/conversations.py`、`app/api/sse.py`）

- **会话操作**：`GET /conversations`（`q` 标题 / 预览搜索、`limit / offset`、`pinned desc, updated_at desc`，每条带 `mode / message_count / last_message_preview / last_message_role`）；`POST /conversations`（先解析模型，失败不落库）；`GET /conversations/{id}`（会话 + 全部消息按 `created_at asc, id asc`）；`PATCH`（标题 / 置顶 / 切换 `provider_id` + `model`；仅换服务时用该服务的默认模型）；`DELETE`（消息级联删除）。
- **列表预览 `_preview_text`**（阶段三新增）：取会话最后一条消息内容，去掉代码围栏、链接 URL（保留文字）、标题 / 引用 / 列表记号、`**` / `__` / 反引号并压缩空白后截 140 字——讨论室发言大量使用粗体与列表，避免列表里出现原始 Markdown 记号。
- **发送消息** `POST /conversations/{id}/messages`（`content` 1–32000，strip 后非空）：先 `resolve_target(conv.model_provider_id, conv.model_name)`——失败直接返回 400/404，**不产生用户消息**；成功则写入 user 消息，若标题仍为「新对话」则自动取首问（单行化、≤24 字 + `…`），读取历史（仅 `user/assistant`，跳过空内容，单条超长取尾部 24000 字，最多最近 40 条），返回 SSE。
- **SSE 事件**（每条 `id: N` + 紧凑 JSON，响应头 `Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`）：

| 事件 | 负载 | 说明 |
| --- | --- | --- |
| `start` | `conversation, user_message(或 null), assistant_message_id, provider_id, provider_name, model, regenerated_from` | 用户消息已落库；`assistant_message_id` 预分配 |
| `delta` | `text` | 增量文本（前端累积渲染） |
| `usage` | `prompt_tokens, completion_tokens` | 仅服务端累计，不发给前端 |
| `done` | `message, conversation, usage, finish_reason` | 助手消息已落库（含 token 数） |
| `error` | `code, message, partial_message(或 null)` | 已收到的部分文本同样落库并随事件返回 |

- **停止生成**：前端 `AbortController.abort()` → 传输断开 → 服务端生成器收到 `CancelledError / GeneratorExit` → `await asyncio.shield(_persist_assistant(...))` 保存已生成的部分文本（`saved` 标志防重复）后重新抛出；前端随后轮询会话接口直到最后一条为助手消息。
- **重新生成** `POST /conversations/{id}/regenerate`（可带 `message_id`）：只能针对助手消息；删除该消息及其之后的全部消息并 commit，再用剩余历史重新生成（请求中**不含**旧回复）；若会话只有末尾一条用户消息（上次在生成前失败），直接为该用户消息重试。
- **历史与截断**：`HISTORY_LIMIT=40`、`MAX_TURN_CHARS=24000`，只把 `user/assistant` 发给模型；`messages.parent_id` 记录该轮对应的用户消息（重新生成时更新为新回复所针对的用户消息）。
- **任务会话**：`conversations.mode = task` 的会话由 `POST /tasks` 创建 / 标记；讨论室发言以 `role=agent` 消息落库，不参与普通对话的 `user/assistant` 历史读取。

### 4.4 前端数据流（`apps/desktop/src/`）

- `lib/api.ts`：`request()` 统一 JSON 请求（超时 8s / 20s / 40s，视接口而定）；`streamChat(path, body, onEvent, signal)` 用 `fetch` + `ReadableStream` 读取，`TextDecoder` 按 `\n\n` 分块、`data:` 行解析为 `ChatEvent`；`streamTaskEvents(taskId, after, onEvent, signal)` 订阅任务 SSE，解析 `id:` 与 `data:` 行（忽略 `: ` 注释行）；中止时抛出 `AbortError`。
- `ChatView`：发送消息时先插入 `temp-` 本地消息 → `start` 用服务端 user 消息替换 → `delta` 累积到 `streamText` → `done` 用落库消息替换并清空流式文本 → `error` 展示错误卡片（`no_provider / missing_api_key / provider_disabled / credential_unavailable` 给「前往模型中心」，其余给「重试」）。停止后（`AbortError`）轮询 `GET /conversations/{id}` 直到服务端保存完成。任务会话的订阅与审批操作见 §5.8。
- `App.tsx`：在线时 15s 心跳、离线 2.5s 快速重试；`online` 变为真时拉取模型服务与会话列表；`notice` 6s 自动消失；视图切换（`recent / chat / models / agents / settings / planned`）。

## 5. 阶段三实现：多智能体编排、讨论室与审批门

### 5.1 编排图（`app/orchestration/nodes.py`、`runner.py`）

```
START ──► analyze ──(simple 或已停止)──────────────────────────────┐
              │                                                     ▼
              └─(complex)──► round_1 ──► round_2 ──[max_rounds=3]──► round_3 ──► verdict ──► END
                                │             │                          ▲
                                └─(stopped)───┴──────────────────────────┘（通过条件边跳过剩余轮次）
```

- 状态 `TaskState`：`task_id / conversation_id / goal / revision / feedback / max_rounds / token_budget / timeout_seconds / deadline_ms / tokens_used / prompt_tokens / completion_tokens / model_calls / complexity / reason / focus / seats / round / contributions / stopped_reason / stop_message / plan`。`contributions` 累积每个席位的发言（`round / round_idx / round_label / agent_key / agent_name / content / message_id / token_in / token_out`），供后续轮次、裁决与降级方案使用。
- **检查点**：runner 用 `AsyncSqliteSaver.from_conn_string(<数据目录>/checkpoints.sqlite)` 编译图，`graph.ainvoke(state, configurable={"thread_id": "<task_id>:r<revision>", "recursion_limit": 40})`；每次 `rework` 生成新的 `revision` 与新的 `thread_id`，历史版本的检查点保留不串线。
- **运行器**（`runner.py`）：`start_task(task_id, revision, feedback, opts)` 在运行中的事件循环里创建后台 `asyncio.Task`；`_run` 捕获 `CancelledError / TaskCancelled` → `_finalize_cancelled`，`ModelError` → `_finalize_failed(code, message)`，其他异常 → `unknown_error`（堆栈只进后端日志）。`recover_interrupted_tasks()` 在启动时把 `queued / analyzing / discussing / drafting / paused` 的任务统一标 `failed(code=interrupted)` 并写事件——**不做跨进程自动续跑**；`shutdown_runners()` 在应用关闭时取消全部后台任务。
- **控制与暂停**（`control.py`）：`TaskControl` 持有暂停 / 取消标志与 `asyncio.Event`；`_guarded_complete` 在每次模型调用前、轮次节点在每轮开始与每席发言前 `await control.checkpoint()`：取消抛 `TaskCancelled`，暂停则挂起直到 `resume()`；`pause / resume / cancel` 路由只对活动任务生效（否则 409）。

### 5.2 讨论室节点与提示词

- `node_analyze`：总指挥输出 `{"complexity": "simple|complex", "reason", "focus", "seats"}`（`MAX_ANALYZE_TOKENS=320`）；`_pick_seats` 只保留 `DISCUSSION_CANDIDATES` 内的席位 key、去重、截到 `max_seats`，`complex` 且不足 2 席时回落 `DEFAULT_SEATS`（researcher / planner / analyst）。事件：`analysis.started` → `supervisor.decision{complexity, reason, focus, seats:[{key,name}], rounds, provider_name, model}`。
- `_make_round_node(round_no)`：`round.started{round, round_idx, label, seats}` → 按席位顺序：`agent.thinking{round, round_label, agent_key, agent_name, model}` → `complete(target, [system(席位预置提示词), user(本轮 prompt)], max_tokens=720, temperature=0.4)` → 裁剪到 `MAX_TURN_CHARS=2200` → 落库 `messages(role="agent", agent_id=席位 key, content_type="agent.r{round_idx}", token_in, token_out)` → `agent.spoke{round, round_idx, round_label, agent_key, agent_name, message_id, content, token_in, token_out}` → 轮末 `round.completed{round, label, duration_ms}`。
- 轮次 prompt 结构（`_round_prompt`）：任务目标 + 总指挥关注点 + 用户修改意见（rework 时）+ 此前全部发言（`【第N轮 · 标签 · 席位名】`，每条截 800 字）+ 本轮要求：
  - `R1 独立分析`：给出立场、依据与最担心的问题，不重复他人；
  - `R2 交叉质询`：点名其他席位并引用其观点，指出分歧或漏洞，可修正自己上一轮判断；
  - `R3 收敛表态`：明确「同意 / 有条件同意 / 反对」与遗留风险。
- `node_verdict`：`verdict.started` → 置任务 `drafting` → 汇总全部发言（每条截 800 字）交总指挥输出方案 JSON：`complex` 用 `MAX_VERDICT_TOKENS=3072`，`simple` 用 `MAX_SIMPLE_PLAN_TOKENS=800`（`_simple_plan_prompt`，无讨论纪要）；`extract_json_object` 解析失败时**同一轮内重试一次**（`MAX_VERDICT_RETRY_TOKENS=2400`，把上次输出截 1200 字作为 assistant 轮次附上，并要求 steps 3–4 步、每步 detail ≤ 60 字、各清单 ≤ 3 条）。提示词要求：3–6 步、每步可验收、标注负责席位与依赖；summary 120–200 字；清单各 ≤ 5 条；只输出紧凑合法 JSON（无围栏 / 无注释 / 无尾随逗号 / 字符串内无裸换行）。
- **用量与预算**：每次模型调用后 `usage.updated{prompt_tokens, completion_tokens, tokens_used, token_budget, model_calls}` 并写 `tasks.cost`；`_guarded_complete` 在调用前检查 `token_budget - tokens_used <= 0` → `TaskStopped("token_budget")`、`remaining <= 1s` → `TaskStopped("timeout")`，单次调用超时取 `min(remaining, 120s)`；捕获 `TaskStopped` 后发 `budget.exceeded` / `timeout.reached` 并进入 `verdict`（带 `stopped_reason`）。
- **降级**（`synthesize_plan`）：`stopped_reason = token_budget | timeout | invalid_plan` 时不调用模型，按每个席位最新发言（每条截 320 字）生成确定性方案：仅 1 步「汇总当前讨论纪要并人工裁决」、1 条交付物、1 条风险、1 条未决分歧，`degraded=true` + `stop_reason`；界面方案卡片显示降级徽标与原因。

### 5.3 结构化方案与注入防护（`app/orchestration/plan.py`）

- **模型输出只是提案**：`RawPlan` 的所有字段类型为 `Any` 且 `extra="ignore"`，模型即使伪造 `approved: true`、`status: "approved"`、`approval: {...}` 也会被直接丢弃；`PlanStep` 同样 `extra="ignore"`；最终 `plan` 字典由 `normalize_plan` 重新构造，不含任何状态字段——状态机只由后端代码推进（单测 `test_agent_output_cannot_self_approve`）。
- `normalize_plan(raw, goal, revision, cost, stop_reason, degraded)` 收紧规则：
  - `steps` 最多 `MAX_STEPS=10`；重建 id 为 `s1..sn`，把模型给的旧 id 映射到新 id；`depends_on` 只保留存在的、非自身的、去重的依赖；`owner` 非法回落 `executor`；`risk` 非法回落 `low`；`estimated_tokens` 夹在 0–200000；`title` ≤ 140 字、`detail` ≤ 900 字、`summary` ≤ 2000 字；`tools` ≤ 6 个、每个 ≤ 40 字；
  - `deliverables` ≤ 10 条（每条 ≤ 160 字）、`risks` ≤ 10 条（≤ 240 字）、`open_disagreements` ≤ 8 条（≤ 240 字），均去重去空；
  - `required_permissions` 仅保留 `PERMISSION_KINDS`（`read_files / write_files / run_terminal / network / delete / install / network_publish / system_config`）内的值、最多 8 个；
  - 无有效步骤时补一个 `owner=planner` 的兜底步骤 `s1`；输出的 plan 固定含 `goal / summary / steps / deliverables / risks / required_permissions / open_disagreements / revision / degraded / stop_reason / cost`。
- `extract_json_object(text)`：先尝试 ```json 围栏内容，再尝试首个 `{` 到最后一个 `}`；对候选依次尝试原文与去尾随逗号版本；`json.loads(..., strict=False)` 容忍字符串内未转义的控制字符（中文方案里的裸换行很常见）；截断或非 JSON 返回 `None`。
- `plan_risk_level(plan)`：取所有步骤的最高风险（`high > medium > low`），作为审批单 `risk_level`。
- **长度与权限边界**：单席发言 ≤ 2200 字、分析 / 裁决输出 token 上限、清单条数与长度上限、权限枚举白名单——模型无法通过超长或畸形输出撑爆数据库、撑爆预算或给自己加权限。

### 5.4 审批门（`app/api/routes/tasks.py`）

```
POST /tasks/{id}/approve  {decision: approve|reject|rework, note}
   ├─ rework 且 note 为空 → 400
   ├─ 任务不在 awaiting_approval 或审批单不是 pending → 409
   ├─ approve → approval.status=approved, task.status=approved, decided_by="user", 事件 task.approved
   ├─ reject  → approval.status=rejected, task.status=rejected, decided_by="user", 事件 task.rejected
   └─ rework  → approval.status=expired（decision_note=用户意见）, task.status=queued, complexity="unknown",
                revision+1, cost 清零, 事件 task.rework,
                start_task(task_id, revision=revision, feedback=note, opts=原护栏)  ← 新一轮从 analyze 重新开始
```

- 审批单由 `node_verdict` 在方案落库时创建：`action="plan.approve"`、`requested_by="supervisor"`、`risk_level=plan_risk_level(plan)`、`target=目标前 120 字`、`reason=方案摘要前 300 字`、`status="pending"`；同一任务此前遗留的 `pending` 审批单会被置 `expired`。
- `GET /tasks/{id}` 返回 `{task, approval}`：`approval` 取 `result.approval_id` 指向的审批单（即当前或最后一次审批单）。
- 审批接口只认 Bearer 令牌；`decided_by` 无条件写 `"user"`，不读取请求体中的任何身份字段。
- **批准后不执行**：`approve` 只把任务置 `approved`，`executor` 席位不调用任何工具；工具执行与工具级审批在阶段四。

### 5.5 任务事件流协议（`app/orchestration/events.py`、`GET /tasks/{id}/events`）

- `emit_event(task_id, type, payload)`：在同一事务语义内取 `max(seq)+1`（从 1 起）写入 `task_events(id, task_id, seq, type, payload, created_at)`，返回 `{seq, type, task_id, payload, created_at}`。
- SSE 响应：每条 `id: <seq>\ndata: <紧凑JSON>\n\n`；响应头 `Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`。
- 起点：`Last-Event-ID` 头优先，其次 `after` 查询参数，缺省 0；先按 `seq asc` 重放 `seq > after` 的持久化事件，再轮询（约 0.15s）新事件；任务进入 `SSE_END_STATUSES = {awaiting_approval, approved, rejected, cancelled, failed}` 且没有新事件时发送 `: end` 注释并正常关闭；客户端断开即结束生成器。**待审批时事件流自然结束**——`rework` 之后必须重新订阅，从上次 `seq` 续传。

| 事件类型 | 关键载荷 |
| --- | --- |
| `task.created` | `task, conversation_id, options{max_rounds, token_budget, timeout_seconds}` |
| `analysis.started` | `status="analyzing"` |
| `supervisor.decision` | `complexity, reason, focus, seats[{key,name}], rounds, provider_name, model` |
| `usage.updated` | `prompt_tokens, completion_tokens, tokens_used, token_budget, model_calls` |
| `round.started` | `round, round_idx, label, seats[{key,name}]` |
| `agent.thinking` | `round, round_label, agent_key, agent_name, model` |
| `agent.spoke` | `round, round_idx, round_label, agent_key, agent_name, message_id, content, token_in, token_out` |
| `round.completed` | `round, label, duration_ms` |
| `budget.exceeded` / `timeout.reached` | `reason, message, tokens_used, budget, model_calls` |
| `verdict.started` | `status="drafting"` |
| `plan.ready` | `task, approval`（含方案 JSON 与审批单） |
| `task.paused` / `task.resumed` | `status` |
| `task.cancelled` / `task.failed` | `task.cancelled{status}` / `task.failed{code, message, status}` |
| `task.approved` / `task.rejected` / `task.rework` | `status, approval_id, note`（rework 另有 `revision`） |

### 5.6 讨论室 / 方案 / 审批的前端实现（`ChatView.tsx`、`TaskPanel.tsx`、`AgentPanel.tsx`、`lib/task.ts`）

- **两种模式**：空会话输入区是「对话 / 任务」分段按钮；任务模式下发送走 `sendTask(text)` → `POST /tasks {goal}`；已有任务或 `conversation.mode === 'task'` 时输入区替换为任务状态条（状态徽标、说明、「返回启动台」）。
- **订阅与派生状态**：`taskId` 变化时重置 `lastSeqRef=0` 与 `decision / progress / log`；`streamTaskEvents(taskId, lastSeqRef.current, onEvent, signal)` 逐事件：`agent.thinking` 设置 `progress.activeAgent`；`agent.spoke` 更新 `progress`（已发言席位、轮次、`lastSpoke`）并触发 `reloadConversation(false)` 回读落库消息；`plan.ready` 设置 `task / approval`；`budget.exceeded / timeout.reached / task.failed` 写入日志并刷新；事件流结束后 `GET /tasks/{id}` 同步权威状态、并再次回读会话。
- **rework 重订阅**：`decideTask('rework', note)` 成功后本地清空 `plan / approval / decision / progress`、`status` 置 `queued`、`streamGen++`，effect 依赖 `[taskId, streamGen]` 重新调用 `streamTaskEvents(taskId, lastSeqRef.current, …)`，从 `task.rework` 之后续传新版本的完整事件；`[taskId]` 变化的 effect 只负责清零游标（避免重放旧版本日志）。
- **面板**：`TaskPanel` 分区为任务目标 / 总指挥决策 / 讨论室席位 / 护栏与用量 / 操作按钮 / 方案卡片 / 审批门 / 事件日志；`describeTaskEvent` 把每个事件翻译成中文日志行（如「Planner · 策划师 正在思考（第 1 轮 · 交叉质询）」「方案已生成，等待用户审批」）。`App` 持有 `taskView`（由 `ChatView` 经 ref 上抛，避免内联回调引起重复渲染 / 订阅循环），`AgentPanel` 在 `view === 'recent' && activeChatId` 且存在 `taskView` 时渲染讨论室（`w-[352px]`），否则显示六席阵容与护栏说明。
- **会话消息**：`role=agent` 的消息显示席位首字母头像、席位简称 + 轮次标签（`ROUND_LABELS[m.content_type]` → `独立分析 / 交叉质询 / 收敛表态`）、Markdown 正文与 token 行；`taskRunning && progress.activeAgent` 时在底部显示 `data-testid="agent-thinking"` 气泡。
- **智能体团队页**（`views/AgentsView.tsx`）：`GET /api/v1/agents` 渲染六张卡片（名称、key、角色徽标、职责、模型绑定、工具白名单、可折叠系统提示词）；`SettingsView` 的 `DISCUSSION GUARDRAILS` 区块读取 `/system/status` 的 `discussion` 配置。
- **路由清理**：`Sidebar` 点击「最近对话」回到启动台并清空 `activeChatId / taskView / chatTitle / pendingPrompt`；`openConversation / backToRecent / startNewChat / startNewTask` 均清理或重设 `taskView`。

### 5.7 阶段三缺陷记录与修复

1. **Markdown 渲染器死循环（严重）**：讨论室开始后页面主线程卡死。根因是 `components/Markdown.tsx` 的模块级 `/g` 正则 `INLINE` 在 `renderInline` 递归解析 `**粗体**` 时被内层调用重置 `lastIndex=0`，外层 `while (INLINE.exec(...))` 又从 0 匹配到同一个 token，永不前进；阶段二回复恰好不含粗体所以未暴露。修复：`INLINE_SRC` 字符串常量，每次 `renderInline` 局部 `new RegExp(INLINE_SRC, 'g')`。
2. **rework 后界面不再显示审批门**：事件流在 `awaiting_approval` 时已结束，rework 后没有新订阅。修复：`decideTask` 的 rework 分支 `streamGen++` 触发重新订阅（从 `lastSeqRef.current` 续传），并在本地先清空旧方案与旧审批单（否则会短暂显示已过期的旧版方案）。
3. **会话列表预览出现原始 Markdown**：后端 `_summary` 直接截取发言原文。修复：`_preview_text` 抹掉记号再截断（单测 `test_conversation_preview_strips_markdown`）。
4. **裁决输出截断导致降级**：中文方案 JSON 在 `max_tokens=2048` 下偶发被截断，重试上限 1600 同样偏紧 → 两次解析失败后进入 `invalid_plan` 降级（1 步方案）。修复：`MAX_VERDICT_TOKENS` 提到 3072、重试 `MAX_VERDICT_RETRY_TOKENS` 2400；提示词明确 summary / title / detail / 清单的字数与条数上限；`extract_json_object` 用 `strict=False` 容忍裸换行；新增单测 `test_extract_json_object_tolerates_raw_newlines_and_fences`、`test_verdict_retry_recovers_from_truncated_output`。
5. **自检脚本定位竞态**：候选席位徽标计数把简介段落算进去 → 改为按 `article` 卡片计数；从「智能体团队」点「最近对话」后仍停在原会话 → `onNavigate('recent')` 清空当前会话；任务卡片定位取到置顶的阶段二会话 → 按 `hasText: '多智能体任务'` 定位。
6. **`browser.close()` 偶发挂起**：自检 `finally` 用 `Promise.race([browser.close(), sleep(8000)])` 兜底。

## 6. Tool Gateway（阶段四已落地）

所有工具实现同一协议：

```python
class Tool(Protocol):
    name: str
    description: str
    risk: RiskLevel            # low / medium / high（声明，网关校验）
    parameters: type[BaseModel]
    async def execute(self, args: BaseModel, ctx: ToolContext) -> ToolResult: ...
```

网关对**每一次**调用固定执行以下管线（不可绕过，与模型提示词无关）：

1. 注册表查找与参数 Pydantic 校验；
2. 权限判定（工具声明的风险 vs 当前 Agent 的 `tool_allowlist` vs 会话授权目录）；
3. 策略引擎：低风险直接放行；中风险需满足条件；高风险一律创建 `approvals` 记录并挂起；
4. 执行（带超时、可取消；取消后不再产生后续调用）；
5. 结果脱敏（截断超长输出、抹除凭据样式字符串）+ 写入 `tool_calls` 审计；
6. 失败分类：可重试（网络/超时）→ 退避重试；不可重试 → 上抛给编排层。

**阶段四实现（v0.4.1）**

- 代码：`app/tools/{base,sanitize,file_tools,shell_tools,registry,gateway}.py`、`app/security/commands.py`、`app/approvals/service.py`、`app/orchestration/executor.py`、`app/api/routes/tools.py`。
- 已注册工具：`list_dir` / `read_file`（low）、`write_file` / `make_dir`（medium，覆盖前备份）、`delete_file`（high）、`run_command`（风险由命令策略判定）。
- 命令策略：无 shell 元字符、默认拒绝未知命令、白名单只读 / 受控写入 / 危险高风险；环境变量白名单透传。
- 工具级审批：15 分钟过期、一次性消费、TOCTOU 重校验；批准后 `resume_after_tool_approval` 从断点继续执行器。
- 方案执行器：任务 `approved` 后按 `depends_on` 拓扑序推进 `plan.steps`；模型输出工具提案 JSON，网关决定是否执行；进度写 `task.result.execution`。
- 增量：`http_fetch`（受限网络读取，medium）与 `mcp_call`（MCP 外部工具，high）已注册；浏览器操作在 `describe_registry()` 仍标 `planned`，调用即 `unknown_tool`，不伪装可用。
- MCP 管理（`app/mcp/client.py`、`app/mcp/service.py`、`app/api/routes/mcp.py`、`app/tools/mcp_tools.py`）：自实现 MCP JSON-RPC 2.0 客户端（stdio 子进程 / Streamable HTTP），握手后可发现工具与资源目录；`mcp_call` 经网关高风险审批后建立短连接调用并清理进程；环境变量值存系统凭据库，DB 只存变量名（`mcp_servers`，迁移 0005）。

阶段三已落地的部分：任务级审批门（`approvals` 表的创建 / 决策 / 过期 / 409 守卫）、`approvals` 序列化、审批门前端、事件协议。安全细节见 `docs/SECURITY.md`。

## 7. 记忆分层

| 层 | 生命周期 | 写入策略 |
| --- | --- | --- |
| 会话上下文 | 当前对话 | 自动（消息表，阶段二已实现） |
| 任务状态 | 当前任务 | 自动（LangGraph 检查点 `checkpoints.sqlite` + `tasks` / `task_events`，阶段三已实现） |
| 项目记忆 | 项目存在期间 | 显式：Agent 提议 → 用户确认，或用户手动保存（阶段五已实现，`app/memory/` + `/api/v1/memories`） |
| 用户长期偏好 | 永久 | **只能**由用户主动保存；不自动写入聊天内容（阶段五已实现，`scope=user` 仅接受 `source=user`） |

## 7A. 升级 v0.4.0 实现：双模式、多模型讨论引擎与供应商管理中心

### 7A.1 双模式与共用边界

- `App.tsx` 维护 `mode: 'collab' | 'debate'`、`lastCollabView`、`activeDebateId`；`TopBar` 分段切换不重挂载会话；`sidebar` 新增「模型讨论室」（`debate`）。
- 共用：供应商与模型目录、系统凭据库、SQLite（23 表）、对话 / 项目 / 任务记录、安全护栏、事件流规范（SSE `id: seq` + 紧凑 JSON）。
- 独立：协作模式走 `app/orchestration/`（LangGraph 状态图）；讨论模式走 `app/debate/engine.py`（`asyncio.gather` 五阶段），互不调用。

### 7A.2 讨论引擎（`app/debate/engine.py`）

```
POST /api/v1/debates
  → DebateRun(session, participants, options)
  ├─ stage independent : 各参与者并发生成独立方案（互不可见）        → debate_messages(stage=independent)
  ├─ stage cross_review: 读取其他参与者公开方案，产出结构化评审（优点/不足/逻辑技术问题/风险/可借鉴）
  │                       评审同时可提出结构化意见 → debate_opinions                    （单模型跳过）
  ├─ stage revise      : 读取本轮全部公开意见 → 逐条接受/拒绝+理由+修改后方案            （单模型跳过）
  │                       → debate_revisions(original_plan, received_opinions, accepted, rejected, revised_plan)
  └─ stage review      : 评审模型（可指定，默认第一个参与者）产出综合方案/共识/分歧/权衡/风险/任务/推荐
                          → debate_conclusions（非简单拼接；解析失败 → review_invalid 降级）
```

- 每轮 `round_no = 1..rounds`；阶段切换点 `await control.checkpoint()` 使 `pause` 生效；`asyncio.gather` 并行调用，单模型异常只把该参与者置 `failed` 并记 `participant.failed`，其余继续。
- 控制：`pause / resume / finish / cancel`；`retry(pid)` 将参与者重置 `queued` 并在阶段末尾重跑（每阶段最多 3 轮）；`remove(pid)` 置 `removed`，其迟到结果被丢弃。
- 预算与降级：每次调用后 `_record_usage` 累计 tokens 与按单价计算的费用（`pricing_configured`、跨币种标 `MIXED`）；超过 `token_budget / timeout_seconds / cost_budget` 抛 `DebateStopped(reason)`，中止后续调用并生成 `degraded=true, stop_reason=...` 的确定性结论。
- 流式：对每个参与者调用 `models.adapters.stream_chat`，按 `DELTA_THROTTLE_SECONDS=0.35` 节流推送 `participant.delta{chars, preview}`（仅摘要，不落全文、不落隐藏思维链）；完整公开输出在阶段完成后写 `debate_messages` 并推 `message.created`。

### 7A.3 事件协议（`debate_events` 表，SSE `GET /api/v1/debates/{id}/events?after=seq`）

| 事件 | 关键 payload | 前端动作 |
| --- | --- | --- |
| `debate.created` / `debate.started` | `session` | 初始化头部状态 |
| `round.started` | `round_no` | 轮次筛选与分组 |
| `stage.started` / `stage.completed` | `stage`, `round_no` | 阶段进度 chips |
| `participant.status` | `participant_id`, `status`, `stage`, `round_no`, `latency_ms?` | 卡片状态徽标 / 工作时动效 / 阶段 |
| `participant.delta` | `participant_id`, `chars`, `preview` | 卡片流式摘要（真实 chunk） |
| `participant.failed` | `participant_id`, `error` | 错误块 + 重试按钮 |
| `participant.retried` / `participant.removed` | `participant_id` | 状态复位 / 移出 |
| `message.created` | `participant_id`, `message`（含 `stage`, `structured`） | 时间线 / 并列视图与事件日志 |
| `opinion.created` / `opinion.updated` | `opinion`（`from`, `target`, `kind`, `severity`, `claim`, `rationale`, `response?`） | 意见关系视图与卡片 chips |
| `revision.created` | `revision`（`received`, `accepted`, `rejected`, `revised_plan`, `diff`） | 修改前后对比 |
| `usage.updated` | `session`（总量 / 费用）, `participant` | Token 进度条 / 费用统计 |
| `conclusion.ready` | `conclusion`, `cost` | 结论卡片 |
| `debate.paused/resumed/finish_requested/completed/failed/cancelled` | `session` | 终态控制与事件流结束 |

- 事件写入在每事件循环 `asyncio.Lock` + `exclusive()` 下串行分配 `seq`；`streamDebateEvents` 断线后按 `after=seq` 重连，终态后前端再拉一次详情兜底。

### 7A.4 供应商管理中心与模型目录

- `model_providers` 增量列 `vendor`（24 字符厂商标识）与 `pricing`（JSON `{input_per_mtok, output_per_mtok, currency}`）；新表 `models`（`provider_id, model_id, label, context_window, input_price, output_price, currency, capabilities, source, enabled`，唯一索引 `provider_id + model_id`）；`model_credentials` 只存 `ref` 与 `key_hint`（掩码），不存明文 Key。
- `GET /api/v1/providers/vendors` 返回 10 类厂商预置（`openai / anthropic / google / deepseek / zhipu / qwen / moonshot / ollama / openai_compatible / custom`，含 `kind / default_base_url / default_model / fallback_model / pricing / needs_key`），前端套用预置但允许任意覆盖。
- 模型目录来源：`default / fallback`（Provider 字段）、`remote`（`POST /{id}/fetch-models` 由适配器调用远端 `/models` 或等价接口并 `_extract_model_ids` 清洗后合并进目录）、`preset`、`manual`（`POST /{id}/models`，重复 409，默认模型不可删 400）。`buildModelOptions` 合并目录中 `enabled` 的模型，供对话与讨论选择。
- 适配器能力：`ADAPTER_CAPABILITIES[kind] = {chat, stream, usage, tools, structured_output}`；不支持的能力显式 `False`，`/providers` 响应透出，界面显示「· 不支持」；未知能力不会被假定为支持。
- Gemini 适配器：`POST {base}/models/{model}:streamGenerateContent?alt=sse`，Key 通过 `x-goog-api-key` 请求头传递（不写日志、不入库），解析 `candidates[].content.parts[].text` 与 `usageMetadata`。

### 7A.5 前端讨论室（`views/DebateView.tsx`）

- 状态：`detail`（session / participants / messages / opinions / revisions / conclusion / cost）、`logs`（事件 → 中文日志行，`lib/debate.ts::describeDebateEvent`）、`previews`（流式摘要）；SSE 回调按事件增量 `applyEvent` 更新，终态后不覆盖。
- 三视图：时间线（按轮次 → 阶段分组，`MessageCard` 对 cross_review / revise / review 的结构化字段分别渲染，含「原始公开输出」折叠）、并列对比（每参与者列：状态、独立/修改后方案、评价计数、用量）、意见关系（from → target、类别、严重度、轮次、处理状态、claim/rationale/处理说明）。
- 右侧参与者卡片：状态徽标（`participantTone`）、第 N 轮 / 阶段 / 调用次数 / 最近耗时、流式摘要、最近输出、错误、意见数 / 评价模型数 / 方案修改 vN / 费用 / tokens、最近意见 chips、展开公开输出、重试（`failed` 且 active）、移出（确认）。
- 结论卡片 `ConclusionCard`：降级横幅（`stop_reason` 文本）、综合方案、共同认可、推荐方案与理由（含备选）、仍存分歧（topic / 各立场 / 原因）、权衡、风险清单、可执行任务清单（优先级标签，明确「仅为建议，不会自动执行」）、导出 Markdown / JSON。

## 8. 关键目录

```
AURA-AI/
├── apps/desktop/          # React 19 + Vite 8 + Tailwind 4 + TS；src-tauri/ 为 Tauri 2 壳
│   └── src/{components,views,lib}：Markdown / Sidebar / TopBar（模式切换）/ AgentPanel / TaskPanel；
│       RecentView / ChatView / DebateView（模型讨论室）/ ModelCenterView / AgentsView / PlannedView / SettingsView；
│       api.ts / types.ts / task.ts / debate.ts / nav.ts
├── backend/               # FastAPI 独立后端（pyproject.toml 锁定全部依赖版本）
│   ├── app/{api,core,security,models,agents,orchestration,debate,tools,approvals,memory,projects,storage}
│   ├── migrations/        # Alembic（0001 初始 → 0002 多模型讨论）
│   └── tests/             # pytest（安全用例强制；MemoryKeyring + FakeLLM 夹具；test_debate.py 讨论引擎用例）
├── docs/                  # 架构 / 安全 / 路线图 / 阶段报告 / 升级审查 / 用户手册 / 截图（phase1/ phase2/ upgrade/）
├── scripts/               # dev.mjs / gen-icons.mjs / selftest.mjs（真实模型端到端）/ build-sidecar.ps1
└── assets/                # 图标与静态资源
```

## 9. 已确认的环境限制与替代决策（2026-12-18 实测）

| 项目 | 结论 | 处理方式 |
| --- | --- | --- |
| Rust / cargo / MSVC | 本机**未安装**（无 `cargo`、`rustc`、`cl.exe`） | `src-tauri` 工程与配置已按 Tauri 2.13 写好；在本机无法编译 `.exe/.msi`，需在装有 Rust + VS Build Tools 的环境执行 `npm run tauri build`。开发期用 Vite dev（1420）+ FastAPI（8765）验证与桌面壳一致的 UI 与接口。 |
| Node 22.23 / npm 10.9 | 可用 | — |
| Python 3.13.14 | 可用（3.12 亦在） | 后端使用独立 `.venv`；sidecar 打包用 PyInstaller（阶段六） |
| WebView2 | 无法用 `reg` 查询（沙箱禁止） | 安装包在阶段六用 Tauri 默认 bootstrapper 模式补齐 |
| Playwright | Node 侧已可用（Chrome） | 浏览器工具（阶段四）与 E2E 自检共用 |
| 系统凭据库（Windows） | `keyring 25.7.0` 使用 `WinVaultKeyring`，读写往返实测通过；`reg.exe` 被沙箱禁用不影响 `CredWrite/CredRead` | 测试用 `MemoryKeyring` 隔离，绝不触碰真实凭据库 |
| 模型可用性 | 沙箱提供 `DEEPSEEK_API_KEY` / `LLM_BASE_URL=https://api.deepseek.com/v1` / `LLM_MODEL=deepseek-chat`（只注入环境变量，不写入产物） | 真实联调与自检使用；正式使用由用户在模型中心填写自己的 Key 或配置本地 Ollama |
| 真实模型输出长度波动 | 中文方案 JSON 偶发接近 max_tokens 上限 | 阶段三把裁决上限提到 3072 / 重试 2400、收紧提示词、容忍裸换行，并保留「重试一次 → 确定性降级」兜底；自检若恰逢降级会明确失败而不是误报通过 |

### 替代决策记录

- **不引入 `uv`**：本机无 uv，`venv + pip` 已足够，减少一层工具依赖。
- **TypeScript 7**（原生编译器）为当前最新稳定版；如遇生态兼容问题回退 5.9.x，不影响 `tsc --noEmit` 语义。
- **Vite 8 / Tailwind 4.3**（`@tailwindcss/vite` 插件）为当前最新稳定版，均为正式版而非实验特性。
- **不引入厂商 SDK**（openai / anthropic）：协议为简单的 HTTP + SSE / NDJSON，用 `httpx` 直接实现三协议，错误归一化、取消、超时均可控，也避免 SDK 版本升级带来的行为差异；测试用 `httpx.MockTransport` 覆盖。
- **不引入第三方 Markdown / SSE 库**：自写解析器零依赖、不注入 HTML（天然规避 XSS），并对流式未闭合代码围栏做了处理。
- **凭据库不用 `keyring` 之外的自研加密文件**：系统凭据库由操作系统保护，避免「自写加密 + 密钥存哪里」的循环问题；`keyring` 不可用时直接报错而不是降级明文。
- **编排用 LangGraph 但不使用 LangChain 的模型 / 工具封装**（阶段三）：只引入 `StateGraph` 与 SQLite checkpointer，模型调用仍走 `app/orchestration/nodes.py` 的 `complete()` → 阶段二 `stream_chat`；凭据边界、错误码、超时语义保持单一来源，也避免 `langchain-openai` 等包带入额外的 Key 传递路径。`langgraph-checkpoint-sqlite` 需要 `aiosqlite`（阶段一已随 SQLAlchemy 锁定）。
- **任务运行器用进程内 `asyncio.Task` 而非独立队列 / Celery**（阶段三）：桌面本地单用户场景，进程内运行器可以即时暂停 / 取消、零额外依赖；代价是重启后不自动续跑（明确标 `failed`），并在文档与界面如实说明。
- **讨论室发言直接落 `messages` 表（`role=agent`、`content_type=agent.rN`）而非单独的表**（阶段三）：复用会话回放与导出链路，前端只需按 `role` 分支渲染；事件 `agent.spoke.message_id` 直接指向该消息，便于审计对账。

## 10. 阶段二工程记录：SQLite WAL 并发首开只读问题与修复

**现象**：全新数据目录启动后端后，模型中心偶尔在写入（保存模型服务、写 `last_test_status`）时返回 HTTP 500，后端日志为 `sqlite3.OperationalError: attempt to write a readonly database`；同一时刻读请求正常，重试时好时坏（连接池里部分连接失效、部分正常）。

**复现（独立最小实验，Python 3.13.14 + SQLite 3.53.1 + Windows）**：

1. 建一个 WAL 模式的数据库，**关闭最后一个连接**（SQLite 此时删除 `-wal` / `-shm` 文件）；
2. 两个线程同时连接该库，各自读一次，再各自 `INSERT` → 约一半概率出现 `attempt to write a readonly database`（扩展错误码就是 `SQLITE_READONLY = 8`）；
3. 若在并发连接之前保留一个「常驻连接」让数据库始终打开 → 0/40 失败；持写锁时新连接连接并写入 → 0/20 失败。

**根因**：我们的连接钩子对每个新连接执行 `PRAGMA journal_mode=WAL`，并且启动时 `GET /system/status` 的 `db_stats()`（独立同步连接）与前端并发的首次请求，会让「最后连接关闭 → WAL 文件被删 → 多个新连接并发首次打开」这一竞态恰好发生：竞争失败的一方把 WAL 句柄以只读方式打开并**永久保持只读**（`sqlite3WalBeginWriteTransaction` 对只读 WAL 返回 `SQLITE_READONLY`）。之后的写入是否失败，只取决于连接池恰好分配到哪条连接。

**修复**（`backend/app/storage/db.py`、`backend/app/main.py`）：

1. 连接级 hook 只保留 `PRAGMA foreign_keys=ON` 与 `PRAGMA busy_timeout=5000`，不再在每次连接时切换日志模式；
2. 启动时在 `migrate()` 之后调用 `await init_database()`：用一条连接执行一次 `PRAGMA journal_mode=WAL` 并真实读一次库（让 `-wal / -shm` 建立），然后**持有这条常驻连接**直到进程退出；`dispose_engine()` 先关闭常驻连接再释放连接池；
3. 回归测试 `tests/test_db.py::test_init_database_keeps_wal_and_avoids_readonly_under_concurrency`：初始化后断言 `-wal` 文件存在，并 12 个会话并发写入全部成功。

**结论**：在 Windows + WAL 的桌面场景里，「连接建立时切 WAL」不是安全的做法；应「启动时切一次 + 保持至少一条连接常开」。

## 8. 阶段五实现：任务执行中心（任务树 / 项目知识库 / 记忆 / 数据管理）

### 8.1 任务树

- `GET /api/v1/tasks/{id}/tree`：把 `task.plan.steps`（id / title / detail / risk / `depends_on` / `tools`）与 `task.result.execution.steps`（status / note）合并，附 `tool_calls` 表按 `step_id` 分组的调用审计；返回树节点 + 散落调用 + 进度计数。
- 前端 `HistoryView` 按 `depends_on` 构建父子关系后拓扑展开；步骤状态与工具调用只读展示，不提供编辑。

### 8.2 项目与知识库（`app/projects/service.py`）

- 导入：标题 + 纯文本（≤ 40 万字符），写 `documents`（sha256 / size）并切片写 `document_chunks`。
- 切片：段落聚合（`\n{2,}` 切段）+ 超长段定长切分（700 字 / 片、重叠 120 字），确定性、幂等。
- 检索：英文单词 + 中文 bigram 分词，TF 评分 + 标题命中加权，返回命中片段；不落向量（`embedding_ref` 留空，向量索引可插拔）。
- 信任边界：文档内容视为不可信数据，只用于检索展示与引用片段，不拼进系统提示词、不参与权限决策。

### 8.3 记忆（`app/memory/service.py`）

- 表 `memories(scope, scope_id, kind, content, source, pinned)`；scope ∈ conversation / task / project / user，kind ∈ fact / preference / decision / context。
- 写入守卫：`scope=user` 只接受 `source=user`（用户长期偏好不被任何自动路径写入）；`source=agent` 的提议须 `POST /memories/{id}/confirm` 由用户确认后才转正（source → user）。
- 会话上下文与任务状态仍分别由消息表与 LangGraph 检查点自动维护，不经本模块。

### 8.4 数据管理（`/api/v1/data`）

- `overview`：各业务表行数、库文件大小、备份列表、可清除域。
- `backup`：SQLite 主库复制到 `backups/`（时间戳命名），不动运行库。
- `export`：17 张业务表全量 JSON 落 `data_dir/exports/`（不含凭据库密钥）。
- `clear`：按域清除（messages / conversations / tasks / debates / documents / memories 等），**先 dry-run 计数，confirm=true 才执行**；删除顺序子表先于父表；供应商、模型目录、系统设置与凭据库不动。

## 9. 阶段六实现：打包与首次启动（sidecar / 环境检测 / 向导）

### 9.1 PyInstaller sidecar

- 入口 `backend/sidecar.py`：读 `AURA_HOST / AURA_PORT / AURA_AUTH_TOKEN / AURA_DATA_DIR` 环境变量（由 Tauri 壳注入，不落盘），起 uvicorn。
- 构建：`--onefile` + `--collect-all`（uvicorn / sqlalchemy / alembic / aiosqlite）+ `--add-data`（alembic.ini / migrations）；产物 `binaries/aura-backend-x86_64-pc-windows-msvc.exe`（Tauri `externalBin` 要求带目标三元组后缀）。
- 已真实验证：启动即 `alembic upgrade`，`GET /healthz`（免鉴权）→ `{"status":"ok"}`，其余 `/api/*` 走 Bearer 令牌。

### 9.2 环境检测（`app/core/environment.py`）

- `GET /api/v1/system/environment`：WebView2 Runtime（注册表 `EdgeUpdate\Clients\{F3017226-…}` 的 `pv` 值 → 安装目录 `msedgewebview2.exe` 兜底 → `unknown`，绝不假报 installed）、数据目录可写、回环监听、凭据库、数据库体检、`sys.frozen` 打包形态。
- 全部只读；探测失败统一 `unknown` 并给出提示。

### 9.3 首次启动向导（`FirstRunWizard.tsx`）

- 触发：`localStorage: aura.wizard.done !== '1'` 时 App 挂载弹窗；设置页可重开。
- 四步：欢迎（能力概览）→ 环境检查（渲染 `/environment` 体检清单）→ 配置模型（引导去模型中心）→ 完成。
- 向导不写任何系统配置，只写完成标记。

### 9.4 CI 与安装包编排

- `.github/workflows/ci.yml`：pytest / tsc+build / sidecar 冒烟 三作业；安装包编译留给 `scripts/build-installer.ps1`（工具链预检 → sidecar → 前端 → `tauri build` → NSIS/MSI 产物校验）。

## 11. 阶段七实现：内容导入、任务树编辑、数据恢复与工作流

### 11.1 文档提取（`app/projects/extract.py`）

- `extract_text(filename, data)`：按扩展名分派——`.pdf` → pypdf 抽取每页文本；`.docx` → python-docx 段落拼接；`.md` / `.txt` 等按 UTF-8（带回退解码）读文本；空白结果报 400。
- 统一返回 `{title, mime, content, chars, truncated}`；二进制导入上限 8MB（Base64 约 12MB 字段），正文截断 40 万字符。
- 输入区附件走 `POST /api/v1/extract`（不落库），项目管理导入走 `POST /projects/{id}/documents`（`filename + content_b64`）。

### 11.2 BM25 检索（`app/projects/service.py`）

- 分词：jieba `cut_for_search`（英文单词保留）；去停用与单字噪声。
- 评分：`score = Σ idf(t) · tf·(k1+1) / (tf + k1·(1-b+b·dl/avgdl))`，k1=1.5、b=0.75；标题命中额外 `_TITLE_BONUS`。
- 语料为当前检索范围内（项目 / 全局）切片；上限 400 片内存计算，返回 top-N 与命中片段。

### 11.3 任务树编辑（`routes/tasks.py`）

- 可编辑状态集合 `EDITABLE_STATUSES = {awaiting_approval, completed, failed, cancelled, rejected}`；运行类状态一律 409。
- 编辑写入 `task.plan["steps"]`（保留原有字段，新增 `manual_status`）；增 / 改时校验依赖存在且不指向自身；删除时级联移除其他步骤的依赖。
- 执行器在步骤循环前检查 `manual_status == "skipped"`（`executor.py`），命中则记 skipped 继续。

### 11.4 数据导入恢复（`routes/data.py`）

- `_plan_import`：逐个 `_EXPORT_TABLES` 校验行对象与 `id` 字段，按已有 id 集合分三类（insert / skip_existing / invalid），未知表名 400；单次 20 万行上限。
- `confirm=false` 只回统计；`confirm=true` 按父表在前顺序 `session.add` 写库（已存在 id 跳过）。
- 导出与导入使用同一 `_EXPORT_TABLES` 表清单（17 张业务表），不包含凭据与设置。

### 11.5 工作流（`app/workflows/`）

- 数据模型（迁移 `0003`）：`workflows(id, name, description, steps JSON, builtin)`、`workflow_runs(id, workflow_id, goal, status, error, result JSON)`、`workflow_run_steps(run_id, step_key, ordinal, status, output, error, prompt)`。
- 校验 `validate_steps`：1–12 步、key 唯一、依赖存在且非自依赖、Kahn 拓扑排序无环；失败抛中文 `ValueError` → 400。
- 执行 `_execute_run`（asyncio 后台任务）：`queued → running` 用条件 UPDATE 原子迁移；按拓扑序逐步渲染提示词（仅字符串占位符替换）、调 `complete()`（`resolve_target` 取默认服务商 / 模型）；每步写 output / token 统计；单步超时 150s、输出上限 2 万字符；取消在步骤边界检查 `cancelling`。
- 路由顺序：`/runs`、`/runs/{run_id}`、`/runs/{run_id}/cancel` 必须在 `/{workflow_id}` 之前注册（FastAPI 按注册顺序匹配），否则 `GET /workflows/runs` 被动态段吞掉。
- 安全边界：工作流步骤不触达 Tool Gateway，只与模型服务通信；提示词模板不做 eval / 拼接命令。

### 11.6 会话级工作区（反馈修复）

- 迁移 `0004`：`conversations.workspace_dir TEXT NULL`。
- `security/paths.py::validate_workspace_choice`：绝对路径、非盘符根、非系统目录前缀（Windows / Program Files / ProgramData 等，统一 `/` 归一比较）、存在且为目录、非 reparse point（符号链接 / junction）。
- `GET /workspace/browse?path=`：只读列目录（跳过符号链接，≤120 项）+ 常用位置 + 默认根目录。
- `orchestration/executor.py::_workspace_for(conversation_id)`：任务或会话绑定了工作区时，`ToolContext.workspace_root` 使用该目录；否则回退 `settings.workspace_root`。

# AURA AI 开发指南

## 1. 环境

- Windows 10/11（主目标平台）；macOS / Linux 可运行后端与前端开发模式。
- Python 3.13（3.12 亦可），Node.js ≥ 22（Vite 8 要求）。
- 构建 Tauri 壳额外需要：Rust（rustup，MSVC toolchain）、Visual Studio Build Tools（C++ 工作负载 + Windows SDK）、WebView2 Runtime（Win11 自带）。
- 系统凭据库：Windows 凭据管理器（`keyring` 的 `WinVaultKeyring`）；macOS Keychain；Linux 需要 Secret Service（gnome-keyring 等）。
- Windows x64 已验证的构建环境包括 Python 3.13.14、Node 22.23.4、Rust 1.100.1（MSVC）、MSVC 14.52 和 Windows SDK 10.0.26100.0。

## 2. 首次安装

```bash
cd backend
python -m venv .venv
.venv/Scripts/python.exe -m pip install -e ".[dev]"

cd ../apps/desktop
npm install
```

依赖已锁定在 `backend/pyproject.toml`（阶段二新增 `keyring==25.7.0`；阶段三新增 `langgraph==1.3.4`、`langgraph-checkpoint-sqlite==3.2.0`、`langchain-core==1.9.5`）与 `apps/desktop/package.json`。安装后可用下面的命令确认凭据库后端可用：

```bash
cd backend && ./.venv/Scripts/python.exe -c "import keyring; print(type(keyring.get_keyring()).__name__, keyring.get_keyring().priority)"
# 预期：WinVaultKeyring 5（Windows）

# 确认编排依赖可导入（阶段三）
./.venv/Scripts/python.exe -c "import langgraph, langchain_core, langgraph.checkpoint.sqlite; print('orchestration deps ok')"
```

## 3. 日常开发

```bash
# 项目根目录：后端 :8765 + 前端 :1420 同时启动，Ctrl+C 一起退出
node scripts/dev.mjs
```

分开启动：

```bash
cd backend && ./.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload
cd apps/desktop && npm run dev
```

- 数据目录默认 `%LOCALAPPDATA%\AURA-AI`，可用 `AURA_DATA_DIR` 覆盖。
- 首次启动后端生成令牌文件 `<数据目录>/runtime/auth_token`；Vite 代理每次转发 `/api` 时读取它并注入请求头，**前端代码与浏览器存储里都没有令牌**。
- 修改 `vite.config.ts` 或 `.env` 类环境变量后需重启 Vite。
- 启动时后端会执行 `migrate()` + `init_database()`（切 WAL 并保留一条常驻连接）+ `seed_builtin_agents()`（幂等写入六席预置）+ `recover_interrupted_tasks()`（把上次未结束的任务标 `failed`）；关闭时 `shutdown_runners()` 取消后台任务。**不要把 `PRAGMA journal_mode=WAL` 放回连接级事件钩子**，原因见下文「常见问题」。
- 任务检查点写入 `<数据目录>/checkpoints.sqlite`（LangGraph `AsyncSqliteSaver`）；自检使用隔离数据目录 `.selftest/data`，因此不会污染 `%LOCALAPPDATA%\AURA-AI` 的检查点。

### 环境变量（后端 `AURA_` 前缀）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `AURA_HOST` | `127.0.0.1` | 只允许回环地址；其他地址需同时设 `AURA_ALLOW_EXTERNAL_BIND=true` |
| `AURA_PORT` | `8765` | Tauri 壳会传入随机空闲端口 |
| `AURA_AUTH_TOKEN` | 空（自动生成） | 壳注入时优先于文件 |
| `AURA_DATA_DIR` | 平台默认 | 数据根目录 |
| `AURA_CORS_ORIGINS` | 4 个白名单来源 | JSON 数组；禁止包含 `*` |
| `AURA_ALLOW_EXTERNAL_BIND` | `false` | 仅用于明确的自定义部署 |
| `AURA_MAX_FILE_SIZE_MB` | `20` | 文件工具上限（阶段四使用） |
| `AURA_LOG_LEVEL` | `INFO` | 后端日志级别 |

自检脚本另外使用（只读）环境变量：`DEEPSEEK_API_KEY`（必需）、`LLM_BASE_URL`（默认 `https://api.deepseek.com/v1`）、`LLM_MODEL`（默认 `deepseek-flash`）、`LLM_ALT_MODEL`（默认 `deepseek-v4-pro`，用于切换模型断言）、`AURA_SELFTEST_URL`（默认 `http://127.0.0.1:1420`）、`CHROME_PATH`。

## 4. 测试

```bash
# 后端单元 / 接口 / 安全测试（临时数据目录 + 内存凭据库 + FakeLLM，不触网、不碰真实 Key）
cd backend && ./.venv/Scripts/python.exe -m pytest -q
# 最近一次：132 passed, 3 skipped（v0.4.0；跳过项为当前环境不允许创建符号链接 / junction 的用例）

# 只跑某一组
./.venv/Scripts/python.exe -m pytest tests/test_adapters.py -q
./.venv/Scripts/python.exe -m pytest tests/test_tasks.py -q     # 阶段三：23 个任务编排用例，约 17s
./.venv/Scripts/python.exe -m pytest tests/test_debate.py -q    # v0.4.0：16 个多模型讨论 / 供应商中心用例

# 前端类型检查 + 生产构建
cd apps/desktop && npm run build

# 桌面端真实浏览器端到端自检（真实模型 + 真实系统凭据库，不 mock）
# 前置：① Vite 运行在 1420；② 8765 端口空闲（脚本自行启停后端）；③ 环境变量 DEEPSEEK_API_KEY 可用
node scripts/selftest.mjs
# 最近一次：77 / 77 通过（v0.4.0 代码重跑，约 81 秒；日志 .selftest/selftest-040.log，截图 19 张）

# v0.4.0 多模型讨论真实冒烟（真实 DeepSeek 双模型，写到 .selftest/debate-smoke-result.json）
# 前置：后端 8765 运行中（新代码）且 .selftest 脚本从 %LOCALAPPDATA%/AURA-AI/runtime/auth_token 取令牌
node .selftest/smoke-debate.mjs
# v0.4.0 讨论室界面截图（Playwright + Vite 1420 代理，输出 docs/screenshots/upgrade/）
node .selftest/ui-debate.cjs && node .selftest/ui-debate-result.cjs
```

自检说明：

- 使用隔离数据目录 `.selftest/data`，不会改动 `%LOCALAPPDATA%\AURA-AI` 下的真实数据；每次运行前清空该目录（含 `checkpoints.sqlite`）。
- 后端以 `--log-level info` 启动，日志写到 `.selftest/backend.log`（出问题先看这里）。
- 真实凭据库：自检会创建真正的 `AURA-AI / provider:<随机id>` 条目；Key 只来自环境变量，不打印、不写入脚本产物；断言页面 HTML、接口响应、`aura.db*` 文件都不含明文 Key。
- 截图输出到 `.selftest/NN-*.png`（阶段三新增 `16-agents.png`、`17-task-discussing.png`、`18-task-plan.png`、`19-task-approved.png`）。
- 自检按「短回复做重生成断言、长文做停止生成断言」的顺序编排，避免模型长文生成速度波动造成假失败；`waitReplyDone()` 以「停止生成按钮消失 + 无 `.ai-bubble.streaming` + 重新生成按钮出现」为完成信号。
- 阶段三流程（第 58–77 项）：系统设置护栏 → 智能体团队六席 → 启动台「任务」模式发起真实复杂任务 → 讨论中截图并断言席位气泡与思考态 → 总指挥决策（3 席 × 2 轮）→ 6 条发言落库并渲染 → 方案卡片字段 → 未降级且用量在护栏内 → 审批单 pending → 「重新讨论」未填意见禁用 → 批准并落库 → 事件流 seq 1..N 连续 → 任务卡片出现在最近对话。真实讨论约 27–35 秒，整个自检约 100 秒；若上游模型恰逢裁决输出异常进入降级，第 73 项会明确失败（不会误报通过），重跑即可。
- `browser.close()` 用 `Promise.race([browser.close(), sleep(8000)])` 兜底，避免 headless Chrome 偶发挂起。

## 5. 凭据库、模型适配层与测试写法

### 凭据库（`app/security/credentials.py`）

- 接口只有 6 个：`make_provider_ref(id)`、`set_secret(ref, value)`、`get_secret(ref)`、`delete_secret(ref)`、`mask_secret(value)`、`keyring_backend_name()` / `keyring_available()`。
- 任何 `keyring` 异常 → `CredentialError`；路由层捕获后返回 503。**不要**在业务代码里捕获 `CredentialError` 后回退到明文文件或数据库。
- 写测试时用 `memory_keyring` fixture（进程内字典实现）或自建 `FailingKeyring`（`set_password` 直接抛异常）验证「失败不降级」：

```python
def test_xxx(client, auth_headers, memory_keyring):
    memory_keyring.store[("AURA-AI", "provider:p1")]  # 可见内存凭据库内容
```

> `memory_keyring` fixture 通过 `keyring.set_keyring(mem)` 替换，并在 `finally` 里恢复原后端；不要 monkeypatch `keyring.get_keyring`（keyring 内部会重置默认后端，行为不可靠）。

### 模型适配层（`app/models/`）

- 业务代码只调用 `registry.resolve_target(session, provider_id?, model?)` 得到 `ChatTarget`，再 `async for chunk in adapters.stream_chat(target, turns)`；不要在路由里直接拼 HTTP 或读凭据库。
- 新增一种服务类型：在 `base.SUPPORTED_KINDS` / `KIND_LABELS` / `DEFAULT_BASE_URLS` 增加条目 → 在 `adapters.create_adapter` 返回新适配器（实现 `stream(turns, *, model, temperature, max_tokens, client)` 产出 `StreamChunk`）→ 同步更新前端 `lib/types.ts` 的 `KIND_LABELS / KIND_DEFAULT_URL / KIND_NEEDS_KEY` 与模型中心预设 → 在 `tests/fake_llm.py` 增加该协议的编码分支与测试。
- 写适配层测试用 `fake_llm` fixture（`tests/fake_llm.py`）：`fake_llm.push(texts=[...], usage=(9, 3), status=..., error_body=..., error_at=...)`，它会替换 `adapters.build_http_client` 返回 `httpx.MockTransport` 客户端；断言请求地址 / 头 / 请求体用 `fake_llm.requests`。
- 错误码统一在 `base.ModelError(code, message, status)`：前端只依赖 `code`（`no_provider / missing_api_key / provider_disabled / credential_unavailable` 会展示「前往模型中心」按钮）。

### SSE 与流式对话（`api/routes/conversations.py`、`api/sse.py`）

- 每个事件 `sse_event(payload, event_id)` 生成 `id: N\ndata: <紧凑JSON>\n\n`；事件类型 `start / delta / usage / done / error`。
- 生成器内如果发生异常或被取消（停止生成），必须先 `await asyncio.shield(_persist_assistant(...))` 保存已生成文本，再发 `error` 事件或重新抛出。
- 前端 `streamChat()` 负责解析；新增事件类型时同步 `lib/types.ts` 的 `ChatEvent` 联合类型与 `ChatView.runStream()` 的 `if/else if` 分支。
- 测试里用 `parse_sse(res.text)` 解析响应文本逐事件断言；`FakeLLM` 可模拟中途错误（`error_at`）与部分输出。

### 任务编排、讨论室与测试写法（阶段三）

- **代码入口**：路由 `app/api/routes/tasks.py` → `orchestration.runner.start_task()` → `nodes.build_graph()`（LangGraph `StateGraph`）→ 节点内部调用 `complete()` → `app.models.adapters.stream_chat`；不要绕过 runner 直接 `ainvoke`，否则没有 `TaskControl`、事件与状态收尾。
- **新增 / 调整席位**：改 `app/agents/presets.py` 的 `BUILTIN_AGENTS`（key / name / role / description / system_prompt / tool_allowlist），重启后端时 `seed_builtin_agents` 会同步到已存在的预置记录；参与讨论的候选席位还要在 `DISCUSSION_CANDIDATES` 里（前端 `AgentsView.tsx` 的 `SEAT_KEYS` 也要同步，用于「讨论室候选席位」徽标）。
- **调整讨论轮次结构**：`nodes.py` 里 `build_graph()` 固定建了 `round_1 / round_2 / round_3` 三个节点（`_make_round_node(n)`），`_after_round(next)` 按 `state["max_rounds"]` 路由；`ROUND_LABELS` 在 `presets.py`。若要加第 4 轮，需要同时改配置上限（`discussion_max_rounds`）、节点、`ROUND_LABELS` 与测试。
- **护栏**：`Settings` 的 `discussion_*` 字段 → `runner.default_options()` / `normalize_options()` → 写入 `TaskState`（`max_rounds / token_budget / timeout_seconds / deadline_ms`）。所有模型调用必须走 `_guarded_complete(...)`（内含暂停 / 取消 `checkpoint`、预算与剩余时间检查、超时换算），不要直接 `complete()`。`TaskStopped(reason, message)` 是唯一合法的「护栏中止」信号，路由层不用捕获。
- **方案与注入防护**：`plan.py` 的 `RawPlan` 只做宽松接收，任何新字段都必须在 `normalize_plan` 里显式重建并限制长度 / 枚举；**不要**把模型 JSON 直接 `plan = raw_plan`，也不要往 plan 里放 `status / approved / decided_by`。`extract_json_object` 只负责提取，不负责合法化。
- **事件**：统一用 `emit_event(task_id, type, payload)`（自动生成递增 `seq`）；前端日志依赖 `lib/task.ts::describeTaskEvent`，新增事件类型时同步 `types.ts`（`TaskEvent` 联合）、`ChatView` 的 `onEvent` 分支与 `describeTaskEvent`，并更新 `docs/ARCHITECTURE.md §5.5` 的事件表。
- **写任务测试（`tests/test_tasks.py`）**：
  - `FakeLLM` 是脚本式队列：`fake_llm.push([text], usage=(12, 8))`；每个元素是一次模型调用，**顺序必须与编排一致**：`analyze → 各席 R1 → 各席 R2 → [R3] → verdict`；`push([...], delay=0.2)` 给该次调用加延迟（用于暂停 / 取消 / 超时用例）。
  - 常用辅助：`make_plan(...)`（合法方案 JSON，可 `**extra` 注入恶意字段）、`push_complex_run(fake)`（默认 2 轮 × 3 席 + 裁决共 8 次调用）、`create_task(client, headers, goal, **opts)`、`wait_task(client, headers, id, {"awaiting_approval"})`（轮询 10s）、`task_events(client, headers, id, after=0)`（解析 SSE 为事件列表）。
  - 任务在后端事件循环中异步执行，测试用 `TestClient` 时 `wait_task` 轮询即可；断言调用次数用 `len(fake_llm.requests)` 或 `plan["cost"]["model_calls"]`。
  - 预算 / 超时 / 取消用例通过小 `token_budget`（≥200）或 `delay` 构造，不要 sleep 真实秒数；`test_timeout_guard_synthesizes_degraded_plan` 同时 monkeypatch `app.api.routes.tasks.normalize_options` 与 `app.orchestration.runner.normalize_options` 返回 `timeout_seconds=2.0`，并给席位调用 `delay=5.0` 触发超时（接口层下限仍是 5 秒，所以走 monkeypatch 而不是直接传小值）。
  - 断言「降级」：`plan["degraded"] is True`、`plan["stop_reason"] in {"token_budget", "timeout", "invalid_plan"}`、`len(plan["steps"]) == 1`；断言「未降级」：`degraded is False and stop_reason == ""`。

## 5A. 多模型讨论引擎、供应商中心与测试写法（v0.4.0）

- **代码入口**：路由 `app/api/routes/debates.py` → `debate.engine.run_debate(session_id)`（`DebateRun`）；协作模式的 `orchestration/` 与讨论模式的 `debate/` 互不调用，只共用 `models/registry.resolve_target`、`storage`、SSE 约定与凭据库。不要把讨论逻辑塞进 LangGraph 节点，也不要在路由里直接调模型。
- **改阶段 / 提示词**：阶段顺序与调用在 `engine.py::_stage / _review`；提示词与解析在 `prompts.py`、`normalize.py`。新增结构化字段时必须同时在 `normalize.py` 里显式重建 + 限长 + 枚举白名单，并在前端 `lib/types.ts` 与 `DebateView.tsx` 的 `MessageCard` / `ConclusionCard` 补渲染分支；**不要**把模型 JSON 原样落库或直接渲染成控制字段。
- **输出上限 `MAX_STAGE_TOKENS`**：`{independent: 3500, cross_review: 5200, revise: 4500, review: 6000}`。推理型模型（如 `deepseek-reasoner`）的思考 token 计入 completion，上限过低会把结构化 JSON 截断，表现为交叉评审 `parsed=false`、最终评审 `review_invalid` 降级或 `empty_response`。调低前先用真实推理模型跑一遍 `.selftest/smoke-debate.mjs`。
- **事件**：`events.py::emit_event(session_id, type, payload)` 在每事件循环 `asyncio.Lock` 下分配 `seq`（`exclusive()`）；新增事件类型时同步 `lib/types.ts` 的 `DebateEvent`、`lib/debate.ts::describeDebateEvent`、`DebateView.tsx::applyEvent` 与 `docs/ARCHITECTURE.md §7A.3`。
- **用量与费用**：每次调用后 `_record_usage(participant, usage, pricing)`；单价来自 Provider 的 `pricing{input_per_mtok, output_per_mtok, currency}`（未配置则 `pricing_configured=false`、费用按 0 计），多币种混用标 `MIXED`；前端 `fmtCost` 渲染 ¥ / $ / ` (多币种)`。
- **供应商与模型目录**：厂商预置在 `models/base.py::VENDOR_PRESETS`（key 与前端 `vendorLabel` 对应）；能力在 `ADAPTER_CAPABILITIES`（不支持显式 `False`）。新增厂商：先加 `SUPPORTED_KINDS` / `KIND_LABELS` / `DEFAULT_BASE_URLS`（如需新协议再加适配器），再加 `VENDOR_PRESETS` 条目与前端 `KIND_*`，并在 `tests/fake_llm.py` 增加协议编码分支。
- **写讨论测试（`tests/test_debate.py`）**：
  - 复用 `FakeLLM` 脚本式队列，但讨论按模型匹配：`fake_llm.push([text], match_model="model-a", usage=(100, 200))`；调用顺序为 `independent(A,B) → cross_review(A,B) → revise(A,B) → review(P1)`（单模型跳过 cross_review / revise；`match_model` 按参与者模型名分派，并行调用互不抢队列）。
  - 辅助：`make_provider(...)`、`create_debate(client, headers, goal, participants)`、`wait_status(client, headers, sid, {"completed","failed","cancelled"})`（轮询）、`participants_of(*providers)`、`plan_a()/plan_b()/conclusions...`（合法结构化 JSON，可注入恶意字段）。
  - 确定性护栏用例：小 `token_budget`（≥200）/ `cost_budget` / `delay` 构造预算、超时、暂停、取消；断言降级用 `conclusion["degraded"] is True and conclusion["stop_reason"] in {"token_budget","cost_budget","timeout","user_finished","review_invalid","review_failed"}`；断言隔离用 `participant["status"] == "failed"` 且其余 `completed`。
  - 注入字段断言：结论里 `approved / status / permission / tool_calls` 都不能出现，且 `approvals / tasks / tool_calls` 表行数为 0；Key 不出现在详情 / 导出 JSON 中。
  - 真实冒烟 `.selftest/smoke-debate.mjs` 需后端 8765 运行新代码（带 `debate_*` 配置），会用真实 DeepSeek 双模型跑完整一轮并把结果写到 `.selftest/debate-smoke-result.json`；不要把它当 pytest 替代品（真实模型输出长度会波动）。

## 6. 代码生成器

| 脚本 | 作用 |
| --- | --- |
| `node scripts/gen-icons.mjs` | 生成 `assets/logo.svg`、`assets/icon-512.png`、`apps/desktop/src-tauri/icons/*`（14 PNG + ICO） |
| `alembic -c alembic.ini revision --autogenerate --rev-id 000N -m "..."` | 新增迁移（在 `backend/` 下执行） |
| `pwsh scripts/build-sidecar.ps1` | 用 PyInstaller 单独构建桌面后端 |
| `pwsh scripts/build-installer.ps1` | 预检工具链，打包后端，由 Tauri 构建前端并生成 NSIS 和 MSI，最后检查产物 |

> ⚠️ `backend/alembic.ini` 中的注释必须保持英文：Windows 中文区域下 Alembic 用 GBK 读取配置文件，中文注释会导致 `UnicodeDecodeError`。

## 7. 构建 Tauri 桌面应用（需 Rust 环境）

```powershell
pwsh scripts/build-installer.ps1        # 一键构建，已包括 sidecar
```

需要单独调试桌面端时，可从项目根目录运行以下命令。

```powershell
pwsh scripts/build-sidecar.ps1          # 更新后端代码后重新生成 sidecar
cd apps/desktop
npm run tauri dev                       # 开发壳（会执行 npm run dev）
```

要点：

- `tauri.conf.json` 的 `bundle.externalBin` 为 `["binaries/aura-backend"]`，Tauri 要求二进制文件名带目标三元组后缀。
- 在 `apps/desktop/src-tauri/target/release/bundle/` 下检查 `nsis/*-setup.exe`、`msi/*_zh-CN.msi` 和 `msi/*_en-US.msi`。运行桌面程序时要让 `aura-desktop.exe` 和 `aura-backend.exe` 保持同目录。
- 桌面壳通过专用的标准输入管道通知后端退出。正常关窗后，Uvicorn 会关闭服务，PyInstaller 会清理临时目录。若 5 秒后仍未退出，壳会结束本次启动的整个进程组。
- 发布 CSP 禁止内联脚本、禁止外部连接，只允许 `http://127.0.0.1:*` 与 Tauri IPC。
- CI 定义在 `.github/workflows/ci.yml`（pytest + tsc + vite build + sidecar `/healthz` 冒烟）；NSIS/MSI 编译不进默认 CI，由 `build-installer.ps1` 在自备 Rust/MSVC 的机器执行。
- 首次启动向导：前端检测 `localStorage: aura.wizard.done`，未完成则弹出（欢迎 → 环境检查 → 配置模型 → 完成）；环境检查调 `GET /api/v1/system/environment`（WebView2 注册表检测、数据目录、回环监听、凭据库）。
- `capabilities/default.json` 只授予 `core:default`；如需新增插件权限，必须逐个显式声明并更新 `docs/SECURITY.md`。

## 8. 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 页面显示「无法连接本地服务」 | 后端未启动或端口不是 8765；`node scripts/dev.mjs` 或单独启动后端。页面会在后端恢复后 2.5s 内自动重连 |
| 接口 401 | 令牌不一致：删除 `<数据目录>/runtime/auth_token` 并重启后端（若 Vite 也在运行需重启 Vite 以重新读取），或确认 `AURA_AUTH_TOKEN` 未被壳覆盖 |
| 写请求 415 | 仅接受 `Content-Type: application/json` |
| `ModuleNotFoundError: greenlet` | 安装 `sqlalchemy[asyncio]`（已在 pyproject 锁定） |
| `ModuleNotFoundError: keyring` | 重新执行 `pip install -e ".[dev]"`（阶段二新增依赖） |
| 模型中心保存 / 测试返回 503「不会以明文保存」 | 系统凭据库不可用（Linux 无 Secret Service、或当前会话无法访问凭据管理器）。这是预期的安全行为，不会降级明文 |
| 模型中心测试失败 `invalid_api_key` | Key 错误或被上游拒绝；`rate_limited` 为上游限流，稍后重试；`unreachable` / `timeout` 检查 Base URL 与网络；`unexpected_redirect` 表示 Base URL 配成了会 3xx 跳转的地址（例如 http→https），请直接填写最终地址 |
| 写入数据库报 `attempt to write a readonly database` | 不要在每个新连接上执行 `PRAGMA journal_mode=WAL`：最后一条连接关闭会删除 `-wal/-shm`，并发首开会留下只读 WAL 句柄。当前实现是 `init_database()` 启动时切一次 WAL 并保持常驻连接（见 ARCHITECTURE §10） |
| `Alembic UnicodeDecodeError: 'gbk'` | `alembic.ini` 出现中文注释，改回英文 |
| 端口 8765 被占用 | 关闭旧后端；自检脚本会直接报错提示 `端口 8765 已被占用` |
| 自检报「缺少环境变量 DEEPSEEK_API_KEY」 | 设置该环境变量后重跑（自检固定读取 `DEEPSEEK_API_KEY`；`LLM_BASE_URL` / `LLM_MODEL` 仅用于覆盖地址与模型名） |
| 自检找不到 Chrome | 设置环境变量 `CHROME_PATH` 指向 `chrome.exe` / `msedge.exe` |
| 自检某步超时 | 先看 `.selftest/backend.log` 与 `.selftest/probe-card-failed.png`；模型上游偶发慢（首个 token 排队）时重试即可 |
| 讨论室开始后页面卡死 / 无响应 | 历史缺陷（已修）：`Markdown.tsx` 的模块级 `/g` 正则递归解析 `**粗体**` 时 `lastIndex` 被重置导致死循环。排查同类问题时先确认「渲染函数内是否复用了模块级 `/g` 正则」，递归调用必须每次 `new RegExp(src, 'g')` |
| 方案卡片显示「降级方案」/ 只有 1 步 | 查看事件日志与 `GET /tasks/{id}` 的 `plan.stop_reason`：`token_budget`（预算触顶）、`timeout`（超时）、`invalid_plan`（总指挥两次都没返回合法 JSON）。`invalid_plan` 多为输出被截断：已把裁决上限提到 3072 / 重试 2400 并收紧提示词；若仍出现，直接点「重新讨论」或检查上游模型是否异常 |
| 审批后界面一直停在「已批准 · 等待阶段四工具执行」 | 正常行为：阶段三只到审批门，工具执行在阶段四接入，任务不会自动调用任何工具 |
| 点「重新讨论」后界面没有新事件 | 事件流在 `awaiting_approval` 时已自然结束（`SSE_END_STATUSES`），前端在 rework 后会重新订阅并从上次 `seq` 续传；若自行调用接口测试，需要重新请求 `GET /tasks/{id}/events?after=<last_seq>` |
| 后端重启后任务变成 `failed` | 预期行为：运行器状态在进程内，启动时 `recover_interrupted_tasks()` 会把未完成任务标为 `failed(code=interrupted)`，不会自动续跑；重新发起任务即可 |
| 自检报「端口 8765 已被占用」/ 自检无法启动后端 | 先停掉正在运行的开发后端（自检会自己用隔离数据目录拉起后端）；检查 `.selftest/backend.log` 是否有导入错误（如缺 `langgraph` 依赖） |
| `ModuleNotFoundError: langgraph` | 阶段三新增依赖未安装：`cd backend && ./.venv/Scripts/python.exe -m pip install -e ".[dev]"` |
| `npm run tauri build` 报找不到 `cargo` | 当前机器未安装 Rust；先安装 rustup 与 MSVC Build Tools |
| 讨论最终结论是「降级结论」 | 看 `conclusion.degraded` 与 `stop_reason`：`token_budget` / `cost_budget`（预算触顶，面板 Token 进度条可见）、`timeout`（超时上限）、`user_finished`（用户点了提前结束）、`review_invalid`（评审模型输出无法解析为结构化结论，多为输出被截断或上游异常）、`review_failed`（评审调用失败）；预算 / 超时类与 `MAX_STAGE_TOKENS` 或预算设置有关，可适当提高后重试 |
| 讨论中某个模型 401 / 失败但其他模型继续 | 预期行为：失败参与者标 `failed` 并隔离，其余继续；在该模型卡片点「重试」（同阶段最多 3 轮）或移除后重开，也可先到模型中心检查 Key 与「测试响应」 |
| 讨论室状态不动 / 事件不更新 | 先看 `GET /api/v1/debates/{id}` 的 `status`；若终态但页面仍显示进行中，刷新会重新拉详情。后端重启会把进行中的讨论标 `failed`（不自动续跑） |
| 讨论室「重试」「移出」点了没反应 | 重试只对 `failed` 且在活动状态的参与者开放；移出在讨论终态后不再可用；按钮为 `disabled` 时先看卡片状态徽标 |
| 供应商页「模型目录」获取失败 | 返回 `ok=false` 时看 `code`：`invalid_api_key`（Key 错误，401）、`unreachable` / `timeout`（Base URL 或网络）、`unsupported_kind`（该适配器无模型列表接口，可手动添加）；手动添加的模型来源标 `manual` |
| 讨论/对话下拉里看不到某个模型 | 模型必须在供应商的默认 / 备用模型或「模型目录」中且未删除；目录里非默认模型可 X 删除，默认模型不可删除（400） |

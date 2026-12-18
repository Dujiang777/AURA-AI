# AURA AI

本地优先的通用 AI 智能体协作与自主执行平台（Windows 桌面应用）。

用户提出目标后，AURA 判断复杂度：简单问题直接回答；复杂任务由总指挥（Supervisor）分析并组队，多个预置智能体在「AI 讨论室」中结构化讨论、互相质询、融合共识，产出带步骤、成本预估、风险与权限边界的方案，经人工审批后通过统一工具网关在本机执行，实时汇报进度并验收交付。所有数据保存在本机；模型 API Key 存入系统凭据库。

> **当前进度：阶段三「多智能体」已完成（v0.3.0）**。在阶段一（桌面壳层 / 本地后端 / 安全基线）与阶段二（模型中心、系统凭据库、真实模型流式对话）之上，新增了 LangGraph 编排、六席预置智能体、AI 讨论室（多轮发言 + 交叉质询）、结构化方案、人工审批门（批准 / 重新讨论 / 拒绝）、暂停 / 继续 / 取消、任务事件流（SSE 可续传）与「智能体团队」页面。工具执行（阶段四）、任务执行中心（阶段五）尚未实现，界面中如实标注「规划中」，不展示任何伪造数据或按钮。详见 [docs/ROADMAP.md](docs/ROADMAP.md)。

## 已经能跑什么（阶段一 ～ 阶段三）

**阶段三 · 多智能体（v0.3.0 新增）**

- **复杂任务编排（`backend/app/orchestration/`）**：LangGraph 状态图 `analyze → (simple) verdict` / `(complex) round_1 → round_2 [→ round_3] → verdict`；`AsyncSqliteSaver` 检查点持久化到 `<数据目录>/checkpoints.sqlite`（`thread_id = <task_id>:r<revision>`）；runner 在后台 asyncio 任务中执行，支持暂停 / 继续 / 取消与进程重启后把中断任务标记为 `failed`。
- **六席预置智能体（`backend/app/agents/`）**：`supervisor`（总指挥，不参与讨论）/ `researcher` / `planner` / `analyst` / `executor`（阶段四执行席位）/ `reviewer`；首次启动幂等写入 `agents` 表（`builtin=true`），含职责、系统提示词、工具白名单（`read_files` / `write_files` / `run_terminal` / `network`）。总指挥在讨论室候选席位（研究员 / 策划师 / 分析师 / 审核员）中挑选最多 3 席参与。
- **AI 讨论室**：默认 3 席 × 2 轮（候选 4 席），每轮依次发言：`R1 独立分析 → R2 交叉质询（引用并批评其他席位观点）→ [R3 收敛表态]`；每条发言以 `role=agent`、`agent_id`、`content_type=round_label` 落库到任务会话 `messages` 表，界面按席位气泡回放。总指挥 `verdict` 综合全部发言与未决分歧产出结构化方案。
- **护栏（后端强制）**：`token_budget`（默认 24000，可在 `POST /tasks` 覆盖，范围 200–200000）、`timeout_seconds`（默认 240s）、`max_rounds`（默认 2，硬上限 3）、`max_seats=3`；预算 / 超时 / 轮次触顶时停止继续调用模型，并**确定性降级**（`synthesize_plan` 由讨论内容拼出方案，标记 `degraded=true` 与 `stop_reason`，不伪造模型结论）。
- **结构化方案（`tasks.plan_json`）**：目标、摘要、有序步骤（`id / title / detail / owner / depends_on / tools / estimated_tokens / risk`，最多 10 步）、交付物、风险、所需权限（`read_files / write_files / run_terminal / network / delete / install / network_publish / system_config` 枚举过滤）、未决分歧、`revision / degraded / stop_reason / cost`。模型输出只是提案：`RawPlan` 全字段宽松接收 + `extra="ignore"`，`normalize_plan` 逐字段收紧长度 / 枚举；伪造的 `approved: true` 或 `status` 一律丢弃（单测 `test_agent_output_cannot_self_approve` 固定）。
- **人工审批门**：方案就绪后任务停在 `awaiting_approval`，创建 `approvals(status=pending, action=plan.approve, risk_level=方案最高步骤风险, requested_by=supervisor)`；`POST /api/v1/tasks/{id}/approve` 只接受 `approve / reject / rework`，且要求任务处于待审批、审批单 `pending`（否则 409）。`approve` → 任务与审批单均 `approved`（`decided_by=user`）；`reject` → `rejected`；`rework` 必须填写修改意见 → 旧审批单 `expired`，`revision+1`，以新 `thread_id` 重新进入队列，把用户意见注入总指挥分析。**批准后停在 `approved`，不会自动执行工具（阶段四）**。
- **任务事件流**：`task_events` 表记录 `seq / type / payload`；`GET /api/v1/tasks/{id}/events` SSE（`after` 查询参数或 `Last-Event-ID` 续传，`seq` 任务内从 1 严格递增）；事件流在 `awaiting_approval / approved / rejected / cancelled / failed` 后自然结束，`rework` 后前端自动重新订阅续传。事件类型覆盖 `task.created / analysis.started / supervisor.decision / usage.updated / round.started / agent.thinking / agent.spoke / round.completed / budget.exceeded / timeout.reached / verdict.started / plan.ready / task.paused / task.resumed / task.cancelled / task.failed / task.approved / task.rejected / task.rework`。
- **前端讨论室与审批**：对话视图支持「对话 / 任务」模式切换（启动台快速提问框与空对话输入区都可切到「任务 · 多智能体」）；任务会话下右侧面板变为讨论室（`TaskPanel`）：总指挥决策、席位状态（思考中 / 已发言 R{n} / 等待发言 / 已暂停）、护栏用量条、事件日志、方案卡片、审批门（批准方案 / 重新讨论 / 拒绝方案）；对话区以席位气泡渲染发言并显示「正在思考的席位」；任务会话输入区显示任务状态条（状态徽标、「返回启动台」）。**智能体团队**页面（`AgentsView`）展示六席职责、工具白名单与系统提示词。系统设置新增 `DISCUSSION GUARDRAILS` 只读区块。

**阶段一 + 阶段二（已稳定，全部回归通过）**

- **模型中心**：四种服务类型（OpenAI、Anthropic、OpenAI 兼容如 DeepSeek、本地 Ollama）；快速模板；增删改查、启用 / 停用、设为默认、备用模型；**连接测试**（未保存配置可先测；已保存服务可测；结果写入 `last_test_status`，不落库任何 Key）。SSRF 基线：Base URL 仅允许 `http(s)`、拒绝内嵌凭据、拒绝 3xx 重定向。
- **系统凭据库**：API Key 经 `keyring` 存入 Windows Credential Manager（macOS Keychain / Linux Secret Service 同理），条目名 `AURA-AI` / `provider:<id>`；数据库只存引用名 `api_key_ref`；接口只返回掩码（如 `sk-…1234`）；凭据库不可用时直接报错（HTTP 503），**绝不降级为明文**；页面、响应、SQLite（含 WAL）与日志中均不出现明文 Key（自检逐项断言）。
- **统一模型适配层**（`backend/app/models/`）：`stream_chat(target, turns)` 同一套 `StreamChunk(delta | usage | done)` 事件；OpenAI 兼容 SSE（`stream_options.include_usage`）、Anthropic Messages SSE、Ollama `/api/chat` NDJSON 三种协议；超时、取消、HTTP 状态与网络错误统一映射为中文 `ModelError`（不泄漏密钥与响应体）。讨论室与方案生成阶段同样走这一适配层。
- **流式对话**：SSE 协议（`id` + 紧凑 JSON 事件 `start / delta / usage / done / error`）；`fetch` + `ReadableStream` 逐块解析；**停止生成**（中止请求，服务端用 `asyncio.shield` 保存已生成的部分回复）；**重新生成**（删除旧回复并只带历史消息重试）；服务端异常或鉴权失败时保留用户消息，可直接重试。
- **对话界面**：自写零依赖 Markdown 渲染器（标题、列表、引用、表格、分隔线、行内代码、粗体、http(s) 链接、代码块带语言标签与**一键复制**），流式输出时未闭合代码围栏也能正常渲染；Token 用量与操作行；会话内搜索（高亮计数并过滤消息）；重命名；删除（含级联确认）；模型切换下拉（默认 + 备用模型）。
- **最近对话 / 启动台**：顶部「快速提问」直接开启新对话或发起多智能体任务（Enter 发送）；未配置模型时引导去模型中心；会话列表支持搜索、置顶、删除，多智能体任务会话带「多智能体任务」徽标；列表预览会抹掉讨论发言里的 Markdown 记号（`_preview_text`）；空态展示六阶段路线图（阶段三已完成）与本机运行信息（含凭据库后端、讨论室默认护栏）。
- **桌面端壳层**：React 19 + TypeScript + Vite 8 + Tailwind CSS 4，深色 / 浅色双主题；可折叠左侧导航（11 个模块 + 新建对话）、中央工作区、右侧任务面板；后端离线时显示横幅并在恢复后自动重连（2.5s 轮询 → 在线后 15s 心跳）。版本号由后端 `/system/status` 下发，侧栏与实际版本一致（`v0.3.0`）。
- **本地后端**：Python 3.13 + FastAPI，所有 `/api/*` 强制 Bearer 令牌；CORS 白名单；写请求仅接受 `application/json`；SQLite（WAL）+ SQLAlchemy 2 + Alembic（13 张表，迁移与模型零漂移）；**启动时切换 WAL 并持有常驻连接**，避免 SQLite「最后连接关闭删除 WAL 文件」后的并发首开竞态导致连接只读。
- **Tauri 2 桌面壳**：`apps/desktop/src-tauri/` 已写好完整工程（令牌生成、随机端口、sidecar 拉起、IPC 交付运行时信息、退出时终止后端、最小 capability、CSP）。**本机没有 Rust 工具链，尚未在本机编译 `.exe/.msi`**，需要在具备 Rust + VS Build Tools 的环境构建（见下文）。

## 目录结构

```
AURA-AI/
├── apps/desktop/                 # 桌面前端（React 19 + Vite 8 + Tailwind 4）
│   ├── src/
│   │   ├── components/           # Logo / Sidebar / TopBar / AgentPanel（讨论室容器）/ TaskPanel（任务面板）/ Markdown（自写渲染器）
│   │   ├── views/                # RecentView 启动台+最近对话 / ChatView 对话+任务会话 / ModelCenterView / AgentsView 智能体团队 / PlannedView / SettingsView
│   │   ├── lib/                  # api.ts（请求 + SSE 解析 + streamTaskEvents）/ types.ts / nav.ts / task.ts（任务事件→中文日志行）
│   │   ├── App.tsx / main.tsx / styles.css
│   ├── src-tauri/                # Tauri 2 桌面壳（Rust）
│   │   ├── src/main.rs           # 生成令牌与端口、拉起 sidecar、get_runtime_info、退出清理
│   │   ├── tauri.conf.json       # 窗口 / CSP / 打包配置（NSIS + MSI，externalBin）
│   │   ├── capabilities/default.json  # 仅 core:default，前端无 shell / fs 权限
│   │   ├── icons/                # 14 个 PNG + icon.ico（脚本生成）
│   │   └── Cargo.toml / build.rs
│   └── public/favicon.svg
├── backend/                      # 本地后端（Python 3.13 + FastAPI）
│   ├── app/
│   │   ├── api/                  # router.py、sse.py、routes/{system,providers,conversations,agents,tasks}.py
│   │   ├── core/                 # config.py（回环与 CORS 校验、讨论室护栏配置）、security.py（令牌）
│   │   ├── models/               # 统一模型适配层：base.py / adapters.py / registry.py
│   │   ├── agents/               # presets.py（六席预置）、seed.py（幂等写入 agents 表）
│   │   ├── orchestration/        # nodes.py（LangGraph 状态图与节点）、plan.py（方案 schema / 归一化 / 降级）、
│   │   │                         # runner.py（后台执行 / 暂停 / 继续 / 取消 / 重启恢复）、control.py（TaskControl / TaskStopped）、
│   │   │                         # events.py（task_events 写入与 SSE_END_STATUSES）、serialize.py（序列化）
│   │   ├── security/             # risk.py（风险分级）、paths.py（路径沙箱）、credentials.py（keyring 封装）
│   │   ├── storage/              # models.py（13 表）、db.py（引擎 / WAL 常驻连接 / 迁移 / 体检）
│   │   └── tools/ approvals/ memory/ projects/  # 阶段四、五起填充
│   ├── migrations/               # Alembic（0001 初始 13 表）
│   ├── tests/                    # pytest：114 通过 / 3 跳过（21 个任务编排用例）
│   ├── sidecar.py                # PyInstaller 入口 / Tauri sidecar 入口
│   └── pyproject.toml            # 依赖锁定（keyring 25.7.0、langgraph 1.3.4、langgraph-checkpoint-sqlite 3.2.0、langchain-core 1.9.5）
├── docs/                         # ARCHITECTURE / SECURITY / ROADMAP / DEVELOPMENT / TEST_REPORT / user-guide
├── scripts/                      # dev.mjs / gen-icons.mjs / selftest.mjs（阶段一+二+三端到端）/ build-sidecar.ps1
├── assets/                       # logo.svg、icon-512.png
├── .selftest/                    # 自检截图与日志（运行时生成，不入库）
└── README.md
```

## 环境要求

| 组件 | 版本（已验证） | 说明 |
| --- | --- | --- |
| Python | 3.13.14 | 后端与测试 |
| Node.js | 22.x（22.23.4） | 前端与脚本 |
| Rust | 1.77.2+ | 仅构建 Tauri 壳需要；本机未安装 |
| VS Build Tools | 2019/2022（含 MSVC、Windows SDK） | 仅构建 Tauri 壳 / 安装包需要 |
| WebView2 Runtime | Windows 10/11 通常自带的常青版 | Tauri 运行时依赖 |
| 系统凭据库 | Windows Credential Manager（其他平台为 Keychain / Secret Service） | 保存模型 API Key；后端通过 `keyring` 访问 |

## 快速开始（开发模式）

```bash
# 1) 后端依赖
cd backend
python -m venv .venv
.venv/Scripts/python.exe -m pip install -e ".[dev]"     # macOS/Linux: .venv/bin/pip

# 2) 前端依赖
cd ../apps/desktop
npm install

# 3) 回到项目根目录，一键同时启动后端(:8765) + 前端(:1420)
cd ../..
node scripts/dev.mjs
```

打开 <http://127.0.0.1:1420>。也可以分开启动：

```bash
# 终端 A —— 后端
cd backend && ./.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765
# 终端 B —— 前端
cd apps/desktop && npm run dev
```

首次对话或发起任务前先到「模型中心」添加一个模型服务并填入 API Key（可先点「测试连接」验证再保存）。

**开发期令牌机制**：后端首次启动会生成 32 字节随机令牌写入 `<数据目录>/runtime/auth_token`（Windows 数据目录：`%LOCALAPPDATA%\AURA-AI`）；Vite 代理在转发 `/api` 时读取该文件并注入 `Authorization: Bearer …`，页面 JS 永远拿不到令牌。Tauri 生产环境中由壳进程生成令牌并以环境变量注入 sidecar，前端经 IPC `get_runtime_info` 获取端口与令牌。

## 测试与自检

```bash
# 后端单元 / 接口 / 安全测试（使用独立临时数据目录与内存凭据库，不触网、不触碰真实 Key）
cd backend && ./.venv/Scripts/python.exe -m pytest -q
# 最近一次：114 passed, 3 skipped（跳过项为当前环境不允许创建符号链接 / junction 的用例）

# 前端类型检查 + 生产构建
cd apps/desktop && npm run build

# 桌面端真实浏览器端到端自检（真实模型 + 真实系统凭据库，不 mock）
# 前置：① Vite 已运行在 1420；② 8765 端口空闲（脚本自行启停后端）；③ 环境变量 DEEPSEEK_API_KEY 可用
node scripts/selftest.mjs
# 最近一次：77 / 77 通过（约 85–100s）；截图（19 张）与日志（stage3-77pass.log / backend.log）输出到 .selftest/
```

自检脚本会使用隔离数据目录 `.selftest/data`（不影响 `%LOCALAPPDATA%\AURA-AI` 的真实数据），依次验证：离线态与自动恢复 → 模型中心配置 DeepSeek（界面填 Key、测试连接）→ 凭据只存凭据库（页面 / 接口 / SQLite 无明文）→ 快速提问真实流式对话 → Markdown 代码块与复制 → 多轮 → 重新生成 → 停止生成并保存部分回复 → 切换模型 → 会话内搜索 → 重命名 → 置顶 / 搜索 / 删除 → 主题切换与刷新持久化 → 模型服务增删与启用规则 → 系统设置（含讨论室护栏）→ 智能体团队六席 → 发起真实复杂任务 → 总指挥判定并组队 3 席 × 2 轮 → 讨论室发言气泡与落库 → 方案卡片（步骤 / 风险 / 分歧 / 权限）→ 审批门（重新讨论按钮禁用规则 → 批准并落库）→ 事件流 seq 全链路 → 最近对话任务卡片 → 控制台零报错。

## 构建 Windows 桌面应用（需要 Rust 环境）

> ⚠️ **本机没有 Rust / cargo / MSVC，因此尚未在本机生成 `.exe` / `.msi`，这一步未经验证。** 以下命令在安装好 [Rust](https://rustup.rs)（MSVC toolchain）与 VS Build Tools 的 Windows 机器上执行：

```powershell
# 1) 把后端打成单文件 sidecar，输出到 apps/desktop/src-tauri/binaries/aura-backend-<triple>.exe
pwsh scripts/build-sidecar.ps1

# 2) 构建 Tauri 壳与安装包（targets: nsis + msi）
cd apps/desktop
npm run tauri build
```

产物位于 `apps/desktop/src-tauri/target/release/bundle/`。Tauri 版本锁定：`tauri = 2.13.1`、`tauri-build = 2.8.1`、`tauri-plugin-shell = 2.6.0`；首次 `cargo build` 会生成 `Cargo.lock` 固定全部传递依赖。

## 安全概览（阶段一 + 阶段二 + 阶段三已生效）

- 本地服务**只监听 `127.0.0.1`**，配置校验器拒绝 `0.0.0.0`、`::` 与局域网地址（除非显式 `AURA_ALLOW_EXTERNAL_BIND=true`）。
- 所有 `/api/*` 请求必须携带 Bearer 令牌（恒定时间比较）；`/healthz` 是唯一免鉴权端点且只返回 `{"status":"ok"}`。
- CORS 白名单仅包含开发地址与 Tauri 协议来源，禁止 `*`；写请求仅接受 `application/json`。
- **API Key 只进系统凭据库**：`AURA-AI / provider:<id>`；数据库 `model_providers.api_key_ref` 只存引用名；接口只回 `has_key` 与 `key_hint` 掩码；凭据库异常直接 503 不降级；日志只记录异常类型，不打印 Key 或上游响应体。
- **模型请求出站约束**：Base URL 仅允许 `http/https`、必须含主机、不得内嵌凭据（`user:pass@`）、长度 ≤ 300；HTTP 客户端禁用重定向（3xx 直接报错，防 SSRF 跳转与凭据转发）；测试端点不落库、不写凭据库。
- **Agent 输出只是提案**：方案 JSON 由后端 `normalize_plan` 逐字段清洗，`RawPlan` 忽略一切未知字段（`approved / status / decided_by` 等无法经模型输出写入数据库）；任务状态机只由后端路由推进。
- **审批门只认用户会话**：`POST /tasks/{id}/approve` 必须命中处于 `awaiting_approval` 的任务与 `pending` 审批单（否则 409）；审批单 `decided_by` 固定写 `user`；Agent 系统提示词明确 `_COMMON_RULES` 不得宣称已批准；批准后不自动执行工具。
- **讨论室护栏**：`max_rounds` / `max_seats` / `token_budget` / `timeout_seconds` 由后端配置与 `normalize_options` 夹紧；触顶停止模型调用并确定性降级；单条发言裁剪至 `MAX_TURN_CHARS=2200`、方案字段限长、权限枚举白名单过滤。
- 路径沙箱：拒绝 `..`、绝对路径、盘符、UNC、`: ` 备用数据流、空字节、符号链接与 junction 重解析点，`realpath + commonpath` 兜底。
- 风险分级（LOW / MEDIUM / HIGH）：HIGH 恒需人工批准，MEDIUM 默认需批准；模型不可自批、Agent 不可改权限（阶段四接入执行链时强制执行）。
- 前端不执行任何系统命令；Tauri capability 仅授予 `core:default`。

详细设计见 [docs/SECURITY.md](docs/SECURITY.md)、[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 文档

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 总体架构、数据模型、凭据库、统一模型适配层、SSE 协议、阶段三编排图与审批门、Tool Gateway、记忆分层、环境限制与替代决策
- [docs/SECURITY.md](docs/SECURITY.md) — 信任边界、权限分级、审批门、讨论室护栏与注入防护、路径 / 终端 / 网络与凭据安全、测试矩阵
- [docs/ROADMAP.md](docs/ROADMAP.md) — 六阶段交付计划、阶段一 / 阶段二 / 阶段三完成报告、阶段四计划
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发环境、脚本、凭据库 / 模型层 / 任务编排测试写法、调试、构建与常见问题
- [docs/TEST_REPORT.md](docs/TEST_REPORT.md) — 阶段三测试报告（117 项 pytest 收集 / 114 通过 + 77 项真实模型浏览器自检 + 真实联调数据）
- [docs/user-guide.md](docs/user-guide.md) — 用户手册（阶段三：模型中心、对话、多智能体任务与审批）

## 已知限制

- **未编译安装包**：本机缺少 Rust / MSVC，`src-tauri` 工程已完整编写但未经 `cargo build` 验证；首次在 Rust 环境构建时可能需要根据编译器提示微调。
- **符号链接测试跳过**：当前 Windows 环境未授予创建符号链接权限，相关 3 个用例自动跳过；junction 相关保护通过显式 API 实现并在代码中保留。
- **模型回复质量由上游模型决定**：自检只断言结构（发言条数、方案字段、审批落库、事件 seq、Token 预算等），不断言具体措辞；真实对话与讨论需要用户自己的 API Key 或本机 Ollama。
- **任务与运行器状态在单进程内存中**：任务队列 / 暂停标志保存在后端进程内；后端重启时会把上次未结束的任务标记为 `failed`（`recover_interrupted_tasks`），不会自动续跑——需要重新发起任务。LangGraph 检查点已落盘（`checkpoints.sqlite`），但跨进程自动恢复未在界面开放。
- **工具执行在阶段四**：批准方案后任务停在 `approved`（界面显示「已批准 · 等待阶段四工具执行」），不会调用任何文件 / 终端 / 浏览器工具；`executor` 席位当前不执行实际操作。
- **不自动兜底服务**：会话绑定的模型服务被停用或缺少 Key 时，发送前直接报错并引导去模型中心；不会静默切换到别的供应商。
- **性能与并发**：单进程 uvicorn（单 worker），SQLite 单写者；一次真实复杂任务（3 席 × 2 轮 + 裁决）约 27–35 秒、8 次模型调用、约 10–11k tokens；对本地桌面场景足够，未做多实例或高并发优化。
- 自动化测试中的 `StarletteDeprecationWarning`（httpx 测试客户端）与 junction 用例的 GBK 解码线程警告不影响功能，待依赖生态更新后处理。

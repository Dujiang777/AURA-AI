# AURA AI

本地优先的通用 AI 智能体协作与自主执行平台（Windows 桌面应用）。

用户提出目标后，AURA 判断复杂度：简单问题直接回答；复杂任务由总指挥（Supervisor）分析并组队，多个预置智能体在「AI 讨论室」中结构化讨论、互相质询、融合共识，产出带步骤、成本预估、风险与权限边界的方案，经人工审批后通过统一工具网关在本机执行，实时汇报进度并验收交付。所有数据保存在本机；模型 API Key 存入系统凭据库。

> **当前进度：v0.7.0「内容导入与任务闭环」已交付**。在阶段一～六之上，阶段七落地了 **PDF / DOCX / Markdown 导入提取**、**BM25 检索**（jieba 分词 + 标题加权）、**任务树可编辑**（增删改步骤 / 手动跳过）、**导出数据可导入恢复**（dry-run 先行）、**工作流模块**（DAG 校验 / 拓扑执行 / 运行可视化 / 取消），并补齐对话输入区的**真实附件**与**工作区选择器**（选中目录后文件工具即在其中执行）。阶段七增量：**受限网络读取工具 `http_fetch`**（`network` 权限，仅公网 80/443 只读、拒绝内网 / 回环 / 保留地址、逐跳重校验跳转，外部内容以 `<untrusted>` 信封进入执行器提示词）；**MCP 管理**（自实现 MCP 客户端：stdio 子进程 / Streamable HTTP，握手、工具与资源发现、`mcp_call` 经网关高风险审批调用，结果同样套 `<untrusted>` 信封，环境变量值只存系统凭据库）。NSIS / MSI 实际编译仍需 Rust + MSVC 环境；浏览器操作 / 向量检索仍如实标注未实现。详见 [docs/ROADMAP.md](docs/ROADMAP.md)、[docs/UPGRADE-AUDIT.md](docs/UPGRADE-AUDIT.md)。

## 已经能跑什么（阶段一 ～ 阶段七 + v0.4.0 升级）

**阶段七 · 内容导入与任务闭环（v0.7.0 新增）**

- **PDF / DOCX / Markdown 导入**：`app/projects/extract.py` 提取正文（pypdf / python-docx，8MB 上限、40 万字符上限），与管理页文本导入共用切片管道；输入区附件也走同一提取接口。
- **BM25 检索**：jieba 分词 + BM25 评分 + 标题加权，替换原纯 TF 关键词评分；返回命中片段与分数。
- **任务树编辑**：`PATCH /tasks/{id}` 改目标名；`/steps` 增 / 删 / 改（标题、详情、风险、依赖、工具）与手动跳过；运行中 / 暂停 / 审批中一律 409；执行器尊重 `manual_status=skipped`。
- **数据导入恢复**：`POST /data/import` 支持导出 JSON 回灌——`confirm=false` 只返回逐表 dry-run 差异（新增 / 已存在跳过 / 非法），`confirm=true` 才写入；已存在 id 跳过不覆盖。
- **工作流（侧栏「工作流」转正）**：`workflows` / `workflow_runs` / `workflow_run_steps` 三表 + 迁移 `0003`；DAG 校验（key 唯一、依赖存在、无环）→ 拓扑执行 → 步骤输出与 token 统计；支持新建 / 复制预置 / 编辑 / 删除、发起运行、取消（原子状态迁移防竞态）与运行记录轮询。
- **附件与工作区（反馈修复）**：输入区回形针真实可选文件（TXT/MD/PDF/DOCX 提取后随消息或任务发送）；会话 / 任务可选择工作区目录（常用位置、目录浏览、手动路径），系统目录与盘符根拒绝，执行器按会话工作区运行文件与终端工具（迁移 `0004 conversations.workspace_dir`）。

**阶段六 · 测试与打包（v0.6.0 新增）**

- **PyInstaller sidecar**：`backend/sidecar.py` 单文件打包已真实验证（自动 alembic 升级、`/healthz` ok、令牌注入不落盘）；Tauri `externalBin` 就绪。
- **首次启动向导**：欢迎 → 环境检查（WebView2 / 数据目录 / 回环监听 / 凭据库，只读体检）→ 配置模型 → 完成；`localStorage` 记录，设置页可重跑。
- **WebView2 检测**：注册表 + 安装目录双通道，检不到就说 unknown，不假装已安装。
- **CI 与构建脚本**：`.github/workflows/ci.yml`（pytest / tsc+build / sidecar 冒烟）；`pwsh scripts/build-installer.ps1` 一条命令出 NSIS + MSI（需 Rust/MSVC，缺则明确列缺失项）。

**阶段五 · 任务执行中心（v0.5.0）**

- **任务树视图（「任务历史」页）**：`GET /api/v1/tasks/{id}/tree` 把方案步骤（含 `depends_on` / `tools`）、执行状态与逐步工具调用审计组织为树；前端按依赖拓扑展开，带状态色点、依赖 / 工具 chips、嵌套调用耗时与错误。
- **项目与知识库（「项目管理」页）**：项目 CRUD；文档导入（粘贴纯文本 → 确定性切片 700 字 / 片、重叠 120 字）；切片展开查看；项目内关键词检索（英文单词 + 中文 bigram，TF 评分 + 标题加权，返回命中片段）。文档按不可信数据处理；`embedding_ref` 留空，向量索引可插拔。
- **四层记忆**：会话上下文（消息表）/ 任务状态（LangGraph 检查点）自动；**项目记忆**（`scope=project`）与**用户长期偏好**（`scope=user`）只能显式保存，用户偏好仅接受 `source=user`；Agent 提议（`source=agent`）须经用户 confirm 才转正。界面明示「不会自动吸收聊天内容」。
- **数据管理（「知识库」页）**：数据总览（各域计数 / 库大小 / 备份列表）、SQLite 备份（带时间戳）、全量 JSON 导出（17 张业务表）、按域清除（对话 / 任务 / 讨论 / 文档 / 记忆，**先 dry-run 计数再二次确认**；供应商 / 模型 / 设置 / 凭据不动）。

**阶段四 · 工具执行（v0.4.1）**

- **Tool Gateway（`backend/app/tools/`）**：统一管线「注册表 → 参数校验 → 权限 → 风险策略 / 审批 → 超时执行 → 脱敏审计」。已注册 `list_dir` / `read_file`（低）、`write_file` / `make_dir`（中，覆盖前备份）、`delete_file`（高，需审批）、`run_command`（风险由命令策略判定）、`http_fetch`（受限网络读取，中风险，审计不弹审批）。
- **命令策略（`app/security/commands.py`）**：无 shell 解释；默认拒绝未知命令；只读白名单 / 受控写入 / 危险命令高风险；管道、重定向、命令替换直接拒绝；环境变量白名单透传。
- **工具级审批**：高风险创建 `approvals` + 挂起 `tool_calls`，**批准前无副作用**；15 分钟过期、一次性消费、TOCTOU 重校验；工具中心可批准 / 拒绝，批准后执行从断点继续。
- **方案执行器**：任务方案批准后自动按依赖序执行步骤；模型只产出工具提案，网关决定是否执行；无工具权限的步骤明确跳过。进度写 `task.result.execution`，任务面板展示步骤与工具调用。
- **工具中心界面**：工具目录 / 风险徽标 / 权限类别（`读取文件` / `写入文件` / `终端命令` / `读取网络` / `MCP 外部工具` 可用，浏览器操作标规划中）、审批单、调用审计、命令策略摘要、工作区沙箱说明。
- **MCP 管理（`backend/app/mcp/` + `apps/desktop/src/views/McpView.tsx`）**：添加 / 编辑 / 启停 / 删除 MCP 服务器（stdio 命令 + 参数 + 环境变量，或 Streamable HTTP 端点）；「测试连接」真实握手（initialize → tools/list → resources/list）并缓存工具与资源目录；工具可填 JSON 参数试运行，统一经 `mcp_call` 高风险审批执行；环境变量值只存系统凭据库（数据库与导出只留变量名）；stdio 子进程环境变量白名单透传、stderr 仅用于错误诊断、关闭即回收进程。

**v0.4.0 · 多模型讨论模式 + 供应商管理中心（升级新增）**

- **双模式**：顶部 `智能体协作 | 多模型讨论` 分段切换（`TopBar`），侧栏新增「模型讨论室」。切换时保留 `lastCollabView` 与当前讨论 `activeDebateId`；点击历史里的讨论会话自动回到讨论室并直播事件；两模式共享供应商、凭据、SQLite、对话与护栏。
- **多模型讨论引擎（`backend/app/debate/`，独立于 LangGraph）**：`DebateRun` + `asyncio.gather` 真实并行调用，阶段 `independent → cross_review → [revise] → review`；轮数 1–3、参与者 1–5 自选（同一供应商的多个模型也可作为独立参与者）；单模型自动跳过交叉阅读与修改；单模型失败只标 `failed` 并隔离，其余继续；暂停 / 继续在阶段切换点生效；提前结束 / 取消 / 预算触顶 / 超时均产出**降级结论**（`degraded=true` + `stop_reason`），不伪造；评审无效（`review_invalid`）或评审失败也有明确原因码；支持失败模型单独重试（同阶段内最多 3 轮重跑）与移出（迟到输出丢弃）。
- **五阶段内容**：① 独立分析（互不可见）→ ② 交叉阅读（优点 / 不足 / 逻辑与技术问题 / 风险 / 可借鉴）→ ③ 结构化不同意见（事实错误 / 逻辑错误 / 技术分歧 / 个人偏好 / 可接受的不同方案，后端白名单归一化）→ ④ 修改方案（保存原始方案、收到意见、接受 / 拒绝及理由、修改后方案、修改前后差异；对**本轮全部公开意见**开放，不强制互怼）→ ⑤ 最终评审（可指定评审模型；产出综合方案 / 共同认可 / 仍存分歧与争议原因 / 权衡 / 风险清单 / 推荐方案与理由 / 可执行任务清单，不是简单拼接）。
- **实时状态可视化**：SSE `GET /api/v1/debates/{id}/events?after=<seq>`（`debate_events` 表持久化，按 `seq` 续传），真实模型调用事件驱动 `thinking → streaming → reviewing → challenging → revising → completed / failed / cancelled` 等状态；讨论室三视图（时间线 / 并列对比 / 意见关系）、右侧每模型状态卡片（供应商 / 模型 / 轮次 / 阶段 / 状态 / 流式摘要 / 提出意见 / 评价模型 / 方案修改版本 / Token / 调用次数 / 费用 / 错误，可展开公开输出、重试、移出）、暂停 / 继续 / 提前结束 / 取消、折叠的实时事件日志、导出 Markdown / JSON。不展示也不索取隐藏思维链，只有模型公开输出与系统记录。
- **护栏（后端强制）**：`max_rounds=3`、`max_participants=5`、`token_budget` 默认 32000（200–200000）、`timeout_seconds` 默认 300（10–1800）、`cost_budget` 可选；单阶段输出上限 `MAX_STAGE_TOKENS={independent:3500, cross_review:5200, revise:4500, review:6000}`（推理模型思考 token 计入 completion，上限过低会截断结构化 JSON）；模型输出只作为提案，逐字段限长 / 枚举白名单 / 类型清洗后才能进结论与任务清单；模型间只交换本轮公开意见，不发送历史对话、文件、系统提示词或 API Key。
- **供应商管理中心升级**：十类厂商预置（OpenAI / Anthropic / Gemini / DeepSeek / 智谱 / 通义千问 / 月之暗面 / Ollama / OpenAI 兼容 / 自定义），新增 Gemini 适配器（`generativelanguage.googleapis.com/v1beta`）；独立配置名称 / Base URL / Key / 默认与备用模型 / 请求参数 / 费用单价（输入、输出、币种 CNY/USD/EUR）/ 能力 / 厂商；模型目录支持**动态获取远端模型列表**、手动添加 / 删除、预置模型；能力标记显式显示「· 不支持」；连接状态与最近测试结果；Key 仍只进系统凭据库。模型名与端点不硬编码。
- **费用按模型独立统计**：`usage.pricing_configured` 标记是否配置单价，按各模型单价分别累计 tokens 与费用（币种混用时标 `MIXED`）；讨论详情、历史列表、参与者卡片与结论卡片显示估算费用。
- **对话留痕**：讨论会话写入 `conversations(mode='debate')` 与 `messages(user + assistant 综合方案)`，可导出、恢复查看、删除（级联清理讨论表）。
- **透明可见**：讨论大厅右侧「本次发送范围」列出将参与的供应商与模型，并明示「不发送历史对话、文件、系统提示词或 API Key」；后端护栏只读展示。
- **桌面 0.4.0**：`tauri.conf.json` / `Cargo.toml` / `package.json` / 后端 `pyproject.toml` 版本统一 `0.4.0`，描述含多模型讨论；sidecar 打包脚本保留（本机仍无 Rust / MSVC，未编译安装包，见下方说明）。

**阶段三 · 多智能体（v0.3.0）**

- **复杂任务编排（`backend/app/orchestration/`）**：LangGraph 状态图 `analyze → (simple) verdict` / `(complex) round_1 → round_2 [→ round_3] → verdict`；`AsyncSqliteSaver` 检查点持久化到 `<数据目录>/checkpoints.sqlite`（`thread_id = <task_id>:r<revision>`）；runner 在后台 asyncio 任务中执行，支持暂停 / 继续 / 取消与进程重启后把中断任务标记为 `failed`。
- **六席预置智能体（`backend/app/agents/`）**：`supervisor`（总指挥，不参与讨论）/ `researcher` / `planner` / `analyst` / `executor`（阶段四执行席位）/ `reviewer`；首次启动幂等写入 `agents` 表（`builtin=true`），含职责、系统提示词、工具白名单（`read_files` / `write_files` / `run_terminal` / `network`）。总指挥在讨论室候选席位（研究员 / 策划师 / 分析师 / 审核员）中挑选最多 3 席参与。
- **AI 讨论室**：默认 3 席 × 2 轮（候选 4 席），每轮依次发言：`R1 独立分析 → R2 交叉质询（引用并批评其他席位观点）→ [R3 收敛表态]`；每条发言以 `role=agent`、`agent_id`、`content_type=round_label` 落库到任务会话 `messages` 表，界面按席位气泡回放。总指挥 `verdict` 综合全部发言与未决分歧产出结构化方案。
- **护栏（后端强制）**：`token_budget`（默认 24000，可在 `POST /tasks` 覆盖，范围 200–200000）、`timeout_seconds`（默认 240s）、`max_rounds`（默认 2，硬上限 3）、`max_seats=3`；预算 / 超时 / 轮次触顶时停止继续调用模型，并**确定性降级**（`synthesize_plan` 由讨论内容拼出方案，标记 `degraded=true` 与 `stop_reason`，不伪造模型结论）。
- **结构化方案（`tasks.plan_json`）**：目标、摘要、有序步骤（`id / title / detail / owner / depends_on / tools / estimated_tokens / risk`，最多 10 步）、交付物、风险、所需权限（`read_files / write_files / run_terminal / network / delete / install / network_publish / system_config` 枚举过滤）、未决分歧、`revision / degraded / stop_reason / cost`。模型输出只是提案：`RawPlan` 全字段宽松接收 + `extra="ignore"`，`normalize_plan` 逐字段收紧长度 / 枚举；伪造的 `approved: true` 或 `status` 一律丢弃（单测 `test_agent_output_cannot_self_approve` 固定）。
- **人工审批门**：方案就绪后任务停在 `awaiting_approval`，创建 `approvals(status=pending, action=plan.approve, risk_level=方案最高步骤风险, requested_by=supervisor)`；`POST /api/v1/tasks/{id}/approve` 只接受 `approve / reject / rework`，且要求任务处于待审批、审批单 `pending`（否则 409）。`approve` → 任务与审批单均 `approved`（`decided_by=user`），**阶段四起自动进入工具执行**；`reject` → `rejected`；`rework` 必须填写修改意见 → 旧审批单 `expired`，`revision+1`，以新 `thread_id` 重新进入队列，把用户意见注入总指挥分析。
- **任务事件流**：`task_events` 表记录 `seq / type / payload`；`GET /api/v1/tasks/{id}/events` SSE（`after` 查询参数或 `Last-Event-ID` 续传，`seq` 任务内从 1 严格递增）；事件流在 `awaiting_approval / approved / rejected / cancelled / failed` 后自然结束，`rework` 后前端自动重新订阅续传。事件类型覆盖 `task.created / analysis.started / supervisor.decision / usage.updated / round.started / agent.thinking / agent.spoke / round.completed / budget.exceeded / timeout.reached / verdict.started / plan.ready / task.paused / task.resumed / task.cancelled / task.failed / task.approved / task.rejected / task.rework`。
- **前端讨论室与审批**：对话视图支持「对话 / 任务」模式切换（启动台快速提问框与空对话输入区都可切到「任务 · 多智能体」）；任务会话下右侧面板变为讨论室（`TaskPanel`）：总指挥决策、席位状态（思考中 / 已发言 R{n} / 等待发言 / 已暂停）、护栏用量条、事件日志、方案卡片、审批门（批准方案 / 重新讨论 / 拒绝方案）；对话区以席位气泡渲染发言并显示「正在思考的席位」；任务会话输入区显示任务状态条（状态徽标、「返回启动台」）。**智能体团队**页面（`AgentsView`）展示六席职责、工具白名单与系统提示词。系统设置新增 `DISCUSSION GUARDRAILS` 只读区块。

**阶段一 + 阶段二（已稳定，全部回归通过）**

- **模型中心**：四种服务类型（OpenAI、Anthropic、OpenAI 兼容如 DeepSeek、本地 Ollama）；快速模板；增删改查、启用 / 停用、设为默认、备用模型；**连接测试**（未保存配置可先测；已保存服务可测；结果写入 `last_test_status`，不落库任何 Key）。SSRF 基线：Base URL 仅允许 `http(s)`、拒绝内嵌凭据、拒绝 3xx 重定向。
- **系统凭据库**：API Key 经 `keyring` 存入 Windows Credential Manager（macOS Keychain / Linux Secret Service 同理），条目名 `AURA-AI` / `provider:<id>`；数据库只存引用名 `api_key_ref`；接口只返回掩码（如 `sk-…1234`）；凭据库不可用时直接报错（HTTP 503），**绝不降级为明文**；页面、响应、SQLite（含 WAL）与日志中均不出现明文 Key（自检逐项断言）。
- **统一模型适配层**（`backend/app/models/`）：`stream_chat(target, turns)` 同一套 `StreamChunk(delta | usage | done)` 事件；OpenAI 兼容 SSE（`stream_options.include_usage`）、Anthropic Messages SSE、Ollama `/api/chat` NDJSON 三种协议；超时、取消、HTTP 状态与网络错误统一映射为中文 `ModelError`（不泄漏密钥与响应体）。讨论室与方案生成阶段同样走这一适配层。
- **流式对话**：SSE 协议（`id` + 紧凑 JSON 事件 `start / delta / usage / done / error`）；`fetch` + `ReadableStream` 逐块解析；**停止生成**（中止请求，服务端用 `asyncio.shield` 保存已生成的部分回复）；**重新生成**（删除旧回复并只带历史消息重试）；服务端异常或鉴权失败时保留用户消息，可直接重试。
- **对话界面**：自写零依赖 Markdown 渲染器（标题、列表、引用、表格、分隔线、行内代码、粗体、http(s) 链接、代码块带语言标签与**一键复制**），流式输出时未闭合代码围栏也能正常渲染；Token 用量与操作行；会话内搜索（高亮计数并过滤消息）；重命名；删除（含级联确认）；模型切换下拉（默认 + 备用模型）。
- **最近对话 / 启动台**：顶部「快速提问」直接开启新对话或发起多智能体任务（Enter 发送）；未配置模型时引导去模型中心；会话列表支持搜索、置顶、删除，多智能体任务会话带「多智能体任务」徽标、多模型讨论会话带「多模型讨论」徽标（`Swords` 图标）；列表预览会抹掉讨论发言里的 Markdown 记号（`_preview_text`）；空态展示六阶段路线图与本机运行信息（含凭据库后端、讨论室默认护栏）。
- **桌面端壳层**：React 19 + TypeScript + Vite 8 + Tailwind CSS 4，深色 / 浅色双主题；可折叠左侧导航（12 个模块 + 新建对话，v0.4.0 新增「模型讨论室」）、中央工作区、右侧任务面板（讨论模式下隐藏）；后端离线时显示横幅并在恢复后自动重连（2.5s 轮询 → 在线后 15s 心跳）。版本号由后端 `/system/status` 下发，侧栏与实际版本一致（`v0.6.0`）。
- **本地后端**：Python 3.13 + FastAPI，所有 `/api/*` 强制 Bearer 令牌；CORS 白名单；写请求仅接受 `application/json`；SQLite（WAL）+ SQLAlchemy 2 + Alembic（13 张表，迁移与模型零漂移）；**启动时切换 WAL 并持有常驻连接**，避免 SQLite「最后连接关闭删除 WAL 文件」后的并发首开竞态导致连接只读。
- **Tauri 2 桌面壳**：`apps/desktop/src-tauri/` 已写好完整工程（令牌生成、随机端口、sidecar 拉起、IPC 交付运行时信息、退出时终止后端、最小 capability、CSP）。**本机没有 Rust 工具链，尚未在本机编译 `.exe/.msi`**，需要在具备 Rust + VS Build Tools 的环境构建（见下文）。

## 目录结构

```
AURA-AI/
├── apps/desktop/                 # 桌面前端（React 19 + Vite 8 + Tailwind 4）
│   ├── src/
│   │   ├── components/           # Logo / Sidebar / TopBar（含模式切换）/ AgentPanel（讨论室容器）/ TaskPanel（任务面板）/ Markdown（自写渲染器）
│   │   ├── views/                # RecentView 启动台+最近对话 / ChatView 对话+任务会话 / DebateView 模型讨论室 / ModelCenterView / AgentsView 智能体团队 / PlannedView / SettingsView
│   │   ├── lib/                  # api.ts（请求 + SSE 解析 + streamTaskEvents / streamDebateEvents）/ types.ts / nav.ts / task.ts（任务事件→日志行）/ debate.ts（讨论事件→日志行与配色）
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
│   │   ├── api/                  # router.py、sse.py、routes/{system,providers,debates,conversations,agents,tasks}.py
│   │   ├── core/                 # config.py（回环与 CORS 校验、讨论室护栏与 debate_* 配置）、security.py（令牌）
│   │   ├── models/               # 统一模型适配层：base.py / adapters.py（OpenAI 兼容 / Anthropic / Gemini / Ollama）/ registry.py
│   │   ├── debate/               # 多模型讨论引擎：engine.py（五阶段并行 / 控制 / 重试 / 移出）、prompts.py、normalize.py（白名单归一化）、events.py、serialize.py
│   │   ├── agents/               # presets.py（六席预置）、seed.py（幂等写入 agents 表）
│   │   ├── orchestration/        # nodes.py（LangGraph 状态图与节点）、plan.py（方案 schema / 归一化 / 降级）、
│   │   │                         # runner.py（后台执行 / 暂停 / 继续 / 取消 / 重启恢复）、control.py（TaskControl / TaskStopped）、
│   │   │                         # events.py（task_events 写入与 SSE_END_STATUSES）、serialize.py（序列化）
│   │   ├── security/             # risk.py（风险分级）、paths.py（路径沙箱）、credentials.py（keyring 封装）
│   │   ├── storage/              # models.py（23 表）、db.py（引擎 / WAL 常驻连接 / 迁移 / 体检）
│   │   └── tools/ approvals/ memory/ projects/  # 阶段四、五起填充
│   ├── migrations/               # Alembic（0001 初始 13 表 → 0002 多模型讨论 10 表）
│   ├── tests/                    # pytest：171 通过 / 3 跳过（含 test_debate.py 16 项、test_phase5.py 11 项、test_phase6.py 5 项）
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
# 最近一次：236 passed, 3 skipped（v0.7.0，含 PDF/DOCX 提取 / BM25 检索 / 任务树编辑 / 数据恢复 / 工作流 / 附件与工作区 / 受限网络读取 34 项 / MCP 客户端与审批 10 项 / 空回复重试 2 项 / Kimi 适配 / 各供应商模型目录核对测试）

# 前端类型检查 + 生产构建
cd apps/desktop && npm run build

# 桌面端真实浏览器端到端自检（真实模型 + 真实系统凭据库，不 mock）
# 前置：① Vite 已运行在 1420；② 8765 端口空闲（脚本自行启停后端）；③ 环境变量 DEEPSEEK_API_KEY 可用
node scripts/selftest.mjs
# 最近一次：77 / 77 通过（v0.7.0 重跑；阶段进度断言 8 / 8；另有 ui-phase5 / ui-phase6 / ui-phase7 阶段截图，其中 ui-phase7 27 项断言 7 张截图）
# v0.4.0 另有讨论模式真实冒烟（.selftest/smoke-debate.mjs，两次真实模型讨论 + 导出）与 Playwright 界面截图
# （.selftest/ui-debate.cjs / ui-debate-result.cjs，16 张截图归档在 docs/screenshots/upgrade/）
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

## 安全概览（阶段一 ～ 阶段三 + v0.4.0 已生效）

- 本地服务**只监听 `127.0.0.1`**，配置校验器拒绝 `0.0.0.0`、`::` 与局域网地址（除非显式 `AURA_ALLOW_EXTERNAL_BIND=true`）。
- 所有 `/api/*` 请求必须携带 Bearer 令牌（恒定时间比较）；`/healthz` 是唯一免鉴权端点且只返回 `{"status":"ok"}`。
- CORS 白名单仅包含开发地址与 Tauri 协议来源，禁止 `*`；写请求仅接受 `application/json`。
- **API Key 只进系统凭据库**：`AURA-AI / provider:<id>`；数据库 `model_providers.api_key_ref` 只存引用名；接口只回 `has_key` 与 `key_hint` 掩码；凭据库异常直接 503 不降级；日志只记录异常类型，不打印 Key 或上游响应体。
- **模型请求出站约束**：Base URL 仅允许 `http/https`、必须含主机、不得内嵌凭据（`user:pass@`）、长度 ≤ 300；HTTP 客户端禁用重定向（3xx 直接报错，防 SSRF 跳转与凭据转发）；测试端点不落库、不写凭据库。
- **Agent 输出只是提案**：方案 JSON 由后端 `normalize_plan` 逐字段清洗，`RawPlan` 忽略一切未知字段（`approved / status / decided_by` 等无法经模型输出写入数据库）；任务状态机只由后端路由推进。
- **审批门只认用户会话**：`POST /tasks/{id}/approve` 必须命中处于 `awaiting_approval` 的任务与 `pending` 审批单（否则 409）；审批单 `decided_by` 固定写 `user`；Agent 系统提示词明确 `_COMMON_RULES` 不得宣称已批准；批准后经 Tool Gateway 执行，高风险工具再次请求审批。
- **讨论室护栏**：`max_rounds` / `max_seats` / `token_budget` / `timeout_seconds` 由后端配置与 `normalize_options` 夹紧；触顶停止模型调用并确定性降级；单条发言裁剪至 `MAX_TURN_CHARS=2200`、方案字段限长、权限枚举白名单过滤。
- **多模型讨论隔离（v0.4.0）**：模型间共享内容由系统控制，只交换本轮公开意见；不向任何参与者发送历史对话、项目文件、系统提示词、其他模型配置或 API Key；讨论目标与公开输出经白名单归一化（`normalize.py`）后才写入意见 / 修改记录 / 结论；模型输出只是提案，无法修改供应商配置、权限规则或自行批准；预算 / 轮数 / 超时 / 费用触顶立即停止后续调用并降级；讨论全链路事件持久化到 `debate_events`（模型调用、状态、意见、修改、用量），用户可查看并导出（Markdown / JSON）本次讨论实际参与的供应商与模型。
- 路径沙箱：拒绝 `..`、绝对路径、盘符、UNC、`: ` 备用数据流、空字节、符号链接与 junction 重解析点，`realpath + commonpath` 兜底。
- 风险分级（LOW / MEDIUM / HIGH）：HIGH 恒需人工批准，MEDIUM 默认需批准；模型不可自批、Agent 不可改权限（阶段四接入执行链时强制执行）。
- 前端不执行任何系统命令；Tauri capability 仅授予 `core:default`。

详细设计见 [docs/SECURITY.md](docs/SECURITY.md)、[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 文档

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 总体架构、数据模型（23 表）、凭据库、统一模型适配层（含 Gemini）、多模型讨论引擎与事件协议、阶段三编排图与审批门、Tool Gateway、记忆分层、环境限制与替代决策
- [docs/SECURITY.md](docs/SECURITY.md) — 信任边界、权限分级、审批门、模型间共享隔离、讨论护栏与注入防护、路径 / 终端 / 网络与凭据安全、测试矩阵
- [docs/ROADMAP.md](docs/ROADMAP.md) — 六阶段交付计划、阶段一～三与 v0.4.0 升级完成报告、阶段四计划
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发环境、脚本、凭据库 / 模型层 / 讨论引擎测试写法、调试、构建（含 Rust / MSVC 前提）与常见问题
- [docs/TEST_REPORT.md](docs/TEST_REPORT.md) — v0.4.0 测试报告（132 项 pytest 通过 / 3 跳过、真实双模型讨论联调数据、20 项升级验收对照与 Mock 标注、界面截图）
- [docs/user-guide.md](docs/user-guide.md) — 用户手册（双模式：模型中心与供应商管理、多模型讨论室、对话、多智能体任务与审批）
- [docs/UPGRADE-AUDIT.md](docs/UPGRADE-AUDIT.md) — 升级前项目审查、保留范围与升级方案

## 已知限制

- **安装包未在本机编译**：本机缺少 Rust / MSVC，`src-tauri` 工程与 sidecar 打包脚本已完整编写（v0.4.0 配置），但未经 `cargo build` 验证；首次在 Rust 环境构建时可能需要根据编译器提示微调。构建步骤见上文「构建 Windows 桌面应用」。
- **真实讨论只在本机验证了同供应商双模型**：端到端真实联调用 `deepseek-chat` + `deepseek-reasoner`（同一 DeepSeek 供应商的两个独立模型参与者）；**跨厂商**（如 OpenAI + Anthropic + Gemini）真实讨论需要用户提供对应厂商的 API Key，跨厂商隔离由 pytest 的 mock 适配器覆盖（每条模型调用相互独立、Key 互不可见）。
- **界面自动化覆盖范围**：讨论大厅 / 讨论室 / 三视图 / 结论 / 模型中心 / 设置页由 Playwright 真实点击并截图（16 张，无 console 错误）；暂停 / 继续 / 提前结束 / 取消 / 重试失败模型 / 移出模型 / 预算与轮数护栏 / 单模型失败隔离 / 错误 Key 由后端 pytest 覆盖，未逐项做浏览器点击自动化。
- **讨论引擎重启不续跑**：与任务运行器一致，后端重启时进行中的讨论标记为 `failed`（可在界面单独重试失败模型，或重新发起）；`debate_events` 已落盘可回放查看。
- **符号链接测试跳过**：当前 Windows 环境未授予创建符号链接权限，相关 3 个用例自动跳过；junction 相关保护通过显式 API 实现并在代码中保留。
- **模型回复质量由上游模型决定**：测试只断言结构（阶段流转、意见条目、修改记录、结论字段、用量与费用、事件 seq 等），不断言具体措辞；推理型模型的思考 token 计入 completion，阶段输出上限已据此调高（`MAX_STAGE_TOKENS`），但极端长输出仍可能触发降级并如实标记 `stop_reason`。
- **工具执行范围**：已交付文件 / 终端 / 受限网络读取（`http_fetch`）/ MCP 外部工具（`mcp_call`，需先在 MCP 管理添加并测试连接，调用为高风险、每次人工审批）；**浏览器操作仍是规划中**（网关拒绝），方案里只声明 `browser` 权限的步骤会如实标「已跳过 · 尚未实现」，未做任何工具调用；讨论模式只产出方案与「可执行任务清单」，不执行任务。
- **不自动兜底服务**：会话绑定的模型服务被停用或缺少 Key 时，发送前直接报错并引导去模型中心；讨论中某个参与者失败只标 `failed` 并隔离，不会静默切换供应商或模型。
- **性能与并发**：单进程 uvicorn（单 worker），SQLite 单写者；一次真实复杂任务（3 席 × 2 轮 + 裁决）约 27–35 秒、8 次模型调用、约 10–11k tokens；一次真实双模型讨论（1 轮，7 次模型调用）约 45 秒、23k tokens。对本地桌面场景足够，未做多实例或高并发优化。
- 自动化测试中的 `StarletteDeprecationWarning`（httpx 测试客户端）与 junction 用例的 GBK 解码线程警告不影响功能，待依赖生态更新后处理。
- 远端默认分支为 `master`；仓库中早期自带的 `README.en.md` 已移除，仅保留 `README.md`。

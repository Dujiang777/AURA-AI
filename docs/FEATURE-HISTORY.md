# AURA AI 分阶段功能记录

这里保留了旧版 README 中各阶段的实现说明，按交付时间从新到旧排列。表数量、预置模型、测试统计和界面名称反映各阶段的状态。当前安装方法见 [项目首页](../README.md)，本地账户与权限见 [账户指南](ACCOUNTS.md)。

## 阶段七 · 内容导入与任务闭环（v0.7.0 新增）

- **PDF / DOCX / Markdown 导入**：`app/projects/extract.py` 提取正文（pypdf / python-docx，8MB 上限、40 万字符上限），与管理页文本导入共用切片管道；输入区附件也走同一提取接口。
- **BM25 检索**：jieba 分词 + BM25 评分 + 标题加权，替换原纯 TF 关键词评分；返回命中片段与分数。
- **任务树编辑**：`PATCH /tasks/{id}` 改目标名；`/steps` 增 / 删 / 改（标题、详情、风险、依赖、工具）与手动跳过；运行中 / 暂停 / 审批中一律 409；执行器尊重 `manual_status=skipped`。
- **数据导入恢复**：`POST /data/import` 支持导出 JSON 回灌——`confirm=false` 只返回逐表 dry-run 差异（新增 / 已存在跳过 / 非法），`confirm=true` 才写入；已存在 id 跳过不覆盖。
- **工作流（侧栏「工作流」转正）**：`workflows` / `workflow_runs` / `workflow_run_steps` 三表 + 迁移 `0003`；DAG 校验（key 唯一、依赖存在、无环）→ 拓扑执行 → 步骤输出与 token 统计；支持新建 / 复制预置 / 编辑 / 删除、发起运行、取消（原子状态迁移防竞态）与运行记录轮询。
- **附件与工作区（反馈修复）**：输入区回形针真实可选文件（TXT/MD/PDF/DOCX 提取后随消息或任务发送）；会话 / 任务可选择工作区目录（常用位置、目录浏览、手动路径），系统目录与盘符根拒绝，执行器按会话工作区运行文件与终端工具（迁移 `0004 conversations.workspace_dir`）。

## 阶段六 · 测试与打包（v0.6.0 新增）

- **PyInstaller sidecar**：`backend/sidecar.py` 单文件打包已真实验证（自动 alembic 升级、`/healthz` ok、令牌注入不落盘）；Tauri `externalBin` 就绪。
- **首次启动向导**：欢迎 → 环境检查（WebView2 / 数据目录 / 回环监听 / 凭据库，只读体检）→ 配置模型 → 完成；`localStorage` 记录，设置页可重跑。
- **WebView2 检测**：注册表 + 安装目录双通道，检不到就说 unknown，不假装已安装。
- **CI 与构建脚本**：`.github/workflows/ci.yml`（pytest / tsc+build / sidecar 冒烟）；`pwsh scripts/build-installer.ps1` 一条命令出 NSIS + MSI（需 Rust/MSVC，缺则明确列缺失项）。

## 阶段五 · 任务执行中心（v0.5.0）

- **任务树视图（「任务历史」页）**：`GET /api/v1/tasks/{id}/tree` 把方案步骤（含 `depends_on` / `tools`）、执行状态与逐步工具调用审计组织为树；前端按依赖拓扑展开，带状态色点、依赖 / 工具 chips、嵌套调用耗时与错误。
- **项目与知识库（「项目管理」页）**：项目 CRUD；文档导入（粘贴纯文本 → 确定性切片 700 字 / 片、重叠 120 字）；切片展开查看；项目内关键词检索（英文单词 + 中文 bigram，TF 评分 + 标题加权，返回命中片段）。文档按不可信数据处理；`embedding_ref` 留空，向量索引可插拔。
- **四层记忆**：会话上下文（消息表）/ 任务状态（LangGraph 检查点）自动；**项目记忆**（`scope=project`）与**用户长期偏好**（`scope=user`）只能显式保存，用户偏好仅接受 `source=user`；Agent 提议（`source=agent`）须经用户 confirm 才转正。界面明示「不会自动吸收聊天内容」。
- **数据管理（「知识库」页）**：数据总览（各域计数 / 库大小 / 备份列表）、SQLite 备份（带时间戳）、全量 JSON 导出（17 张业务表）、按域清除（对话 / 任务 / 讨论 / 文档 / 记忆，**先 dry-run 计数再二次确认**；供应商 / 模型 / 设置 / 凭据不动）。

## 阶段四 · 工具执行（v0.4.1）

- **Tool Gateway（`backend/app/tools/`）**：统一管线「注册表 → 参数校验 → 权限 → 风险策略 / 审批 → 超时执行 → 脱敏审计」。已注册 `list_dir` / `read_file`（低）、`write_file` / `make_dir`（中，覆盖前备份）、`delete_file`（高，需审批）、`run_command`（风险由命令策略判定）、`http_fetch`（受限网络读取，中风险，审计不弹审批）。
- **命令策略（`app/security/commands.py`）**：无 shell 解释；默认拒绝未知命令；只读白名单 / 受控写入 / 危险命令高风险；管道、重定向、命令替换直接拒绝；环境变量白名单透传。
- **工具级审批**：高风险创建 `approvals` + 挂起 `tool_calls`，**批准前无副作用**；15 分钟过期、一次性消费、TOCTOU 重校验；工具中心可批准 / 拒绝，批准后执行从断点继续。
- **方案执行器**：任务方案批准后自动按依赖序执行步骤；模型只产出工具提案，网关决定是否执行；无工具权限的步骤明确跳过。进度写 `task.result.execution`，任务面板展示步骤与工具调用。
- **工具中心界面**：工具目录 / 风险徽标 / 权限类别（`读取文件` / `写入文件` / `终端命令` / `读取网络` / `MCP 外部工具` 可用，浏览器操作标规划中）、审批单、调用审计、命令策略摘要、工作区沙箱说明。
- **MCP 管理（`backend/app/mcp/` + `apps/desktop/src/views/McpView.tsx`）**：添加 / 编辑 / 启停 / 删除 MCP 服务器（stdio 命令 + 参数 + 环境变量，或 Streamable HTTP 端点）；「测试连接」真实握手（initialize → tools/list → resources/list）并缓存工具与资源目录；工具可填 JSON 参数试运行，统一经 `mcp_call` 高风险审批执行；环境变量值只存系统凭据库（数据库与导出只留变量名）；stdio 子进程环境变量白名单透传、stderr 仅用于错误诊断、关闭即回收进程。

## v0.4.0 · 多模型讨论模式 + 供应商管理中心（升级新增）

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

## 阶段三 · 多智能体（v0.3.0）

- **复杂任务编排（`backend/app/orchestration/`）**：LangGraph 状态图 `analyze → (simple) verdict` / `(complex) round_1 → round_2 [→ round_3] → verdict`；`AsyncSqliteSaver` 检查点持久化到 `<数据目录>/checkpoints.sqlite`（`thread_id = <task_id>:r<revision>`）；runner 在后台 asyncio 任务中执行，支持暂停 / 继续 / 取消与进程重启后把中断任务标记为 `failed`。
- **六席预置智能体（`backend/app/agents/`）**：`supervisor`（总指挥，不参与讨论）/ `researcher` / `planner` / `analyst` / `executor`（阶段四执行席位）/ `reviewer`；首次启动幂等写入 `agents` 表（`builtin=true`），含职责、系统提示词、工具白名单（`read_files` / `write_files` / `run_terminal` / `network`）。总指挥在讨论室候选席位（研究员 / 策划师 / 分析师 / 审核员）中挑选最多 3 席参与。
- **AI 讨论室**：默认 3 席 × 2 轮（候选 4 席），每轮依次发言：`R1 独立分析 → R2 交叉质询（引用并批评其他席位观点）→ [R3 收敛表态]`；每条发言以 `role=agent`、`agent_id`、`content_type=round_label` 落库到任务会话 `messages` 表，界面按席位气泡回放。总指挥 `verdict` 综合全部发言与未决分歧产出结构化方案。
- **护栏（后端强制）**：`token_budget`（默认 24000，可在 `POST /tasks` 覆盖，范围 200–200000）、`timeout_seconds`（默认 240s）、`max_rounds`（默认 2，硬上限 3）、`max_seats=3`；预算 / 超时 / 轮次触顶时停止继续调用模型，并**确定性降级**（`synthesize_plan` 由讨论内容拼出方案，标记 `degraded=true` 与 `stop_reason`，不伪造模型结论）。
- **结构化方案（`tasks.plan_json`）**：目标、摘要、有序步骤（`id / title / detail / owner / depends_on / tools / estimated_tokens / risk`，最多 10 步）、交付物、风险、所需权限（`read_files / write_files / run_terminal / network / delete / install / network_publish / system_config` 枚举过滤）、未决分歧、`revision / degraded / stop_reason / cost`。模型输出只是提案：`RawPlan` 全字段宽松接收 + `extra="ignore"`，`normalize_plan` 逐字段收紧长度 / 枚举；伪造的 `approved: true` 或 `status` 一律丢弃（单测 `test_agent_output_cannot_self_approve` 固定）。
- **人工审批门**：方案就绪后任务停在 `awaiting_approval`，创建 `approvals(status=pending, action=plan.approve, risk_level=方案最高步骤风险, requested_by=supervisor)`；`POST /api/v1/tasks/{id}/approve` 只接受 `approve / reject / rework`，且要求任务处于待审批、审批单 `pending`（否则 409）。`approve` → 任务与审批单均 `approved`（`decided_by=user`），**阶段四起自动进入工具执行**；`reject` → `rejected`；`rework` 必须填写修改意见 → 旧审批单 `expired`，`revision+1`，以新 `thread_id` 重新进入队列，把用户意见注入总指挥分析。
- **任务事件流**：`task_events` 表记录 `seq / type / payload`；`GET /api/v1/tasks/{id}/events` SSE（`after` 查询参数或 `Last-Event-ID` 续传，`seq` 任务内从 1 严格递增）；事件流在 `awaiting_approval / approved / rejected / cancelled / failed` 后自然结束，`rework` 后前端自动重新订阅续传。事件类型覆盖 `task.created / analysis.started / supervisor.decision / usage.updated / round.started / agent.thinking / agent.spoke / round.completed / budget.exceeded / timeout.reached / verdict.started / plan.ready / task.paused / task.resumed / task.cancelled / task.failed / task.approved / task.rejected / task.rework`。
- **前端讨论室与审批**：对话视图支持「对话 / 任务」模式切换（启动台快速提问框与空对话输入区都可切到「任务 · 多智能体」）；任务会话下右侧面板变为讨论室（`TaskPanel`）：总指挥决策、席位状态（思考中 / 已发言 R{n} / 等待发言 / 已暂停）、护栏用量条、事件日志、方案卡片、审批门（批准方案 / 重新讨论 / 拒绝方案）；对话区以席位气泡渲染发言并显示「正在思考的席位」；任务会话输入区显示任务状态条（状态徽标、「返回启动台」）。**智能体团队**页面（`AgentsView`）展示六席职责、工具白名单与系统提示词。系统设置新增 `DISCUSSION GUARDRAILS` 只读区块。

## 阶段一 + 阶段二（已稳定，全部回归通过）

- **模型中心**：四种服务类型（OpenAI、Anthropic、OpenAI 兼容如 DeepSeek、本地 Ollama）；快速模板；增删改查、启用 / 停用、设为默认、备用模型；**连接测试**（未保存配置可先测；已保存服务可测；结果写入 `last_test_status`，不落库任何 Key）。SSRF 基线：Base URL 仅允许 `http(s)`、拒绝内嵌凭据、拒绝 3xx 重定向。
- **系统凭据库**：API Key 经 `keyring` 存入 Windows Credential Manager（macOS Keychain / Linux Secret Service 同理），条目名 `AURA-AI` / `provider:<id>`；数据库只存引用名 `api_key_ref`；接口只返回掩码（如 `sk-…1234`）；凭据库不可用时直接报错（HTTP 503），**绝不降级为明文**；页面、响应、SQLite（含 WAL）与日志中均不出现明文 Key（自检逐项断言）。
- **统一模型适配层**（`backend/app/models/`）：`stream_chat(target, turns)` 同一套 `StreamChunk(delta | usage | done)` 事件；OpenAI 兼容 SSE（`stream_options.include_usage`）、Anthropic Messages SSE、Ollama `/api/chat` NDJSON 三种协议；超时、取消、HTTP 状态与网络错误统一映射为中文 `ModelError`（不泄漏密钥与响应体）。讨论室与方案生成阶段同样走这一适配层。
- **流式对话**：SSE 协议（`id` + 紧凑 JSON 事件 `start / delta / usage / done / error`）；`fetch` + `ReadableStream` 逐块解析；**停止生成**（中止请求，服务端用 `asyncio.shield` 保存已生成的部分回复）；**重新生成**（删除旧回复并只带历史消息重试）；服务端异常或鉴权失败时保留用户消息，可直接重试。
- **对话界面**：自写零依赖 Markdown 渲染器（标题、列表、引用、表格、分隔线、行内代码、粗体、http(s) 链接、代码块带语言标签与**一键复制**），流式输出时未闭合代码围栏也能正常渲染；Token 用量与操作行；会话内搜索（高亮计数并过滤消息）；重命名；删除（含级联确认）；模型切换下拉（默认 + 备用模型）。
- **最近对话 / 启动台**：顶部「快速提问」直接开启新对话或发起多智能体任务（Enter 发送）；未配置模型时引导去模型中心；会话列表支持搜索、置顶、删除，多智能体任务会话带「多智能体任务」徽标、多模型讨论会话带「多模型讨论」徽标（`Swords` 图标）；列表预览会抹掉讨论发言里的 Markdown 记号（`_preview_text`）；空态展示六阶段路线图与本机运行信息（含凭据库后端、讨论室默认护栏）。
- **桌面端壳层**：React 19 + TypeScript + Vite 8 + Tailwind CSS 4，深色 / 浅色双主题；可折叠左侧导航（12 个模块 + 新建对话，v0.4.0 新增「模型讨论室」）、中央工作区、右侧任务面板（讨论模式下隐藏）；后端离线时显示横幅并在恢复后自动重连（2.5s 轮询 → 在线后 15s 心跳）。版本号由后端 `/system/status` 下发，侧栏与实际版本一致（`v0.6.0`）。
- **本地后端**：Python 3.13 + FastAPI，所有 `/api/*` 强制 Bearer 令牌；CORS 白名单；写请求仅接受 `application/json`；SQLite（WAL）+ SQLAlchemy 2 + Alembic（13 张表，迁移与模型零漂移）；**启动时切换 WAL 并持有常驻连接**，避免 SQLite「最后连接关闭删除 WAL 文件」后的并发首开竞态导致连接只读。
- **Tauri 2 桌面壳**：`apps/desktop/src-tauri/` 已写好完整工程（令牌生成、随机端口、sidecar 拉起、IPC 交付运行时信息、退出时终止后端、最小 capability、CSP）。**本机没有 Rust 工具链，尚未在本机编译 `.exe/.msi`**，需要在具备 Rust + VS Build Tools 的环境构建（见[项目首页](../README.md)）。

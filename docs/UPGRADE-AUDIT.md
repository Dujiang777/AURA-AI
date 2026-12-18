# AURA AI 升级审查报告（双模式：智能体协作 + 多模型讨论）

> 审查日期：2026-12-18　审查对象：`AURA-AI` v0.3.0（阶段一～三已完成）
> 结论：**在现有项目上增量升级，不重建、不删除已有功能**。

## 1. 现有项目事实清单

| 维度 | 现状 | 结论 |
| --- | --- | --- |
| 形态 | **Tauri 2 桌面壳 + React 19/Vite 前端 + Python FastAPI Sidecar**（`apps/desktop/src-tauri/`、`scripts/build-sidecar.ps1` 已存在） | 已是桌面项目，不是纯网页；沿用现有 Tauri 工程 |
| 是否已能出 Windows 安装包 | 工程配置齐备（`bundle.targets = nsis + msi`、图标、sidecar 声明、CSP），但**本机无 Rust/MSVC 工具链，尚未实际编译出 exe/msi** | 需在具备工具链的环境构建；本轮升级版本号并核对配置，不伪造安装包 |
| 前端 | 11 个视图模块（启动台/最近对话、计划中模块页、模型中心、智能体团队、系统设置、ChatView 内含任务模式）+ 右侧面板 + 顶栏 + 侧栏；深/浅双主题、自写 Markdown 渲染器 | 保留，新增「模型讨论室」视图与顶部模式切换 |
| 后端技术栈 | FastAPI 0.168 / SQLAlchemy 2.1 async / Alembic / aiosqlite / httpx / keyring / LangGraph 1.3.4 + checkpoints.sqlite | 保留；讨论引擎直接基于统一适配层与独立事件表实现（不用 LangGraph 承载多模型并行） |
| 模型中心 | `model_providers` 表（name/kind/base_url/default_model/fallback_models/api_key_ref/enabled/is_default）；`kind ∈ openai / anthropic / openai_compatible / ollama`；API Key 只存系统凭据库引用 `provider:<id>`，响应只给 `has_key` + 掩码；有连通性测试 | 可用但**缺**：厂商预置（Gemini/智谱/千问/月之暗面等）、模型目录与动态拉取、费用信息、能力标记、Gemini 协议适配 |
| 模型适配层 | `stream_chat(target, turns)` 统一流式事件（delta/usage/done）；错误统一映射 `ModelError`；超时、取消由调用方控制；**不支持工具调用**（未实现，须如实标记） | 保留接口，新增 Gemini 适配器与远端模型列表；能力标记为"不支持工具调用/结构化输出由提示词+JSON 解析实现" |
| 智能体协作（阶段三） | 六席预置（supervisor/researcher/planner/analyst/executor/reviewer）；LangGraph 图 `analyze → round_1..3 → verdict`；任务级审批门（approve/reject/rework）；暂停/继续/取消；SSE 事件 `task_events(seq)`；注入防护 `normalize_plan`；单进程运行器，重启标 failed | **完整保留**，作为「智能体协作模式」 |
| 会话与消息 | `conversations(mode: chat｜task)` + `messages`；任务会话发言以 `role=agent` 落库；列表预览 `_preview_text` 去 Markdown | 新增 `mode=debate`，复用会话历史 |
| 安全基线 | 全 `/api/*` Bearer 令牌（恒定时间）；仅回环监听；写请求仅 JSON；CORS 白名单；路径沙箱；风险分级；输出不注入 HTML；凭据库不可用时拒绝明文降级 | 保留；讨论模式新增：模型间只交换任务所需公开内容、模型输出仅作为内容落库、结论字段白名单归一化、预算/轮数/超时/费用护栏 |
| 数据库 | 13 张表（alembic `0001`），`compare_metadata` 零漂移测试守护 | 新增 `0002` 迁移（只加表 / 只加可空列），不破坏已有数据 |
| 测试 | pytest 116 passed / 3 skipped；真实浏览器自检 77 项（真实 DeepSeek） | 新增 `tests/test_debate.py` 覆盖讨论引擎、护栏、故障隔离、重试、注入；自检追加讨论模式断言（若环境允许） |

## 2. 升级方案（对应任务书四个目标）

### 2.1 双模式
- 顶部模式切换：`智能体协作` / `多模型讨论`，切换只换工作区视图，**不清空当前会话/任务**（会话与任务状态仍由后端持有，切回即恢复）。
- 左侧导航新增「模型讨论室」，独立视图 `DebateView`。
- 两模式共享：供应商与 Key、数据库、会话、设置、安全中间件；各自独立的执行引擎与事件表（`tasks/task_events` vs `debates/debate_events`）。

### 2.2 多模型讨论引擎（`app/debate/`）
- 阶段：`independent`（独立分析，模型间不可见）→ `cross_review`（交叉阅读 + 结构化不同意见）→ `revise`（按意见修改，记录接受/拒绝与修改前后）→ `review`（评审模型产出综合结论）；`rounds` 可配（默认 1、上限 3），第 2 轮起重复 cross_review→revise。
- 不同意意见五分类：`factual_error / logical_error / technical_disagreement / preference / acceptable_alternative`（允许为空，不强制互怼，归一化白名单）。
- 评审模型：可指定参与模型或默认第一位；最终结论含 consensus / disagreements（含各方立场与原因）/ tradeoffs / risks / recommendation / tasks；解析失败或护栏触发时走**确定性降级结论**（`degraded=true`），不冒充模型输出。
- 护栏：`rounds ≤ 3`、`token_budget`、`timeout_seconds`、`cost_budget`（按各供应商独立单价估算），触顶即停止新调用；支持暂停/继续/取消/提前结束；单模型失败只标记该参与者 `failed`，其余继续；全部失败才 `failed`。
- 参与者操作：`retry`（当前阶段内重跑失败模型）、`remove`（移出后续讨论）。
- 单模型：跳过 cross_review/revise，直接独立分析 → 自行评审收尾，不报错。

### 2.3 数据模型（迁移 `0002`）
新增：`models`（模型目录/能力/价格）、`model_credentials`（凭据引用行，无明文）；`model_providers` 增加可空列 `vendor`、`pricing`；
`debate_sessions / debate_participants / debate_rounds / debate_messages / debate_opinions / debate_revisions / debate_conclusions / debate_events`。
`debate_sessions.conversation_id` 关联 `conversations`（`mode=debate`），会话列表可回看。

### 2.4 实时状态（前端 + SSE）
- 后端事件：`debate.created / round.started / stage.started / participant.status / participant.delta / message.created / opinion.created / revision.created / participant.failed / participant.retried / participant.removed / stage.completed / usage.updated / debate.paused / debate.resumed / conclusion.ready / debate.completed / debate.cancelled / debate.failed`，`seq` 单调递增，`?after=` 续传。
- 前端 `DebateView`：右侧模型卡片（供应商/模型/轮次/阶段/状态/流式摘要/意见数/Token/耗时/费用/错误），左侧时间线（各阶段公开输出、意见关系、修改前后对比、最终结论），顶部轮次/模型数/费用与暂停/继续/取消/提前结束。
- 所有状态来自后端真实调用事件（`participant.delta` 由流式 chunk 节流产生），不使用前端定时动画伪造。

### 2.5 供应商管理中心升级
- `kind` 增加 `gemini` 协议（`GeminiAdapter`）；`vendor` 预置：OpenAI / Anthropic / Google Gemini / DeepSeek / 智谱 AI / 通义千问 / 月之暗面 / Ollama / OpenAI 兼容 / 自定义。
- 模型目录：默认模型与备用模型自动入 `models` 表，支持手动添加、从供应商远端拉取（`/models`、`/api/tags`、Anthropic list、Gemini models）、测试响应、删除；费用（每百万 token 输入/输出 + 币种）按供应商独立配置与统计。
- `ModelCredential`：凭据库引用行（`ref` + 掩码 hint），随 Key 增删同步；明文只进系统凭据库。

### 2.6 明确不做 / 本轮未完成（如实记录）
- Tauri 安装包（NSIS/MSI）本机无法编译；仅核对配置、升级版本号并给出构建步骤。
- 工具调用、MCP、Tool Gateway 仍属路线图阶段四，本轮不实现；适配层能力标记为 `tools: false`。
- 讨论模式不执行任何工具/命令/文件写入；结论只是方案。
- 跨厂商真实并行讨论受限于本机仅有一家可用 Key：真实链路用 DeepSeek 验证，多厂商流程由 FakeLLM 单测覆盖；需用户补充其他厂商 Key 后做真实跨厂商验收。

## 3. 实施顺序
1. 数据层（模型列 + 新表 + 迁移 0002）
2. 适配层（Gemini、模型列表）与供应商中心接口
3. 讨论引擎 + 事件 + 路由 + 启动恢复
4. 前端：模式切换 / 讨论室 / 模型卡片 / 时间线 / 结论 / 模型中心厂商与费用
5. 测试（pytest + 构建 + 真实 DeepSeek 冒烟）
6. 文档与截图归档

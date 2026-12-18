# AURA AI 阶段三测试报告

- 测试日期：2026-12-18
- 被测版本：v0.3.0 · 阶段三「多智能体」
- 测试环境：Windows（win32），Python 3.13.14，Node 22.23.4，Chrome（本机安装），Playwright（`playwright-core` 驱动本机 Chrome，headless）；系统凭据库为真实 Windows Credential Manager（`WinVaultKeyring`）
- 真实模型：DeepSeek `deepseek-chat`（OpenAI 兼容协议，经沙箱注入的 `DEEPSEEK_API_KEY` 与 `LLM_BASE_URL`，测试产物中不出现明文 Key）
- 测试原则：真实运行、不 mock 核心链路、不造假数据；未执行的项目如实标注为「未执行」

## 1. 结果总览

| 套件 | 命令 | 结果 |
| --- | --- | --- |
| 后端测试 | `backend/.venv/Scripts/python.exe -m pytest -q` | **116 passed, 3 skipped, 1 warning**（收集 119 项，29.17s） |
| 前端类型检查 | `tsc --noEmit`（`npm run build` 前半段） | **通过**（strict + noUnusedLocals + noUnusedParameters） |
| 前端生产构建 | `vite build` | **通过**（806ms，2248 modules；JS 354.26 kB / gzip 106.64 kB，CSS 32.33 kB / gzip 7.52 kB，`index.html` 0.53 kB） |
| 桌面端端到端自检 | `node scripts/selftest.mjs` | **77 / 77 通过**（约 85–100s，日志 `.selftest/stage3-77pass.log`，exit 0，19 张截图） |
| 真实 DeepSeek 联调 | 自检内：模型测试连接、对话（阶段二回归）、多智能体任务（总指挥 → 3 席 × 2 轮 → 方案 → 审批） | **全部通过**（回复内容、Token 用量、讨论发言、方案字段、审批单与事件 seq 均已核对，见第 3、4 节） |
| Tauri 壳编译 | `cargo build` / `npm run tauri build` | **未执行**：本机无 Rust / MSVC（环境限制） |

## 2. 后端测试明细（pytest，119 项收集 / 116 通过 / 3 跳过）

| 文件 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `tests/test_security.py` | `/healthz` 仅返回 ok；无令牌 / 错误令牌 401；有效令牌 200 且响应不含令牌；陌生 Origin 无 ACAO；Tauri 与开发来源放行；预检请求；写请求非 JSON → 415；`X-AURA-Token` 备用头可用 | 9 |
| `tests/test_config.py` | 默认只监听回环；拒绝 `0.0.0.0` / `::` / 局域网地址；显式 `allow_external_bind` 才放行；拒绝 `*` CORS；令牌生成 64 位 hex 并持久化（POSIX 权限 0600）；恒定时间比较；环境变量令牌优先于文件 | 9 |
| `tests/test_paths.py` | 正常相对路径解析；`../` 穿越；绝对路径；空 / `.`；`:` 备用数据流；符号链接目录 / 文件 / 根（本机 skip）；Windows junction（本机 skip）；扩展名白名单；风险分级与 `requires_human_approval` | 18（3 skip） |
| `tests/test_db.py` | `migrate` 建 13 表；`compare_metadata` 与模型零差异；迁移幂等；`/system/status` 数据库健康（`features` 中 `skeleton` / `chat` / `models` / `roundtable` 为 ready）；`/system/features`；`init_database` 保持 WAL 且 12 会话并发写不出现只读错误 | 6 |
| `tests/test_credentials.py` | `make_ref` 不含密钥；写入 / 读取 / 删除往返；拒绝空密钥；掩码规则（前 3 + … + 后 4，长度 ≤ 8 为 `••••`）；后端名与可用性；凭据库异常直接抛出、**绝不降级明文** | 6 |
| `tests/test_adapters.py` | 三种协议流式解析（OpenAI 兼容 SSE、OpenAI、Anthropic Messages SSE、Ollama NDJSON）；HTTP 401 归一化为 `invalid_api_key` 且错误信息不含 Key；各 HTTP 状态码映射；流中途出错保留已收到的部分增量；超时与连接失败的传输层错误映射；未知 `kind`；`normalize_base_url`；`test_connection` 成功与空回复；`build_http_client` 禁止重定向 | 17 |
| `tests/test_providers.py` | 凭据只进凭据库（库中仅 `api_key_ref`，接口仅掩码）；默认与启停规则；轮换与清除 Key；删除清理凭据并提升默认；已保存测试与未保存测试；测试端点临时覆盖不落库；凭据库不可用 → 503 等 | 15 |
| `tests/test_conversations.py` | 创建需可用服务与 Key；列表 / 搜索 / 置顶；发送消息 SSE 流式并落库；多轮历史与标题；流中途出错保存部分回复；重新生成替换旧回复且请求不重复旧回复；缺 Key / 服务停用阻止流式；切换模型按新模型请求等 | 16 |
| `tests/test_tasks.py`（阶段三新增） | 见下表 | **23** |

**跳过项说明**：`tests/test_paths.py` 中 3 个用例需要创建符号链接 / junction，当前 Windows 会话未授予相应权限，pytest 标记为 skip；路径沙箱中的 `is_symlink()` 与 `is_junction()` 检查本身存在，待具备权限的环境或阶段六在 CI 中启用。

**测试隔离**：凭据测试使用 `tests/conftest.py` 的 `MemoryKeyring`，不污染真实 Windows 凭据库；模型协议与任务编排测试用 `FakeLLM`（`httpx.MockTransport`，脚本式队列，可按步骤设置 `delay`、错误状态与中途错误）不发起真实出站请求；每个用例使用 `tmp_path` 数据目录（含独立的 `checkpoints.sqlite`）；自检脚本使用独立临时数据目录 `.selftest/data`，但**凭据库使用真实 Windows Credential Manager**，并在结束时删除创建的条目。

**警告（不影响功能）**：
- `StarletteDeprecationWarning`：`httpx` 被 `starlette.testclient` 使用，当前版本可用，暂不更换。
- `PytestUnhandledThreadExceptionWarning`：junction 用例（被 skip 前）子进程输出以 GBK 解码引发的线程警告。

### 2.1 `tests/test_tasks.py` 用例清单（23 项）

| # | 用例 | 验证点 |
| --- | --- | --- |
| 1 | `test_builtin_agents_seeded_idempotently` | 六席预置幂等写入 `agents` 表（重复 seed 不新增、不重复） |
| 2 | `test_create_task_validation` | 空目标 / 超长目标 / 越界 `max_rounds` 等参数校验 |
| 3 | `test_create_task_requires_existing_conversation` | 指定不存在的会话 → 404 |
| 4 | `test_simple_task_skips_discussion` | 简单任务不建讨论室、不落 `role=agent` 消息，只 2 次模型调用（analyze + 直出方案） |
| 5 | `test_simple_task_plan_normalization` | 方案字段归一化：长度 / 条数裁剪、非法字段回落、兜底步骤 |
| 6 | `test_plan_owner_dependency_and_permission_filter` | `owner` / `risk` 非法回落、`depends_on` 只保留合法 id、权限枚举白名单过滤、伪造字段丢弃 |
| 7 | `test_complex_task_runs_discussion_rounds` | 复杂任务 2 轮 × 3 席：8 次调用、6 条 `agent` 消息落库（`agent.r0` ×3 + `agent.r1` ×3）、交叉质询 prompt 引用其他席位观点、`agent.spoke.message_id` 对账、事件类型计数与 seq 1..N 连续、`plan.ready` 收尾 |
| 8 | `test_round_three_when_enabled` | `max_rounds=3` 时三轮 9 条发言、11 次调用 |
| 9 | `test_token_budget_exceeded_stops_model_calls` | 预算在调用前耗尽 → 不再调用模型，降级方案 `stop_reason="token_budget"` |
| 10 | `test_token_budget_mid_round_keeps_completed_speeches` | 一轮中途触顶：保留已完成发言，不丢已落库内容 |
| 11 | `test_timeout_guard_synthesizes_degraded_plan` | 超时护栏 → 中止进行中的调用（慢响应被 cancel）、发 `timeout.reached`、降级方案 `stop_reason="timeout"` |
| 12 | `test_model_error_during_discussion_fails_task` | 讨论中模型报错 → 任务 `failed`（带错误码 / 消息），事件流仍可读 |
| 13 | `test_approve_task_and_state_conflicts` | 批准落库 `approved / approved / decided_by="user"`；重复审批 / 非待审批状态 → 409 |
| 14 | `test_reject_task` | 拒绝落库 `rejected`，审批单 `rejected` |
| 15 | `test_rework_requires_note_and_starts_new_revision` | `rework` 无 `note` → 400；成功后旧审批单 `expired`、`revision=2`、新 `thread_id` 重新讨论并产出第 2 版方案 |
| 16 | `test_agent_output_cannot_self_approve` | 注入样本（伪造 `status=approved` / `approved=true` / `approval` 对象）：任务仍 `awaiting_approval`、审批单 `pending`、方案不含状态字段；无令牌审批 → 401 |
| 17 | `test_task_in_existing_conversation_and_duplicate_rejected` | 在已有会话发起任务：会话变 `mode=task`、标题与用户消息写入；同会话重复发起 → 409 |
| 18 | `test_pause_resume_and_cancel` | 暂停 → 任务 `paused` 且不再调用模型；继续 → 恢复运行至待审批；取消非终态任务；非法状态操作 409 |
| 19 | `test_cancel_running_task_stops_model_calls` | 取消运行中任务 → 进行中的模型调用被中止，不再发起后续调用，任务 `cancelled` |
| 20 | `test_events_stream_supports_after_and_last_event_id` | SSE `id` 行与 `seq` 一致；`after` 续传；`Last-Event-ID` 头优先于 `after`；无令牌 401；不存在任务 404 |
| 21 | `test_conversation_preview_strips_markdown` | 会话列表预览去掉粗体 / 标题 / 列表 / 代码围栏 / 链接 URL，长度 ≤ 140 |
| 22 | `test_extract_json_object_tolerates_raw_newlines_and_fences` | 容忍围栏、前后说明、字符串内裸换行、尾随逗号；截断 / 非 JSON 返回 None |
| 23 | `test_verdict_retry_recovers_from_truncated_output` | 裁决首次输出被截断时同一轮重试成功：9 次调用、`degraded=false`、重试请求带上次截断输出与「不是合法 JSON」提示、事件仍以 `plan.ready` 收尾 |

## 3. 真实 DeepSeek 联调摘要（通过那一次运行 `.selftest/stage3-77pass.log`）

| 项 | 实测数据 | 来源 |
| --- | --- | --- |
| 未保存配置测试连接 | `ok: true` · 718 ms · `deepseek-chat` · 回复 `ok` | 自检第 16 项 |
| 已保存服务测试连接 | `ok: true` · 846 ms · `deepseek-chat` · 回复 `ok` | 自检第 21 项 |
| 首轮问答落库 Token | `token ↑29 ↓42`（与上游返回的 `prompt_tokens / completion_tokens` 一致） | 自检第 29 项 |
| 多轮 / 重新生成 / 停止生成 | 4 条消息；旧回复 `842721…` → 新回复 `c1d1ce…`（请求只带历史）；停止后保存部分回复 45 字 | 自检第 32–38 项 |
| 总指挥判定 | `complexity=complex`，3 席 `["researcher","planner","analyst"]`，2 轮，`provider=DeepSeek / deepseek-chat` | 自检第 64 项 |
| 讨论耗时与用量 | 约 27–35 秒完成到 `awaiting_approval`；**8 次模型调用**（analyze 1 + 发言 6 + 裁决 1）；**9513 / 24000 tokens**（prompt 6483 + completion 3030） | 自检第 64、68 项 |
| 讨论发言 | 6 条（独立分析 3 + 交叉质询 3），`content_type=agent.r0 / agent.r1`、`agent_id` 非空，落库消息 `↓ 2100 tokens`，会话 `mode=task` | 自检第 65 项 |
| 结构化方案 | **5 步 · 交付物 5 · 风险 5 · 未决分歧 4**；所需权限含 `read_files / write_files / run_terminal`；`degraded=false` | 自检第 67、68 项 |
| 审批门 | 审批单 `681440f2…`（不同运行 id 不同）`action=plan.approve`、`risk_level=high`、`requested_by=supervisor`、`status=pending`、`decided_by=""`；批准后任务与审批单均 `approved`、`decided_by=user`、`decided_at=1797572812761` | 自检第 69、71 项 |
| 事件流 | **30 条事件，seq 1..30 连续**，必须包含 `task.created, analysis.started, supervisor.decision, round.started, agent.thinking, agent.spoke, round.completed, usage.updated, verdict.started, plan.ready, task.approved` | 自检第 72 项 |
| 任务标题 / 列表 | 任务会话标题自动取目标前 24 字「为一个本地优先的团队知识库桌面应用做完整落地方案…」；最近对话卡片带「多智能体任务」徽标，预览为去 Markdown 后的纯文本 | 自检第 74、75 项 |

> 不同次运行的 Token 数、耗时、方案步数与模型措辞会有波动（已实测到的正常范围：8–9 次调用、约 9.5k–16.2k tokens、5–6 步方案、事件 30–31 条）。`.selftest/stage3-77pass.log` 保存的是最终通过那一次的实际值。

## 4. 浏览器端到端自检（77 项，`scripts/selftest.mjs`）

流程：确认 8765 端口空闲 → 启动 Vite 预览页（构建产物）→ 验证离线态 → 脚本用独立数据目录拉起真实 FastAPI 后端（`--log-level info`，日志写入 `.selftest/backend.log`）→ 页面自动恢复在线 → 模型中心配置真实 DeepSeek → 阶段二全部对话能力回归（流式 / 代码块复制 / 多轮 / 重新生成 / 停止 / 切模型 / 搜索 / 重命名 / 置顶 / 删除 / 主题 / 刷新持久化 / 模型服务增删）→ 系统设置护栏 → 智能体团队六席 → 启动台「任务」模式发起真实复杂任务 → 讨论室实时发言与思考态 → 总指挥决策与席位 → 讨论落库与气泡渲染 → 方案卡片 → 护栏用量 → 审批门（重新讨论禁用规则 → 批准落库）→ 事件流 seq → 最近对话任务卡片 → 控制台零错误。逐项均为真实浏览器操作与 DOM / 数据库 / 凭据库断言：

| # | 断言 | 实测 detail |
| --- | --- | --- |
| 1 | 离线态显示连接失败横幅 | PASS |
| 2 | 离线态顶栏显示离线 | PASS |
| 3 | 隔离数据目录的后端已启动 | PASS |
| 4 | 离线 → 在线自动恢复（无需刷新） | 1847 ms |
| 5 | 离线阶段控制台报错仅 502 预期噪声 | 3 条 502 Bad Gateway |
| 6 | 启动台阶段三主标题与任务入口渲染 | PASS |
| 7 | 左侧导航 11 个模块入口 | nav buttons = 11 |
| 8 | 新建对话按钮可用 | PASS |
| 9 | Hero 状态 chips 含在线 / 端口 / 表数 / 模型服务数 / 延迟 | `本地服务在线 \| 127.0.0.1:8765 \| SQLite · 13 张表 \| 模型服务 · 0 个启用 \| 讨论室 · 2 轮 / 3 席 \| 18 ms` |
| 10 | 未配置模型时显示前往模型中心引导 | PASS |
| 11 | 阶段进度显示 3 / 6 已完成 | PASS |
| 12 | 路线图把阶段二与阶段三标为已完成 | PASS |
| 13 | 本机运行信息展示凭据库后端 | PASS |
| 14 | 模型中心空态与快速模板 | PASS |
| 15 | DeepSeek 模板预填名称 | PASS |
| 16 | 未保存配置可测试连接（真实模型） | 连接成功 · 718 ms · 模型 deepseek-chat · 回复：ok |
| 17 | 供应商已创建并设为默认 | PASS |
| 18 | 数据库只存凭据引用名，接口只返回掩码 | `provider:81dd9e…f444` / `sk-…df02` |
| 19 | 页面与接口响应不包含明文 API Key | PASS |
| 20 | SQLite 文件（含 WAL）中无明文 Key | `aura.db, aura.db-shm, aura.db-wal` |
| 21 | 已保存服务测试连接成功 | 连接成功 · 846 ms · 模型 deepseek-chat · 回复：ok |
| 22 | 快速提问创建会话并进入对话视图 | PASS |
| 23 | 流式生成中显示「停止生成」按钮 | PASS |
| 24 | 真实模型流式回复完成 | PASS |
| 25 | 助手回复非空且含代码块 | PASS |
| 26 | 代码块带语言标签与复制按钮 | PASS |
| 27 | 复制代码写入剪贴板 | `print("Hello, World!")` |
| 28 | 助手消息显示 Token 用量与操作 | PASS |
| 29 | 首轮问答落库（user + assistant） | token ↑29 ↓42 |
| 30 | 会话标题自动取自首条提问 | `请用两三句话介绍你自己，并给出一个 Python…` |
| 31 | 对话头部元数据完整（无 undefined） | PASS |
| 32 | 多轮对话落库 4 条消息 | PASS |
| 33 | 第二轮回复内容正确 | 多轮正常 |
| 34 | 重新生成替换旧回复并落库 | 旧 842721 → 新 c1d1ce · 多轮正常 |
| 35 | 重新生成请求只带历史消息不重复旧回复 | PASS |
| 36 | 点击停止后生成中止 | PASS |
| 37 | 停止后已生成的部分回复被保存 | 45 字 |
| 38 | 界面同步展示已保存的部分回复 | PASS |
| 39 | 会话内切换模型生效并持久化 | deepseek-reasoner |
| 40 | 可切回默认模型 | PASS |
| 41 | 会话内搜索过滤消息并显示匹配数 | 匹配 2 条，显示 2 条（用户 1 + 助手 1） |
| 42 | 对话重命名生效 | PASS |
| 43 | 返回最近对话列表并显示标题与消息数 | PASS |
| 44 | 置顶操作生效 | PASS |
| 45 | 快速提问可创建第二个会话 | PASS |
| 46 | 列表搜索按标题过滤 | PASS |
| 47 | 删除会话并级联清理（API 仅剩 1 个会话） | PASS |
| 48 | 切换浅色主题生效 | rgb(7, 8, 12) → rgb(245, 244, 240) |
| 49 | 浅色主题下历史消息完整回放 | PASS |
| 50 | 刷新后主题保持深色且会话保留 | PASS |
| 51 | 刷新后对话历史完整回放 | PASS |
| 52 | 可新增无需 API Key 的本地 Ollama 服务 | PASS |
| 53 | 删除模型服务成功 | PASS |
| 54 | 停用默认服务自动取消默认标记 | PASS |
| 55 | 重新启用后需要重新设为默认 | PASS |
| 56 | 设为默认成功 | PASS |
| 57 | 系统设置展示凭据库后端与 CORS 白名单 | PASS |
| 58 | 系统设置展示讨论室护栏（轮数 / 席位 / 预算 / 超时 / 审批门 / 注入防护） | PASS |
| 59 | 智能体团队页与接口展示六席预置智能体 | `supervisor, researcher, planner, analyst, executor, reviewer` |
| 60 | 四个讨论室候选席位与总指挥角色徽标正确 | 候选席位徽标 4 |
| 61 | 智能体卡片展示工具白名单与系统提示词折叠 | PASS |
| 62 | 启动台「任务」模式发起多智能体任务并进入讨论室视图 | PASS |
| 63 | 讨论进行中实时呈现席位发言气泡与思考态 | 讨论中已渲染 2 个气泡（截图 `17-task-discussing.png`） |
| 64 | 总指挥判定复杂任务并组建 3 席 × 2 轮讨论室 | `complex` · 3 席 · 2 轮 · `DeepSeek / deepseek-chat` |
| 65 | 讨论室完成 2 轮 × 3 席共 6 条发言并落库（独立分析 / 交叉质询） | 6 条 · ↓ 2100 tokens · `mode=task` |
| 66 | 界面以席位气泡渲染发言（席位名 + 轮次标签 + 任务模式） | 气泡 6 个 |
| 67 | 方案卡片包含步骤 / 风险 / 未决分歧 / 所需权限 / 事件日志 | 5 步 · 交付物 5 · 风险 5 · 分歧 4（截图 `18-task-plan.png`） |
| 68 | 方案未降级且用量在护栏内（预算 / 调用次数） | `degraded=false` · 9513/24000 tokens · 调用 8 次 |
| 69 | 生成 pending 审批单，任务停在等待审批且尚未自我批准 | `681440f2…` · `risk=high` · `by=supervisor` · `decided_by=""` |
| 70 | 审批前「重新讨论」按钮在未填写修改意见时禁用 | PASS |
| 71 | 审批门批准 → 任务与审批单状态落库为 approved（decided_by = user） | `approved / approved` · 决定时间 1797572812761（截图 `19-task-approved.png`） |
| 72 | 事件流覆盖分析 → 讨论 → 裁决 → 审批全链路且 seq 严格递增 | 30 条事件 · seq 1..30 · 缺失 无 |
| 73 | 审批后界面同步为已批准并展示审批意见区 | PASS |
| 74 | 最近对话列表展示多智能体任务卡片与任务模式 | 含「多智能体任务」徽标、任务标题与去 Markdown 的预览（`交叉质询（Analyst） 对 Researcher：我不同意…`） |
| 75 | 任务会话触发对话列表与标题自动生成 | `mode=task`、标题以「为一个本地优先的团队知识库桌面应用…」开头 |
| 76 | 无 pageerror | PASS |
| 77 | 在线阶段无 console error | PASS |

> 说明：通过日志共 77 行 PASS，末行 `==== 自检结果：77 / 77 通过 ====`，exit 0。第 64 项的 detail 为 `complex · cost {"tokens_used":9513,"prompt_tokens":6483,"completion_tokens":3030,"budget":24000,"model_calls":8,"max_rounds":2,"seats":["researcher","planner","analyst"],"revision":1}`，第 68 项为 `degraded=false · 9513/24000 tokens · 调用 8 次`。

**结果行**：`==== 自检结果：77 / 77 通过 ====`（`.selftest/stage3-77pass.log`，exit 0）。

### 自检截图

归档于 `docs/screenshots/`（阶段二 01–15 移至 `docs/screenshots/phase2/`，阶段一 6 张在 `phase1/`）：

| 文件 | 内容 |
| --- | --- |
| `16-agents.png` | 智能体团队页：六席卡片、角色徽标、工具白名单、系统提示词折叠 |
| `17-task-discussing.png` | 任务讨论进行中：席位气泡（独立分析 / 交叉质询）、思考态、右侧讨论室面板（总指挥决策、席位状态、用量条、事件日志） |
| `18-task-plan.png` | 方案卡片：步骤 / 负责席位 / 风险 / 依赖 / 交付物 / 未决分歧 / 所需权限 + 审批门（批准方案 / 重新讨论 / 拒绝方案） |
| `19-task-approved.png` | 批准后：任务与审批单「已批准 · 等待阶段四工具执行」、审批意见区、事件日志 |
| `phase2/01–15` | 阶段二截图（离线态、启动台、模型中心、流式对话、多轮、停止、搜索、最近对话、浅色主题、系统设置等），保留存档 |

## 5. 本轮发现并修复的缺陷

| # | 现象 | 根因 | 修复 | 回归覆盖 |
| --- | --- | --- | --- | --- |
| 1 | **讨论室开始后页面主线程卡死**（eval 超时，无报错） | `Markdown.tsx` 的模块级 `/g` 正则 `INLINE` 在 `renderInline` 递归解析 `**粗体**` 时被内层调用重置 `lastIndex=0`，外层 `while (INLINE.exec(...))` 又从 0 匹配同一个 token → 无限循环；阶段二回复不含粗体所以未暴露，讨论室发言大量使用 `**判断：**` 触发 | `INLINE_SRC` 字符串常量，每次 `renderInline` 局部 `new RegExp(INLINE_SRC, 'g')` | 自检第 63–66 项（气泡含粗体正常渲染）、77/77 通过 |
| 2 | 「重新讨论」后界面不再显示审批门 / 新讨论 | 任务事件流在 `awaiting_approval` 时已自然结束（`SSE_END_STATUSES`），rework 后没有重新订阅；且本地仍保留旧方案 / 旧审批单，短暂显示已过期版本 | `decideTask('rework')` 本地清空 `plan / approval / decision / progress`、状态置 `queued`、`streamGen++` 重新订阅并从上一次 `seq` 续传；`[taskId]` effect 只负责清零游标 | 浏览器探针实测 rework → 第 2 版 6 条新发言 + 新方案 → 批准可用；`test_rework_requires_note_and_starts_new_revision` |
| 3 | 会话列表预览出现原始 Markdown（`**交叉质询**`、`### 关键分歧`） | `conversations._summary` 直接截取最后一条消息 `content` | 新增 `_preview_text`：去代码围栏、链接 URL、标题 / 引用 / 列表记号、粗体与反引号，压缩空白后截 140 字 | `test_conversation_preview_strips_markdown`；自检第 74 项（通过日志预览为纯文本） |
| 4 | **真实自检 75/77：方案降级为 1 步（`degraded=true`）、多 1 次模型调用**（`.selftest/run-stage3-4.log`） | 总指挥裁决需要输出完整中文方案 JSON（6 步 + 多个清单），`MAX_VERDICT_TOKENS=2048` 被截断，重试 `MAX_VERDICT_RETRY_TOKENS=1600` 再次截断 → 两次 `extract_json_object` 返回 None → `invalid_plan` 确定性降级 | `MAX_VERDICT_TOKENS` → 3072、重试上限 → 2400；提示词明确 summary / title / detail / 清单的字数条数上限与「只输出紧凑合法 JSON」；重试提示要求 steps 3–4、detail ≤ 60 字；`extract_json_object` 用 `json.loads(..., strict=False)` 容忍裸换行；重跑自检 77/77 通过（第 68 项 `degraded=false`、5 步方案） | `test_extract_json_object_tolerates_raw_newlines_and_fences`、`test_verdict_retry_recovers_from_truncated_output`；真实自检第 67–68 项（若降级会明确 FAIL，不误报） |
| 5 | 侧栏版本号与实际不符（`v0.2.0` 硬编码） | `Sidebar.tsx` 写死版本字符串 | 改为 `version` prop，`App` 传 `status?.app.version`，并去掉 `ChatView` 中不再使用的 props | 浏览器探针确认显示 `v0.3.0`；自检第 9–13 项 |
| 6 | 自检脚本自身失败（`.selftest/run-stage3-1.log`、`run-stage3-2.log`） | ① 候选席位徽标把简介段落算进去（计数 5）；② 从「智能体团队」点「最近对话」后仍停在上次会话（`onNavigate` 只 setView）；③ 任务卡片定位取到置顶的阶段二会话；④ `browser.close()` 偶发挂起导致进程不退出 | ① 改为按 `article` 卡片计数；② `onNavigate('recent')` 清空当前会话 / 任务视图并刷新列表；③ 用 `hasText: '多智能体任务'` 定位卡片；④ `finally` 用 `Promise.race([browser.close(), sleep(8000)])` 兜底 | 自检 77/77 通过 |
| 7 | `ChatView` 内联回调引起重复渲染 / 重新订阅风险 | `App` 传入的 `onConversationsChanged` / `onTitleChange` 为内联函数，`useCallback` 依赖变化 → `taskView` 每次渲染新建 → 上抛 `setTaskView` 循环风险 | 通过 `conversationsChangedRef` / `titleChangeRef` / `onTaskViewRef` 读取最新回调；`onTaskView` 只在 `taskView` 变化的 effect 中上抛，卸载时上抛 null | 自检全程无页面卡顿 / 控制台错误；探针验证渲染次数正常 |

**自检运行的完整轨迹（如实记录）**：

| 日志 | 结果 | 说明 |
| --- | --- | --- |
| `run-stage3-1.log` | 失败 | 自检脚本定位竞态（#6 ①②） |
| `run-stage3-2.log` | 76 / 77 | 任务卡片定位取到置顶的阶段二会话（#6 ③） |
| `run-stage3-3.log` | **77 / 77** | Markdown 死循环修复后的首次完整通过（当时会话预览仍含 Markdown） |
| `run-stage3-4.log` | 75 / 77 | 预览去 Markdown 后重跑，暴露裁决截断降级（#4） |
| `run-stage3-5.log`（`stage3-77pass.log`） | **77 / 77** | 裁决健壮性修复后的完整通过；截图与归档采用本次 |

## 6. 未执行 / 未验证项

| 项 | 原因 | 计划 |
| --- | --- | --- |
| Tauri 壳 `cargo build`、`npm run tauri build`、NSIS / MSI 安装包 | 本机无 Rust、cargo、MSVC、NSIS、WiX | 阶段六在具备工具链的 Windows 环境执行 |
| `scripts/build-sidecar.ps1` 实际打包与 frozen 路径验证 | 依赖 PyInstaller 且最终用于 Tauri 打包 | 阶段六 |
| Anthropic / OpenAI 官方端点、Ollama 本地模型的真实多智能体任务 | 沙箱仅提供 DeepSeek 凭据；协议层由 `FakeLLM` 按官方 SSE 格式覆盖；任务编排只依赖统一 `stream_chat`，但未在真实 Anthropic / Ollama 上跑过讨论室 | 用户填入自有 Key / 安装 Ollama 后在界面发起一次任务即可验证 |
| 暂停 / 继续 / 取消 / 预算超限 / 超时降级的浏览器端到端断言 | 这些路径对时序敏感、耗时长，由 pytest（`FakeLLM` + `delay`，9 个确定性用例）覆盖；浏览器自检只覆盖主链路 | 如需界面级验证，可增加带开关的慢速自检场景 |
| `rework` 的浏览器端到端流程 | 自检只断言了「未填意见时重新讨论按钮禁用」与批准路径；rework 全流程由 pytest 与一次性浏览器探针验证（第 2 版 6 条新发言 + 6 步方案 + 批准可用） | 可在自检中增加 rework 场景（会再增加约 35 秒真实模型耗时） |
| 后端重启后任务恢复 | 设计上不自动续跑（`recover_interrupted_tasks` 置 `failed`），检查点已落盘但未做跨进程恢复界面 | 阶段五如需「恢复任务」再设计 |
| 多实例并发 / 长时间压力 | 本轮只做了单任务实测（约 27–35 秒）与 12 会话并发写；未做多任务并发压测 | 阶段五 / 六补充并发与超时矩阵 |
| 网络抓包验证页面 JS 不持有令牌 | 设计上由 Vite 代理注入 / Tauri IPC 交付 | 阶段六补充 CSP 与令牌泄漏自动化检查 |

## 7. 结论

阶段三的自动化与真实联调全部通过：后端 116 项测试通过（3 项因本机权限跳过，其中任务编排 23 项确定性覆盖讨论图、护栏、审批门、注入防护、暂停 / 继续 / 取消、事件续传与裁决容错）、前端类型检查与生产构建通过、真实浏览器 + 真实 DeepSeek + 真实 Windows 凭据库的 77 项端到端断言通过且无控制台错误；真实复杂任务在默认护栏内（3 席 × 2 轮、8 次调用、约 9.5k–16.2k / 24000 tokens、约 27–35 秒）产出 5–6 步结构化方案并经审批门落库。

期间定位并修复了两个真实缺陷：讨论室触发 Markdown 渲染器正则死循环导致页面卡死（严重）、真实运行中总指挥裁决 JSON 被输出上限截断导致方案降级（健壮性）。未完成项集中在受本机工具链 / 外部服务限制的 Tauri 编译、非 DeepSeek 厂商真实联调与部分浏览器级异常路径，均已在 README / ROADMAP 中如实标注，不以静态页面或伪造数据替代。

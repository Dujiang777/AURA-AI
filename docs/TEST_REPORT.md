# AURA AI 测试报告

## v0.8.14 · 工作台封面与快捷入口

| 验证项 | 结果 |
| --- | --- |
| 布局 | 在 1400 × 920 和 1024 × 688 下依次打开 17 个页面，主容器没有横向溢出。另检查六套主题，并在 720 至 1660 像素之间的八个窗口宽度检查工作台控件。 |
| 工作台 | [工作台回归](../scripts/test-tower-ui.cjs)覆盖三种封面、编辑器图标对齐、快捷键换位、取消、保存、刷新和恢复默认顺序。另在两个浏览器窗口检查封面、固定项同步和输入草稿保留。 |
| 原有功能 | [账户回归](../scripts/test-accounts.cjs)覆盖注册验证、重置密码、权限、MFA、虚拟通行密钥、偏好、任务和多模型讨论。邮件使用隔离适配器。 |
| 桌面程序 | 校验 NSIS 和中英文 MSI。从 NSIS 提取桌面程序和本地服务，使用独立数据目录和 WebView2 验证流光、棱镜、入口编辑、键盘操作、20 个技能、CPU 本地推理与派单、IPC 和 SSE。没有调用付费模型。 |
| 验证范围 | 本版本未签名。未在全新系统执行安装或覆盖升级。两份设计 SVG 通过 XML 解析和浏览器渲染检查，未验证 Figma 导入。 |

## v0.8.13 · 工作区图标与键盘导航

| 验证项 | 结果 |
| --- | --- |
| 页面 | 生产构建通过。1400 × 920 和 1024 × 688 两种尺寸下逐一打开 17 个页面，未捕获页面异常或主容器横向溢出。核对侧栏与模块标题标识，另检查六套主题的首页和收起侧栏时的提示。 |
| 导航 | [工作台回归](../scripts/test-tower-ui.cjs)通过。覆盖 17 个不同标识、固定后的入口顺序、方向键、悬停提示、Esc、Alt + 1、文本输入保护、技能安装与实时重连。单独验证了默认的 Alt + 1 至 4 和快速查找。 |
| 账户 | [账户回归](../scripts/test-accounts.cjs)通过。包含登录弹窗快捷键保护、MFA、虚拟通行密钥、账户权限、任务面板跨窗同步、主题和缩放。 |
| Windows x64 | 构建并校验 NSIS 和中英文 MSI。从最终 NSIS 解出程序及服务，在隔离目录用 WebView2 验证固定后快捷键与侧栏提示、主题、账户、20 个技能、CPU 本地推理和派单、IPC 与 SSE。未调用付费模型。 |
| 范围 | 桌面程序正常退出，未遗留后端进程。测试启动器的临时目录里留有 PyInstaller 缓存。未做全新系统安装或原地升级。安装包未签名。 |

## v0.8.12 · 工作台与全局导航

| 验证项 | 结果 |
| --- | --- |
| 导航与外观 | 在 1400 × 920 和 1024 × 688 下逐一打开 17 个导航页面，主容器未出现横向溢出，未捕获页面异常。另检查侧栏收起、深色外观与六套主题的首页。 |
| 首页与模型筛选 | [工作台回归](../scripts/test-tower-ui.cjs)验证固定技能中心后首页入口顺序、跳转和取消固定，检查预算、服务重启与 SSE 恢复。用一个已启用的本地模型服务验证停用筛选、名称检索、空列表及一键清除。 |
| 账户与协作 | [账户测试](../scripts/test-accounts.cjs)覆盖账户权限、MFA、虚拟通行密钥、任务面板跨窗口同步、讨论和数字员工派单。 |
| Windows x64 | NSIS 与中英文 MSI 均已构建并校验。从 NSIS 解包，在本机通过测试启动器将后端数据目录隔离。用 WebView2 验证六套主题、注册与退出、摘录、讨论编辑、CPU 本地模型派单、20 个内置技能、试用与安装、IPC、SQLite 与 SSE。没有调用付费模型。 |
| 范围 | 桌面进程正常退出，未发现后端进程残留。隔离测试目录中有一个 PyInstaller 临时目录。未执行全新系统安装、原地升级或签名验证。 |

## v0.8.11 · 团队技能与技能中心

| 验证项 | 结果 |
| --- | --- |
| 后端 | 294 项通过，3 项因 Windows 当前环境无法创建符号链接跳过。 |
| Windows | NSIS、中文和英文 MSI 构建通过。从最终 NSIS 解出原版桌面程序及后端，在本机独立测试目录中用 WebView2 验证六套主题、导航固定和取消、精选切换、试用、明确审批安装、切换用例、账户隔离、任务转交和事件流。退出后无后端残留。未做干净系统完整安装或原地升级。 |
| 其他回归 | [账户与工作台](../scripts/test-accounts.cjs)通过，涵盖账户状态、MFA、虚拟通行密钥、隔离邮件适配器、缩放、任务面板同步、讨论模式、竞技场及员工转交。 |
| 导航与主题 | 17 个页面在 1400 × 920 和 1024 × 688 下逐项打开，页面主容器无横向溢出。检查 890 至 1600 像素的 16 种窗口宽度，顶栏控件无重叠。验证固定入口、刷新保留和取消固定。 |
| 技能包 | [团队技能测试](../backend/tests/test_team_skills.py)核对 12 个新技能的 24 个用例、审查安装、禁用、调用、组合、卸载和日志。用例采用受控模型响应，验证指令、数据传递和文件生成。新增包 12 个、完整包 20 个，均可回读。 |
| 浏览器 | [工作台回归](../scripts/test-tower-ui.cjs)通过。检查示例切换、试用输入、返回筛选、安装配置、版本对比、卸载、预算和实时重连。另在 1024 × 680 至 1460 × 980 窗口和六套主题检查技能页面。 |
| 文件 | 规则 Excel 表格能分列，保留编号前导零，公式样式的内容按文本写入。不规则输出保留原文。验证了 Word 文本、Excel 内容和 PowerPoint 页面。 |
| 本地推理 | CPU 运行 SmolLM2 135M，调用 12 个新技能并串联需求说明、验收用例，未调用付费 API。短输出测试命中 10/36 项关键词，4 个表格任务延长至约 320 token 后命中 4/14，仍全部回退为单列原文。小模型验证了执行流程，无法保证中文交付质量。 |

## v0.8.10 · 从讨论和盲评到员工交付

| 验证项 | 结果 |
| --- | --- |
| 后端 | 290 项通过，3 项因 Windows 当前环境无法创建符号链接跳过。目录联接拒绝测试、迁移与 ORM 一致性测试通过。 |
| 转交与推荐 | [工作室回归](../backend/tests/test_studio.py)覆盖跨账户隔离、未揭晓拦截、席位与状态校验、重复提交只派一次、来源删除后保留已确认资料、同类评分、关键词与状态筛选。 |
| 浏览器 | [浏览器回归](../scripts/test-accounts.cjs)通过，包括[编辑资料、派单、回到来源、历史筛选和 Esc 关闭](../scripts/check-studio.cjs)。另在 1440 × 940 和 1024 × 680 检查转交弹窗。 |
| 本地推理 | 使用本机 CPU 和 SmolLM2 135M，验证讨论结论转交后可返回原讨论、竞技场回答转交后可继续派单、逐级返回及下载 Markdown。只验证执行路径，未评比内容质量，未调用付费 API。 |
| 数据迁移 | 备份 0013 预览库并升级至 0014，原有会话、消息、讨论与模型调用数不变，SQLite 完整性检查通过。 |
| Windows | NSIS 及中英文 MSI 构建通过。从 NSIS 解出程序，通过测试启动器隔离数据目录。WebView2 实测分类榜单、转交给本地模型并返回来源、账户、主题、审批、技能、IPC、SQLite 和 SSE。正常退出无后端残留。未在全新系统执行安装向导。 |
| Windows x64 EXE | 79,941,260 字节，未签名。SHA-256 为 `a71cf4c9294179298e35f054f640b47782ed466cdca89a15e9223d9698f07240`。 |

## v0.8.9 · 多模型讨论、智能路由、竞技场和数字员工

| 验证项 | 结果 |
| --- | --- |
| 后端 | 全量回归 287 项通过，3 项因当前 Windows 环境不能创建符号链接而跳过。随后新增了三席淘汰、跨账户访问两项测试，单独复跑 [test_studio.py](../backend/tests/test_studio.py) 的 10 项全部通过。 |
| 浏览器 | [桌面回归脚本](../scripts/test-accounts.cjs) 通过。覆盖主题、账户、权限、快捷查找、模板、摘录、审批与跨窗口任务面板，还覆盖 [批量对比、揭晓、员工派单、本机路由和讨论模式](../scripts/check-studio.cjs)。 |
| 本地模型 | 在隔离目录使用 CPU 运行 SmolLM2 135M 和 TinyStories 15M，完成两席盲评、评分、路由发送、员工派单和讨论补充。模型未返回有效选票，实际展示 0 票。另用可控响应校验计票、自投过滤、淘汰与定稿席切换。没有调用付费 API。 |
| 桌面运行 | 从发布 EXE 解出程序，使用测试启动器隔离后端目录。在 Windows WebView2 验证新建员工、11 种讨论模式、批量题目及未配置模型时的限制。首次启动、六套主题、账户切换、审批、IPC、SQLite 和实时连接通过。退出后无后端残留。未在全新 Windows 系统跑完安装向导。 |
| 兼容性 | 0012 预览库备份后升级到 0013。原有业务记录数量不变，SQLite 完整性检查通过。 |
| Windows x64 EXE | 79,930,542 字节，SHA-256 为 `c7b4fe1bae87b1421cb776fff11459bec7e18fee4936da0291b577d2f3b0b4af`。 |

## v0.8.8 · 工作概览与任务动态

| 验证项 | 结果 |
| --- | --- |
| 布局和主题 | 15 个导航页面分别在 1440 × 920、1024 × 680 和展开任务面板的 1280 × 760 窗口检查主内容及导航宽度，未出现横向溢出。六套主题分别验证浅色、深色和画布连续帧。小窗口可收起概览，待审批任务优先展示。 |
| 统计与访问范围 | 覆盖本地午夜、空日期、系统消息、受限项目、通过对话关联到受限项目的任务、失效会话和越界参数。检查 7 天与 30 天切换、CSV 逐行对照、日期筛选、503 后重试和搜索范围切换。 |
| 工作流回归 | 使用独立 SQLite、内存凭据库、本地模型适配器、虚拟 Passkey 和隔离邮件适配器。验证账户权限、草稿、摘录、模板、审批跳转、双窗口同步、断线恢复、技能和控制塔。没有调用付费 API。 |
| 数据升级 | Alembic 0012 新增两个时间索引。已有 0011 本地预览库升级前执行 SQLite 备份，升级后核对业务记录数和数据库完整性。 |
| 生产构建 | TypeScript、Vite 通过。拆分聊天、设置、工作空间和团队模块后，主入口约 441 kB。人为中断模型中心首次加载后，点击「重新打开」成功恢复，原工作台草稿仍在。 |
| 后端 | 279 项通过，3 项跳过。新增用例见 [test_activity.py](../backend/tests/test_activity.py)。前端回归由 [test-accounts.cjs](../scripts/test-accounts.cjs) 调用 [check-workbench.cjs](../scripts/check-workbench.cjs) 和 [check-panel-ui.cjs](../scripts/check-panel-ui.cjs)。 |
| Windows | 从最终 NSIS 安装包解出桌面程序和后端，在隔离数据目录中运行。通过 WebView2 验证向导、六套主题、工作概览、账户权限、任务审批、实时事件与退出清理。未覆盖原有安装，未在全新系统验证安装向导。 |
| 发布校验 | Windows x64 EXE 共 79,879,172 字节，SHA-256 为 `9a11a409ecd828f3a7386e686f2ba18a08875fac77ab3df53f3218f79178816d`。 |

## v0.8.7 · 动态主题

| 验证项 | 结果 |
| --- | --- |
| 连续帧 | Chrome 以 1024 × 680、110% 缩放运行，记录主画布的实际绘制次数。六套主题的生动模式在本机各绘制约 30 帧/秒，调色盘中六张预览卡片均有连续帧。帧率取决于设备与负载。 |
| 可见性与切换 | 打开主题窗口和滚出视野后，底层画布停绘。按 Esc 关闭、滚回顶部后恢复。切换静止、轻柔、生动、系统减少动态效果和恢复均通过。验证同源窗口同步及重载保持，原有草稿未丢失。 |
| 布局 | 打开任务面板，在 1440 × 920 下遍历六套主题和两种明暗模式，12 种组合的工作台和侧栏均无横向溢出。验证控制塔、技能中心、模型讨论室和模型中心的页头动画。 |
| 功能 | 账户、权限、MFA、虚拟 Passkey、提示词、摘录、任务面板、审批、技能安装和控制塔断线重连回归通过。随包后端验证本地工具事件、技能导入导出和历史恢复。未调用付费模型或发送真实邮件。 |
| 后端 | 278 项通过，当前 Windows 账户不允许创建符号链接，3 项跳过。数据库保持 0011。 |
| Windows | TypeScript 和 Tauri 构建通过，验证 NSIS 与中英文 MSI 完整性。从新版 EXE 解包，在隔离目录启动 WebView2 和随包后端。六个主题的连续帧、静止与恢复、图片离线解码、输入保留、登录、任务审批、技能及控制塔通过。退出后无残留后端。未覆盖原安装，未在全新系统执行安装向导。 |

Windows x64 EXE 的 SHA-256 为 `0a6f98b00ab21937cc736d4344ed2cd5625e9a7447adf25c6c9289d73f2c9e09`。

## v0.8.6 · 工作台主题

| 验证项 | 结果 |
| --- | --- |
| 主题与偏好 | 首次启动显示经典浅色。旧版深色及跟随系统偏好生效，未知主题回退经典。六套主题逐一切换，保留草稿，独立记忆明暗设置。用两扇同源窗口验证切换同步和刷新恢复。验证 Esc、焦点恢复、点击外部关闭和系统明暗变化。 |
| 页面布局 | 经典主题在 1024 × 680、星空主题在 1440 × 920 遍历 15 个主导航页面，主内容区均无横向溢出。另测 110% 缩放、任务侧栏和窄窗抽屉。 |
| 业务回归 | 验证切换讨论室主题后保留议题与模型，移除评审模型后恢复自动选择。技能分类筛选、安装、版本对比、卸载、控制塔预算和事件断线续传通过。账户、MFA、虚拟 Passkey、权限、提示词、摘录、对话分支及任务面板回归通过。使用本地测试环境，未调用付费模型或发送邮件。 |
| 后端 | 278 项通过，Windows 账户无创建符号链接权限，相关 3 项跳过。数据库版本保持 0011。本地预览升级前后对话、消息、讨论、模型调用和摘录数量一致。 |
| Windows | TypeScript、Tauri、NSIS 和中英文 MSI 完整性检查通过。从安装包解出程序，在隔离目录启动 WebView2 和随包后端，验证主题切换、离线图片解码、登录、审批、摘录、技能与控制塔。退出后无残留后端。另测随包后端的本地工具事件、技能导入导出和重启恢复。未覆盖用户安装，未在全新 Windows 系统执行安装向导。 |

Windows x64 EXE 的 SHA-256 为 `a836962397bde8790abd83872fd97628efa557037f5fe009cfed301d3ee1c028`。

## v0.8.5 · 工作台与外观

| 验证项 | 结果 |
| --- | --- |
| 布局 | Chrome 遍历全部 15 个主导航页面。1024 × 680 和 1440 宽窗口分别验证浅色与深色，主内容区均未出现横向溢出。打开任务面板后另测 1360 和 1440 宽窗口中的工具栏、讨论方向、模型服务与任务分区。 |
| 外观 | 四个强调色和两档间距切换通过。在同一浏览器配置中打开第二个同源窗口，确认选择同步，刷新后仍保留。1024 × 680、深色、110% 缩放下检查设置、快速查找和提示词库，弹窗均在可视区域内。 |
| 工作台 | 账户、登录验证、虚拟 Passkey、权限、提示词、摘录、查找、分支、审批及断线补拉回归通过。使用本地测试模型和隔离邮件适配器，没有请求付费模型或发出真实邮件。本地预览切换版本前后的对话、消息、讨论、模型调用和摘录数量一致。 |
| 后端 | 278 项通过。当前 Windows 账户缺少创建符号链接的权限，跳过相关的 3 项测试。此次沿用数据库版本 0011。 |
| 构建与桌面 | TypeScript、Tauri、NSIS 和中英文 MSI 检查通过。从 EXE 解包后在隔离数据目录启动 WebView2 和随包后端。验证首次启动、账户、任务审批事件、讨论编辑、技能、摘录与对话分支，退出后后端正常回收。另用随包后端验证工具事件、技能导出导入和重启恢复。未在全新 Windows 系统执行安装向导或覆盖已有安装。 |

Windows x64 EXE 的 SHA-256 为 `31ce6059b118ec4693525ffbb8de27f009ed11c43024ba81426ed73f4902a56a`。

## v0.8.4 · 任务面板实时同步

| 验证项 | 结果 |
| --- | --- |
| 后端 | 278 项通过。3 项因当前 Windows 账户不允许创建符号链接跳过。新增测试覆盖项目可见性、过期会话、审批冲突、工具拒绝、讨论轮次、工作流步骤和 203 条任务事件的分页续传。 |
| 两个窗口 | `node scripts/test-accounts.cjs` 在隔离工作区通过本机 Ollama 协议适配器生成两份方案。一个窗口离线时，另一个从讨论室打开任务面板并批准方案。重连后任务历史和面板同步，完成日志只出现一次。刷新后仍可处理另一份方案，拒绝后两个窗口的角标同步清除。没有调用付费模型。 |
| 浏览器和布局 | 提示词、摘录、引用后查找、对话分支、账户和权限回归通过。Chrome 在 1024 × 680 下检查 15 个导航页面，主内容区均无横向溢出。原预览数据的对话、消息、讨论和模型调用记录数量保持一致。 |
| Windows 桌面 | 解包 NSIS，使用临时启动器指定隔离数据目录。向测试库写入一份待审方案，WebView2 通过随包后端的事件流收到该任务。在客户端拒绝后，任务出现在「最近」中。首次启动向导、账户、摘录、技能、IPC、SQLite、SSE 和退出回收通过。未覆盖用户已安装的版本，未在全新 Windows 系统完成安装向导。 |
| 构建 | TypeScript、Tauri 构建、NSIS 和中英文 MSI 完整性检查通过。后端包内确认包含任务面板路由和迁移，未发现本地数据库、令牌或日志文件。随包后端通过控制塔事件流、技能导入导出和重启恢复测试。 |

Windows x64 EXE 的 SHA-256 为 `a9ec07c89c2261fbce37c948d4677a89d28749c5bc7f87620a86e07bd2410218`。

## v0.8.3 · 摘录库与对话分支

| 验证项 | 结果 |
| --- | --- |
| 后端和迁移 | 274 项通过，3 项因当前 Windows 账户不能创建符号链接跳过。覆盖摘录快照、重复保存、过期编辑、账户隔离、受限项目、讨论结论和分支上下文。预览数据库从 0010 迁移至 0011 前后，6 个对话、9 条消息、6 场讨论和 29 条模型调用记录的数量一致。 |
| 浏览器 | `node scripts/test-accounts.cjs` 通过。验证摘录、写备注、下载 Markdown、定位原文、引用、搜索、目录、创建分支、返回草稿和删除摘录。使用隔离邮件适配器及本机 Ollama 协议测试接口，仅主动发送时触发一次本地模型请求。 |
| 布局 | Chrome 在 1024 × 680 下检查 15 个导航页面，主内容区均无横向溢出。另用 14 条消息的样例对话检查搜索高亮、返回最新消息和分支弹窗。 |
| Windows 桌面 | 解包 NSIS，用临时启动器指定隔离数据目录，运行 WebView2 和随包后端。验证摘录备注、回到原文、从 4 条消息中的第 2 条创建分支、返回原对话、账户与权限、模板、讨论编辑器、8 个内置技能、IPC、SQLite、SSE 和退出回收。没有覆盖安装旧版，未在全新 Windows 系统完成安装向导。 |
| 发布构建 | TypeScript 检查、Tauri 构建、NSIS 与中英文 MSI 完整性检查通过。随包后端包含 0011 迁移，文件清单未发现本地数据库、令牌或日志。打包后端通过 `scripts/test-tower.py` 的鉴权事件流、工具、技能导入导出和重启恢复测试。 |

Windows x64 EXE 的 SHA-256 为 `ef938baa771e23428d7da33fe60b6da73bdc4312c2cab4ec5240f20ad87e2d17`。

## v0.8.2 · 提示词库与工作台

| 验证项 | 结果 |
| --- | --- |
| 服务端 | 271 项通过，3 项因当前 Windows 账户不允许创建符号链接跳过。覆盖迁移至 0010、模板增删改、收藏、过期会话、跨账户访问与旧版本覆盖保护。 |
| 浏览器 | `node scripts/test-accounts.cjs` 运行账户回归和提示词测试。用隔离数据库及本机 Ollama 协议测试接口，验证两处同名变量只填一次、追加与替换、选择备用模型并发送、复用原提问、任务填入、讨论字数限制、放弃编辑、删除及权限页登录入口。仅明确点击发送后产生了一次本地模型测试请求。 |
| 布局 | Chrome 在 1024 × 680 下检查 14 个导航页面，主内容区均无横向溢出。检查浅色和深色模板预览。模型中心按需加载，生产构建主脚本 480.73 kB。 |
| 安装包 | TypeScript 类型检查、Tauri 构建、NSIS 和中英文 MSI 的 7-Zip 完整性检查通过。Windows 上解包 EXE，通过临时启动器指定隔离数据目录，实际启动 WebView2 与随包后端。未在全新系统走完安装向导，未覆盖安装本机旧版。 |
| 桌面实测 | 创建访客模板、插入变量、创建管理员、切换审核策略、退出、从技能页登录、个人模板隔离、讨论编辑器、8 个内置技能、IPC、SQLite、SSE 和退出回收均通过。打包后端通过 `scripts/test-tower.py` 的事件、技能、历史恢复测试。 |

Windows x64 EXE 的 SHA-256 为 `12167c7b214002599b539186ed56f1c945ac17d290000212681933fe6d75ba71`。

## v0.8.1 · 本地账户与用户状态

| 验证项 | 结果 |
| --- | --- |
| 后端与迁移 | 268 项通过，3 项因当前 Windows 账户不能创建符号链接而跳过。验证从 0008 升级后旧账户状态、权限及既有对话保留。 |
| 账户与管理 | 运行 `node scripts/test-accounts.cjs`，验证注册审批、角色权限、强制下线、限时停用、恢复、审计、MFA、虚拟 Passkey、记住登录与退出。 |
| 邮件 | 在隔离的邮件适配器中测试邮箱验证、密码找回和验证码失效。另以真实 QQ 邮箱验证 TLS 下的 SMTP 登录，未发送真实邮件，未验证邮件投递。 |
| 构建 | TypeScript 检查与 Tauri 生产构建通过，NSIS 完整性校验和中英文 MSI 管理解包成功。检查打包后端的文件清单，未发现本地数据库、令牌、密钥或日志文件。 |
| 桌面 | 在 Windows 上解包发布版 EXE，以临时启动器重定向后端数据目录。验证初始无发件配置、首个超级管理员、切换注册审核、退出、重新登录、技能权限、讨论编辑器、IPC、SQLite、SSE 与退出回收。未覆盖安装原有版本，未在全新 Windows 系统完成安装向导。 |
| 打包后端 | `scripts/test-tower.py` 验证鉴权事件流、本地工具事件、技能审核与导入导出、重启后历史记录和事件顺序。未使用付费模型。 |

Windows x64 EXE 的 SHA-256 为 `5f27c7631ee8a7eb228189bea6ce05658e0a1a4500c5e730df8770a1da2dd261`。

## v0.8.0 · 讨论室与工作台

| 验证项 | 结果 |
| --- | --- |
| 后端 | 在 `backend` 运行 `python -m pytest -q -rs --tb=short`，263 项通过，3 项因系统不允许创建符号链接跳过。新用例覆盖四种提示策略、评审模型、无效参数、项目权限和跨页正文搜索。 |
| 讨论全流程 | 浏览器连接隔离的本地后端，使用 Ollama 协议测试接口提供固定样例。两席一轮共 7 次调用，验证了流式传输、交叉评审、修订、最终正文、剪贴板、字符超限、按阶段检索、意见与对比视图、追问和复用。没有向付费服务发请求，测试不评价真实模型生成质量。 |
| 窗口与交互 | 检查 14 个页面在 1024 × 680 的布局，修复首页装饰图溢出。验证深色讨论室、草稿恢复、前后导航、专注模式、技能收藏和列表切换。 |
| 构建 | TypeScript 类型检查和 Tauri 生产构建通过。NSIS 完整性校验通过，两个语言版本的 MSI 均能管理解包。 |
| Windows 桌面 | 解包 EXE 后通过临时启动器将随包后端的数据目录指向隔离目录，使用原始桌面和后端二进制验证向导、讨论编辑器、技能中心、IPC、SQLite、SSE 及退出回收。单测打包后端通过 `scripts/test-tower.py`。未覆盖安装正在使用的旧版，未在全新 Windows 系统走完安装向导。 |

Windows x64 EXE 大小为 74,320,066 字节。SHA-256 为 `7956274aa6370c8881be29284a63244382d91f1077022428021986459e52c7f3`。安装包未签名。

## v0.7.0 · Windows x64 与模型讨论室

本轮在 Windows 本机完成，未请求付费模型。下方早期版本记录中的工具链限制只适用于当时的测试。

| 检查项 | 结果 |
| --- | --- |
| 后端回归 | 在 `backend` 运行 `python -m pytest -q -rs`，256 项通过。当前账户无法创建符号链接，3 项跳过。 |
| 讨论流程 | 本地测试覆盖带未转义引号的交叉阅读、意见归属、方案修改、最终评审和 SSE 事件。恢复旧记录时不写入历史意见表，不重新调用模型。 |
| 浏览器 | 用已保存的讨论记录核对分项评价、历史意见及原文。用截断回复验证折叠状态，检查窄窗口和事件重放后的显示。 |
| 生成安装包 | `pwsh scripts/build-installer.ps1` 通过，产出 x64 NSIS 和中、英文 MSI。 |
| Windows 桌面 | 分别解包三份安装文件，启动其中的桌面程序，核对首次向导、8 个市场技能、Rust IPC、Python API、SQLite、实时事件流和关闭窗口后的进程及临时目录清理。 |
| 打包后端 | `backend\.venv\Scripts\python.exe scripts/test-tower.py apps/desktop/src-tauri/target/release/aura-backend.exe` 通过，覆盖本地工具事件、技能安装与导入导出、重启持久化和事件补拉。 |

产物未签名。本次只做了解包和实际运行验证，尚未在干净系统上执行安装、升级或卸载。

## v0.4.1 历史记录（双模式 + 工具执行）

- 测试日期：2026-12-18
- 被测版本：v0.4.1（阶段四：Tool Gateway、文件 / 终端工具、工具级审批、方案执行器）
- 测试环境：Windows（win32），Python 3.13.14，Node 22.23.4，Chrome（本机安装），Playwright（`playwright-core` 驱动本机 Chrome，headless）；系统凭据库为真实 Windows Credential Manager（`WinVaultKeyring`）
- 真实模型：DeepSeek `deepseek-chat` 与 `deepseek-reasoner`（OpenAI 兼容协议，经沙箱注入的 `DEEPSEEK_API_KEY` / `LLM_BASE_URL`；Key 只写入凭据库，不打印、不落盘到产物）
- 测试原则：真实运行、不伪造数据；**pytest 用 `FakeLLM`（脚本式 Responses）覆盖确定性分支，界面与端到端联调用真实 DeepSeek**；未执行的项目如实标为「未执行」，Mock 覆盖与真实验证在对照表中分开标注

## 1. 结果总览

| 套件 | 命令 | 结果 |
| --- | --- | --- |
| 后端测试 | `backend/.venv/Scripts/python.exe -m pytest -q` | **155 passed, 3 skipped, 1 warning**（含 `test_tools.py` 19 项、`test_tool_gateway_flow.py` 4 项） |
| 前端类型检查 + 生产构建 | `cd apps/desktop && npm run build`（`tsc --noEmit && vite build`） | **通过**（2251 modules；JS 455.9 kB / gzip 131.3 kB） |
| 真实多模型讨论冒烟 | `node .selftest/smoke-debate.mjs`（真实 DeepSeek 双模型，1 轮） | **成功且非降级**（7 次调用 / 23,295 tokens / ¥0.117528；8 条意见、2 份修改、完整结论；SSE 198 条事件；导出 Markdown 54,090 字节） |
| 协作模式真实浏览器端到端自检 | `node scripts/selftest.mjs` | 适配阶段四生命周期后回归（见 §3） |
| 工具中心界面截图 | `node .selftest/ui-tools.cjs` | **5 张截图**（`docs/screenshots/stage4/`），`console.error` 0 |
| 讨论室界面截图（真实后端） | `node .selftest/ui-debate.cjs` / `.selftest/ui-debate-result.cjs` | **16 张截图**（`docs/screenshots/upgrade/`），`console.error` 0 条 |
| 安装包（`cargo build` / NSIS / MSI） | `npm run tauri build` | **未执行**：本机无 Rust / MSVC（环境限制），配置与脚本已就绪 |

## 1A. 阶段四新增测试明细

| 文件 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `tests/test_tools.py` | 命令策略（元字符 / 白名单 / 危险命令 / 环境变量）、文件读写与路径穿越、删除高风险挂起、脱敏、run_command 真实执行与注入拒绝、审批生命周期 / 过期 / 一次性消费、网关批准后续跑、目录 planned 标注 | 19 |
| `tests/test_tool_gateway_flow.py` | 工具中心 API、手动 execute 高风险审批、**方案批准 → 执行器 → 网关写文件 → 审计与事件**、无工具步骤跳过 | 4 |

真实执行验证（pytest 内通过 `write_file` / `run_command` 实际写盘与启动子进程，非 Mock）：
- `write_file` / `read_file` 往返、覆盖前备份；
- `delete_file` 在批准前文件保持原样，批准后一次性执行删除；
- `run_command echo` 真实子进程输出；`echo hi; rm -rf /` 在解析阶段拒绝。

## 2. 后端测试明细（pytest，135 项收集 / 132 通过 / 3 跳过）

| 文件 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `tests/test_security.py` | `/healthz`、令牌鉴权、CORS、写请求 JSON、备用头 | 9 |
| `tests/test_config.py` | 回环监听校验、CORS 白名单、令牌生成与持久化 | 9 |
| `tests/test_paths.py` | 路径沙箱（3 项因本机无符号链接 / junction 权限跳过） | 18（3 skip） |
| `tests/test_db.py` | 迁移（23 表）与模型零漂移、幂等、WAL 常驻连接 / 并发写、`/system/status`、`/system/features` | 6 |
| `tests/test_credentials.py` | 凭据库往返、掩码、失败不降级 | 6 |
| `tests/test_adapters.py` | 四种协议流式解析（OpenAI / Anthropic / Gemini / Ollama）、错误映射、取消与超时 | 17 |
| `tests/test_providers.py` | Key 只进凭据库、默认与启停规则、轮换 / 清除、测试端点不落库 | 15 |
| `tests/test_conversations.py` | 流式对话、历史、重新生成、部分保存、模型切换 | 16 |
| `tests/test_tasks.py`（阶段三） | 多智能体任务编排、方案归一化、审批门、事件流（详见 v0.3.0 报告，未改动） | 23 |
| `tests/test_debate.py`（v0.4.0 新增） | 见 2.1 | **16** |

**跳过项说明**：`tests/test_paths.py` 3 个用例需要创建符号链接 / junction，当前 Windows 会话未授予相应权限，pytest 标记 skip。

**测试隔离**：凭据测试使用 `MemoryKeyring`，不污染真实 Windows 凭据库；模型协议、任务与讨论测试用 `FakeLLM`（`httpx.MockTransport`，脚本式队列，按 `match_model` 分派，可设 `delay` / 状态码 / 中途错误）不发起真实出站请求；每个用例使用 `tmp_path` 数据目录。

**警告（不影响功能）**：`PytestUnhandledThreadExceptionWarning`（junction 用例子进程输出 GBK 解码），`StarletteDeprecationWarning`（httpx 测试客户端）。

### 2.1 `tests/test_debate.py` 用例清单（16 项，全部使用 `FakeLLM` — 标注为 Mock）

| # | 用例 | 验证点（Mock 适配器，不触网） |
| --- | --- | --- |
| 1 | `test_vendors_catalog_remote_models_and_gemini_adapter` | 10 类厂商预置（`google → kind=gemini`、`ollama needs_key=false`）；费用 `pricing{input_per_mtok, output_per_mtok, currency}` 与能力标记（`tools=false` 显式不支持）；`model_credentials` 只存 `provider:<id>` 与掩码、库中无明文 Key；Gemini 适配器经 `:streamGenerateContent` 流式调用且 Key 在 `x-goog-api-key` 头；`/fetch-models` 动态拉取合并进目录（`remote`）；OpenAI 兼容 `data[].id`；手动添加 / 重复 409 / 删除 / 默认模型不可删 400；远端 401 → `invalid_api_key` |
| 2 | `test_two_model_full_debate_flow` | 双模型完整五阶段：7 次调用（A×4、B×3）、参与者位置 0/1、`conversation.mode=debate`；状态 `completed / done`；结论非降级、`reviewer_label=P1 · model-a`、共识 2 / 分歧 1（2 个立场）/ 推荐 / 任务 2；注入字段 `approved / status / permission / tool_calls` 被丢弃；`approvals / tasks / tool_calls` 表 0 行；消息 `seq` 连续、各阶段 `kind` 计数；事件 `seq` 1..N 且含全部关键类型、以 `debate.completed` 收尾；详情与导出不含 `KEY_A / KEY_B`；结论写入 `assistant` 消息；按 `conversation_id` 过滤；Markdown / JSON 导出内容正确 |
| 3 | `test_single_model_debate_works_without_error` | 单模型自动跳过交叉阅读与修改，无报错完成；用量与费用按单价累计（`(50/1e6*2+100/1e6*8)+(80/1e6*2+120/1e6*8)`） |
| 4 | `test_two_rounds_repeat_cross_review_and_revise` | `rounds=2`：每轮重复交叉阅读与修改，调用次数与轮次产物正确 |
| 5 | `test_participant_failure_is_isolated` | 单模型失败（401 / 错误）只标 `failed` 且记录 `error`，其余参与者 `completed`，会话仍成功 |
| 6 | `test_all_participants_fail_marks_session_failed` | 全部失败 → 会话 `failed` |
| 7 | `test_token_budget_guard_stops_calls_and_degrades` | 小 `token_budget` 触顶后不再调用模型，降级结论 `degraded=true`、`stop_reason=token_budget` |
| 8 | `test_cost_budget_guard_degrades` | `cost_budget` 触顶同理降级 |
| 9 | `test_pause_and_resume` | 参与者进入 `thinking/streaming` 后暂停 → 不再发起新调用、状态 `paused`；继续后恢复至 `completed` |
| 10 | `test_cancel_stops_further_calls` | 取消后不再有新调用，状态 `cancelled` |
| 11 | `test_finish_early_degrades_without_review_call` | 提前结束不调用评审模型，降级结论 `stop_reason=user_finished` |
| 12 | `test_retry_failed_participant_within_stage` | 失败参与者重试：当前阶段重跑并进入后续阶段（`model-b.calls == 2`） |
| 13 | `test_remove_participant_excludes_it_from_later_stages` | 移出参与者后不参与后续阶段，迟到输出被丢弃 |
| 14 | `test_create_validation_errors` | 目标为空 / 过长、参与者为空 / 超上限、轮数越界、预算越界、非启用供应商或不存在模型 → 4xx；额外字段（如 `api_key`）被忽略且不入库 |
| 15 | `test_requires_token_and_delete_removes_conversation` | 讨论接口无令牌 → 401；删除讨论同时清理会话与关联记录 |
| 16 | `test_normalize_whitelist_and_aliases` | 意见类别中文 / 别名归一（`FACTUAL` → `factual_error`）、未知值归 `technical_disagreement`、严重度 / 长度裁剪 |

## 3. 真实 DeepSeek 多模型讨论联调（`.selftest/smoke-debate.mjs`）

**参与者**：`deepseek-chat`（P1，评审模型）与 `deepseek-reasoner`（P2），同一 DeepSeek 供应商的两个独立模型参与者；1 轮；预算 32000；超时 720s；真实系统凭据库。

**三次运行记录（真实模型输出长度波动与修复）**：

| 运行 | 配置 | 结果 |
| --- | --- | --- |
| 第 1 次 | `MAX_STAGE_TOKENS` 初版（review 1800） | 完成但**降级** `review_invalid`：评审 JSON 被截断（3270 字 / completion 1721）；deepseek-reasoner 交叉评审也因截断 `parsed=false` |
| 第 2 次 | 上限调至 `{1800,2400,2200,3600}`，预算 12000 | deepseek-reasoner 因思考 token 超上限返回空响应 `empty_response`（失败隔离生效，其余继续）；同时预算触顶 → 降级 `token_budget` |
| **第 3 次（最终）** | 上限 `{3500,5200,4500,6000}`，预算 32000 | **成功、非降级**，数据见下 |

**最终一次实测数据（讨论 id `fb4a2780debb457b8d3fa6a26694bd42`，会话 `031c4e6ca47e427083180538eb156416`）**：

| 项 | 实测值 |
| --- | --- |
| 会话 | `status=completed`、`stage=done`、`error` 空；`options={rounds:1, token_budget:32000, timeout_seconds:720, cost_budget:0}` |
| 用量与费用 | **23,295 tokens**（prompt 11,472 + completion 11,823）、**7 次模型调用**、**¥0.117528**、`pricing_configured=true`、币种 CNY |
| P1 `deepseek-chat` | 4 次调用 / 12,508 tokens / ¥0.055688 / 最近耗时 19.2s；提出 4 条意见、评价 1 个模型、方案修改 v1（接受 8 条、拒绝 0 条） |
| P2 `deepseek-reasoner` | 3 次调用 / 10,787 tokens / ¥0.061840 / 最近耗时 25.8s；提出 4 条意见、评价 1 个模型、方案修改 v1 |
| 消息 | 7 条：独立分析 ×2、交叉阅读 ×2（均 `parsed=true`）、修改方案 ×2（A 结构化 JSON、B 纯文本修改稿）、最终评审 ×1（`parsed=true`） |
| 意见 | **8 条**，覆盖 4 种真实类别：`technical_disagreement` ×5、`logical_error` ×1、`factual_error` ×1（reasoner → chat：「FTS5 的 trigram 分词器无法匹配长度不足 3 个字符的查询」）、`acceptable_alternative` ×1；双向（chat → reasoner 4 条，reasoner → chat 4 条） |
| 修改记录 | **2 份**：`deepseek-chat` 接受 8 / 拒绝 0；`deepseek-reasoner` 接受 0 / 拒绝 0（本轮无针对它的意见时保持原方案，符合「不强制互怼」） |
| 最终结论 | `degraded=false`、`stop_reason=""`、评审 `P1 · deepseek-chat`；summary 349 字（开头「综合两版方案，两周 MVP 的可行边界已收敛为……」）；**共同认可 6 / 仍存分歧 3（含各立场与争议原因）/ 权衡 5 / 风险 6 / 可执行任务 6 / 推荐方案与理由**（推荐以 reasoner 细化版为执行基线，吸收 chat 的验收走查清单） |
| SSE 事件 | **198 条**：`participant.delta` 131（真实流式 chunk 节流摘要）、`participant.status` 若干、`opinion.created` 8、`opinion.updated` 8、`revision.created` 2、`message.created` 7、`usage.updated`、`conclusion.ready` 1、`debate.completed` 1；`seq` 严格递增 |
| 真实状态序列（按时间戳落库） | `thinking → streaming → reviewing → challenging → revising → completed`（由真实调用事件驱动，无前端假动画） |
| 导出 | Markdown **54,090 字节**（含「## 独立分析」「## 最终结论」等分节）；JSON 可解析回结构 |
| 对话留痕 | `conversation.mode=debate`，`messages` 角色 `user, assistant`（assistant 为综合结论） |

> 说明：这是**同供应商双模型**的真实跨模型讨论。跨厂商（OpenAI + Anthropic + Gemini 等）真实讨论需用户提供相应厂商 Key；跨厂商隔离（各自独立取 Key、Key 不出现在任何响应 / 导出 / 日志、测试断言 `KEY_A / KEY_B` 不出现）由 `test_debate.py` 的 Mock 适配器覆盖，其中 Gemini 协议路径由 `test_vendors_catalog_remote_models_and_gemini_adapter` 用 `FakeLLM` 验证请求头与流式解析。

## 4. 协作模式回归：真实浏览器端到端自检（77 / 77，v0.4.0 代码重跑）

`node scripts/selftest.mjs` 使用真实 DeepSeek、真实 Windows 凭据库、真实浏览器（隔离数据目录 `.selftest/data`），在 v0.4.0 前端 + 后端上重跑，仅适配了 4 处界面变化（导航 12 项、`4 / 7 已完成`、设置页徽标「双模式与讨论护栏生效中」、模型中心空态预置按钮与表单定位），**77 / 77 通过**（约 81s，exit 0）：

- 离线态与自动恢复（1840 ms 重连）、控制台仅 502 预期噪声。
- 启动台：主标题、**12 个导航入口**、Hero chips（`SQLite · 23 张表`、`模型服务 · 0 个启用`、`讨论室 · 2 轮 / 3 席`）、`4 / 7 已完成`、路线图中阶段二 / 三已完成。
- 模型中心：空态展示厂商预置（10 类，来自后端 `/providers/vendors`）→ 点 DeepSeek 预置预填名称 → 未保存配置真实测试连接成功 → 保存并启用 → 凭据只存凭据库（页面 / 接口 / SQLite 含 WAL 均无明文 Key）→ 已保存测试连接成功 → 新增 / 删除 Ollama 本地服务 → 停用 / 启用 / 设为默认。
- 阶段二回归：真实流式对话、Markdown 代码块与复制、多轮、重新生成、停止生成并保存部分回复、切换模型、会话内搜索、重命名、置顶 / 删除、主题切换与刷新持久化。
- 系统设置：凭据库后端与 CORS 白名单、`DISCUSSION GUARDRAILS` 护栏（含新增的 `MULTI-MODEL DEBATE` 区块不破坏原断言）。
- 智能体团队六席与四个候选席位徽标、工具白名单与系统提示词折叠。
- 真实多智能体任务：总指挥判定 `complexity=complex`、3 席 `researcher/planner/analyst`、2 轮；**8 次调用 / 9,651 tokens（prompt 6,576 + completion 3,075）**；6 条发言落库（`agent.r0 ×3 + agent.r1 ×3`，↓2,119 tokens）；方案 **6 步 / 交付物 5 / 风险 5 / 未决分歧 4**、`degraded=false`；审批单 `0478c648…` `pending / risk=high / by=supervisor`；「重新讨论」未填意见禁用；批准后任务与审批单 `approved / decided_by=user`；**30 条事件 `seq 1..30`**；最近对话带「多智能体任务」徽标；无 `pageerror`、在线阶段无 console error。
- 截图 19 张输出到 `.selftest/`，其中 `16-agents.png`、`17-task-discussing.png`、`18-task-plan.png`、`19-task-approved.png` 已刷新到 `docs/screenshots/`。

> 结论：升级未破坏原有「智能体协作模式」；两模式在同一后端、同一数据库（23 表）、同一凭据库下共存运行。

## 5. 界面截图（真实后端 + Playwright，`docs/screenshots/upgrade/`）

| 文件 | 内容 |
| --- | --- |
| `01-topbar-mode-switch.png` | 顶部 `智能体协作 | 多模型讨论` 模式切换 |
| `02-debate-lobby.png` | 讨论大厅：目标、模型多选、发送范围透明可见、护栏、历史列表 |
| `03-debate-lobby-advanced.png` | 高级选项：轮数 / Token 预算 / 超时 / 费用预算 / 评审模型 |
| `04-debate-room.png` | 讨论室初始状态（参与者卡片、阶段进度） |
| `05-debate-room-progress.png` | 讨论进行中：真实状态徽标、流式摘要、阶段推进 |
| `06-debate-columns.png` | 并列对比视图 |
| `07-debate-graph.png` | 意见关系视图 |
| `08-model-center.png` | 供应商管理中心：厂商预置、厂商徽标、费用 / 能力 / 模型目录 |
| `09-model-center-catalog.png` | 模型目录面板（远端 / 预置 / 手动来源、默认模型） |
| `10-settings-guardrails.png` | 系统设置：多模型讨论护栏只读区块 |
| `11-debate-completed-top.png` | 已完成讨论：头部统计、阶段进度、消息卡片 |
| `12-debate-columns.png` | 已完成讨论的并列对比 |
| `13-debate-graph.png` | 已完成讨论的意见关系（8 条意见、接受 / 拒绝状态） |
| `14-debate-conclusion.png` | 最终结论卡片：综合方案 / 共同认可 / 推荐方案与理由 |
| `15-debate-conclusion-bottom.png` | 结论卡片下半：风险清单 / 可执行任务清单 / 事件日志 / 再发起、右侧参与者卡片 |
| `16-debate-participant-expanded.png` | 参与者卡片展开公开输出 |

两次截图运行（`ui-debate.cjs`、`ui-debate-result.cjs`）均输出 `CONSOLE_ERRORS: none`。

## 6. 升级任务书 20 项测试覆盖对照

> 标注规则：**真实** = 真实模型 / 真实浏览器 / 真实系统凭据库；**Mock** = `FakeLLM` 或 `MemoryKeyring` 确定性覆盖；**未执行** = 本机环境无法完成，如实标注。

| # | 任务书测试项 | 结果 | 方式与证据 |
| --- | --- | --- | --- |
| 1 | 原 Agent 模式功能正常 | ✅ | **真实**：`scripts/selftest.mjs` 77/77（v0.4.0 代码重跑，真实 DeepSeek 多智能体任务 8 次调用 / 30 事件 / 审批落库）；**Mock**：`test_tasks.py` 23 项 |
| 2 | 两种模式切换正常 | ✅ | **真实**：Playwright 截图 01/02/04（顶部切换 → 讨论室 → 切回）；代码保证切换保留 `lastCollabView` 与 `activeDebateId`；未做浏览器自动化逐按钮断言（界面截图覆盖） |
| 3 | 多供应商独立配置 | ✅ | **真实**：模型中心界面配置 DeepSeek（自检）、Playwright 查看厂商预置；**Mock**：`test_vendors_catalog_remote_models_and_gemini_adapter`（10 厂商、Gemini 适配器、独立费用与能力）、`test_providers.py` |
| 4 | API Key 安全（不落 SQLite / JSON / 前端 / 日志） | ✅ | **真实**：自检断言页面 HTML、接口响应、`aura.db*`（含 WAL）无明文 Key；凭据条目在真实 Windows 凭据库；**Mock**：`model_credentials` 仅存 `provider:<id>` 与掩码、Gemini Key 不入 `/providers`、详情 / 导出无 `KEY_A/KEY_B` |
| 5 | 错误 Key 识别 | ✅ | **Mock**：`FakeLLM` 401 → `invalid_api_key`（适配器、`/fetch-models`、讨论参与者失败隔离）；真实冒烟未专门用错误 Key 跑（会污染现有凭据条目） |
| 6 | 多模型并行调用 | ✅ | **真实**：第 3 次冒烟双模型并行（7 次调用、真实时间戳状态交错）；**Mock**：`test_two_model_full_debate_flow`、`test_two_rounds_repeat_cross_review_and_revise` |
| 7 | 模型实时状态更新 | ✅ | **真实**：SSE 198 条事件、`participant.status` 状态序列 `thinking→streaming→reviewing→challenging→revising→completed` 落库，截图 05 显示进行中卡片；**Mock**：事件 `seq` 严格递增断言 |
| 8 | 模型能读取其他模型公开回答 | ✅ | **真实**：冒烟中 reasoner 在交叉评审里逐条指出 chat 方案的 FTS5 trigram 问题（该结论只能来自读到 chat 的公开方案）；**Mock**：`test_two_model_full_debate_flow` 断言 `cross_review` 消息的 `reviews[0].target_participant_id` 指向对方、修订阶段收到意见（未直接断言 prompt 原文） |
| 9 | 模型不同意见被记录 | ✅ | **真实**：8 条意见（4 类）落库并在意见关系视图 / 卡片 chips 展示；**Mock**：`opinion.created/updated` 与 `accepted/response` 断言 |
| 10 | 方案修改前后可比较 | ✅ | **真实**：2 份 `revisions`（`original_content` / `revised_content` / 接受 8 条理由），时间线 `MessageCard` 双栏对比 + 截图 15；**Mock**：`revision.created` 与字段断言 |
| 11 | 最终结论生成（非简单拼接） | ✅ | **真实**：`degraded=false`，综合方案 349 字 / 共识 6 / 分歧 3（含立场与原因）/ 权衡 5 / 风险 6 / 任务 6 / 推荐方案与理由，截图 14/15；**Mock**：结构化字段与注入字段丢弃断言 |
| 12 | 单模型失败隔离 | ✅ | **Mock**：`test_participant_failure_is_isolated`、`test_all_participants_fail_marks_session_failed`；真实第 2 次冒烟中 reasoner `empty_response` 时 chat 仍完成（真实隔离事件） |
| 13 | 暂停与恢复 | ✅ | **Mock**：`test_pause_and_resume`（阶段切换点生效、无新调用、可恢复）；界面按钮为真实事件驱动，未做浏览器点击自动化 |
| 14 | 预算 / 轮数限制 | ✅ | **Mock**：`test_token_budget_guard_stops_calls_and_degrades`、`test_cost_budget_guard_degrades`、`test_two_rounds_repeat_cross_review_and_revise`、`test_create_validation_errors`；**真实**：第 2 次冒烟实际触发 `token_budget` 降级 |
| 15 | 取消停止 | ✅ | **Mock**：`test_cancel_stops_further_calls`、`test_finish_early_degrades_without_review_call`；未做浏览器点击自动化 |
| 16 | 费用统计 | ✅ | **真实**：¥0.117528（P1 ¥0.055688 + P2 ¥0.061840，各自单价、币种 CNY）；**Mock**：单模型费用精确断言（`pricing_configured`、`MIXED` 币种逻辑） |
| 17 | Key 不泄露到日志 | ✅ | **真实**：后端日志只记异常类型与错误码；自检与讨论详情 / 导出 / 事件均无 Key；**Mock**：错误消息不含 Key 的适配器断言 |
| 18 | 模型输出不能绕过审批 / 权限 | ✅ | **Mock**：`test_two_model_full_debate_flow` 注入 `approved/status/permission/tool_calls` 全部被丢弃，`approvals/tasks/tool_calls` 表 0 行；讨论引擎不写审批 / 任务 / 工具表；`test_agent_output_cannot_self_approve`（协作模式）继续通过 |
| 19 | 应用正常退出 | ⚠️ 部分 | 后端进程在自检结束、手动停止时正常退出（FastAPI 生命周期关闭引擎 / 运行器）；**Tauri 壳的「退出时终止 sidecar」未验证**（无法编译 Rust 壳） |
| 20 | 安装包干净环境安装 | ❌ **未执行** | 本机无 Rust / MSVC，无法生成 `.exe/.msi`；构建步骤见 `docs/DEVELOPMENT.md §7` |

> 说明：第 2 / 13 / 15 项为「后端逻辑 + 真实界面渲染 / 截图」验证，未做 Playwright 逐按钮点击自动化；第 19 / 20 项受本机工具链限制未完成，已在 README / ROADMAP 如实标注。

## 7. 本轮发现并修复的缺陷

| # | 现象 | 根因 | 修复 |
| --- | --- | --- | --- |
| 1 | `revise` 阶段 B 模型不修改方案、结论被降级 | 只把「target 是自己且未回应」的意见给 B，A 未对 B 提意见时 B 收到空列表直接跳过修订 | `_incoming_opinions(round_no)` 改为取**本轮全部公开意见**，提示词改为「可回应任意一条；不必为表现讨论效果强行反对或接受；未提及视为未回应；无需修改可保持原方案」；测试 `test_two_model_full_debate_flow` 同步 |
| 2 | 暂停请求偶发不生效（参与者仍 `queued/idle` 时就设了 paused） | 阶段切换点没有检查暂停 | `_stage` 开头与 `_review` 开头调用 `await control.checkpoint()`；测试改为等参与者进入 `thinking/streaming` 再暂停 |
| 3 | 真实冒烟评审 `review_invalid` / 推理模型 `empty_response` | 推理型模型（`deepseek-reasoner`）思考 token 计入 completion，初版 `MAX_STAGE_TOKENS`（900–1800）过低，截断结构化 JSON | 两次调优至 `{independent:3500, cross_review:5200, revise:4500, review:6000}`；冒烟预算调到 32000；`_review` 有效性判定改为 `summary/consensus/recommendation/tasks` 任一非空且 `isinstance(data, dict)`（修 `clip` 缺 `limit` 的 `TypeError`） |
| 4 | `normalize_kind("FACTUAL")` 归为 `technical_disagreement` | 别名表缺 `factual`、未处理 `-`/空格 | 增加 `factual → factual_error` 与 `.replace(" ","_").replace("-","_")` 归一 |
| 5 | 结论截图滚到评审模型原始 JSON 而非结论卡片 | 评审阶段 `parsed=true` 时仍渲染长 JSON | `MessageCard` 对 `review + parsed` 只显示提示「完整内容见最终结论」；工具栏加「跳到最终结论」锚点；重新截图确认 |
| 6 | 主自检脚本在 0.4.0 界面下失败 | 断言旧文案：导航 11 项、`13 张表`、`3 / 6 已完成`、设置徽标旧文案、模型中心旧模板按钮 | 适配为 12 项 / 正则表数 / `4 / 7 已完成` / 新徽标 / 厂商预置按钮与按 `<label>` 定位表单；重跑 77/77 |

## 8. 未执行 / 未验证项

1. **Tauri 壳编译与安装包**（`cargo build` / `npm run tauri build` / NSIS / MSI / 干净环境安装 / 桌面快捷方式 / 卸载升级）：本机无 Rust / MSVC，未执行；`src-tauri` 工程、sidecar 打包脚本 `scripts/build-sidecar.ps1`、版本 0.4.0 配置已就绪，需在有工具链的机器上验证。
2. **跨厂商真实讨论**：本机仅有 DeepSeek Key；只真实联调了同供应商双模型；跨厂商由 Mock 覆盖。
3. **错误 Key 的真实 401**：由 `FakeLLM` 401 覆盖，未用真实错误 Key 请求上游。
4. **浏览器逐按钮点击自动化**：暂停 / 继续 / 取消 / 提前结束 / 重试 / 移出 / 预算触顶，由 pytest 确定性覆盖 + 界面截图，未做 Playwright 点击脚本。
5. **`docs/screenshots/upgrade/` 的截图基于一次已完成讨论与运行中讨论**；不同次运行的具体模型措辞、意见数量会波动。

## 9. 结论

- v0.4.0 升级的后端（多模型讨论引擎、供应商管理中心、状态无关的协作模式）通过 **132 项 pytest**；真实 DeepSeek 双模型讨论端到端成功且非降级（23,295 tokens / ¥0.117528 / 8 条意见 / 2 份修改 / 完整结论 / 198 条 SSE 事件）；协作模式在 0.4.0 代码上 **77 / 77 真实浏览器自检通过**；讨论室与模型中心界面 16 张真实截图无 console 错误。
- 未完成的两项（安装包编译、跨厂商真实讨论）均为环境 / 凭据限制，已在 README、ROADMAP、用户手册与本报告中如实标注，不宣称已完成。

---

# 阶段五测试报告（v0.5.0 · 任务执行中心）

## 1. 后端 pytest

**结果：166 passed, 3 skipped**（约 60s）。新增 `tests/test_phase5.py` 11 项：

| 组 | 用例 | 要点 |
| --- | --- | --- |
| 切片 / 分词 | `test_chunk_text_paragraphs_and_overlap`、`test_tokens_english_and_cjk_bigrams` | 段落切分、超长段重叠切分、中文 bigram、空输入 |
| 项目 | `test_project_crud_and_counts`、`test_project_validation` | CRUD、归档过滤、计数、404 / 422 |
| 知识库 | `test_document_import_chunks_and_search`、`test_document_import_limits` | 导入切 3 片、切片顺序、英文 / 中文检索、无命中、删除级联、超长拒绝 |
| 记忆 | `test_memory_crud_and_user_scope_guard`、`test_memory_validation` | 用户偏好拒绝 agent 写入（400）、Agent 提议 → confirm 转正、过滤、置顶、非法枚举 |
| 任务树 | `test_task_tree_endpoint` | 鉴权 + 404 |
| 数据管理 | `test_data_overview_backup_export_clear`、`test_clear_documents_removes_chunks` | 备份落盘、导出计数、dry-run 不删、确认后删除、未知域 400、切片级联清理 |

**同时修复 2 处存量断言脱节**（HEAD 上即失败）：`test_tools.py` / `test_tool_gateway_flow.py` 断言 `permissions[].permission`，实际接口字段为 `key`（前端 ToolsView 也读 `key`）；`test_db.py` ready 集合随 FEATURE_MATRIX 新增项对齐。

## 2. 前端

- `tsc --noEmit`：通过（strict、noUnusedLocals）。
- `vite build`：通过（1.28s，2254 modules；JS 493.63 kB / gzip 139.32 kB，CSS 38.75 kB / gzip 8.52 kB）。

## 3. 浏览器界面自检（`.selftest/ui-phase5.cjs`，12 / 12）

真实后端 + Playwright/Chrome，截图 `docs/screenshots/stage5/`（12 张）：

1. 项目管理空态 → 2. 项目创建 → 3. 文档导入（自动切 3 片）→ 4. 切片展开 → 5. 关键词检索命中 → 6. 项目记忆保存 → 7. 数据总览 → 8. 用户偏好保存 → 9. 备份成功 → 10. 清除 dry-run（统计后可取消）→ 11. 任务树渲染（依赖拓扑展开）→ 12. 设置页徽标更新。

## 4. 主自检回归（`scripts/selftest.mjs`，真实 DeepSeek）

**77 / 77 通过**。阶段进度断言随阶段五交付更新为 6 / 7。

## 5. 未验证项（如实说明）
1. **向量检索未验证**：本轮只有关键词评分；`embedding_ref` 留空，无嵌入模型调用。
2. **PDF / DOCX 导入未实现**：仅粘贴纯文本路径有测试。
3. **导出文件未做导入回环**：export 产物为只读 JSON，未验证「导入恢复」（未实现）。
4. **任务树只读**：编辑 / 重排 / 树上重跑无 UI，也无接口。

---

# 阶段六测试报告（v0.6.0 · 测试与打包）

## 1. 后端 pytest

**结果：171 passed, 3 skipped**。新增 `tests/test_phase6.py` 5 项：

| 用例 | 要点 |
| --- | --- |
| `test_environment_endpoint` | `/system/environment` 返回 WebView2 / paths / network / credentials / database 全量字段 |
| `test_environment_requires_auth` | 未带令牌 401 |
| `test_detect_webview2_never_bluffs` | 状态不在 installed 时 version 必为空（不假装已安装） |
| `test_snapshot_shape` | 快照键集合；测试环境 `packaged=False` |
| `test_packaging_feature_is_partial_not_fake_ready` | `sidecar`/`wizard`=ready、`packaging`=partial |

## 2. sidecar 真机验证（非 pytest）

- PyInstaller 6.22.3 产出 34 MB 单文件；启动后 `/healthz` → `{"status":"ok"}`，`/api/v1/system/status` 鉴权可达，alembic 自动升级；测试数据目录用后删除。

## 3. 浏览器界面自检（`.selftest/ui-phase6.cjs`，13 / 13）

6 张截图 `docs/screenshots/stage6/`：向导欢迎 → 环境检查（WebView2 159.0.4402.55 真实检出）→ 配置模型 → 完成 → 设置页环境区块 → 重开向导；并断言「二次启动不再自动弹出」与无页面 JS 错误。

## 4. 主自检回归（`scripts/selftest.mjs`）

**77 / 77 通过**（`addInitScript` 预置 `aura.wizard.done`，向导路径由 ui-phase6 覆盖）。

## 5. 安装包脚本预检（预期失败即通过）

`scripts/build-installer.ps1` 在本机输出 3 条缺失项（Rust / cargo / VS C++ 工作负载）后 `exit 1`——不伪造产物即为正确行为。

## 6. 未验证项（如实说明）

1. **NSIS / MSI 未编译**：无 Rust/MSVC；配置与脚本就绪但安装包产物不存在。
2. **CI yaml 未实际跑**：GitHub Actions 标准写法，未在 GitHub 执行（仓库在 Gitee）。
3. **WebView2 缺失场景未真机模拟**：只覆盖 installed 分支的真实检测；missing 分支靠注册表逻辑与单元断言。

---

# v0.6.1 反馈修复测试

- pytest **173 passed, 3 skipped**（新增 `test_agent_prompt_patch_and_reset`、`test_workspace_overview`）。
- `tsc --noEmit` 通过。
- 浏览器自检 `.selftest/ui-feedback.cjs` **15 / 15**（`docs/screenshots/feedback/` 6 张：工作空间 / MCP 诚实文案 / 提示词编辑保存 / 本地文件创建并导入 / 导入对话框 / 进度 7/7）。
- 主自检 `scripts/selftest.mjs` **77 / 77**（进度断言更新为 7 / 7）。

---

# 阶段七测试报告（v0.7.0 · 内容导入与任务闭环）

## 1. 后端 pytest

**结果：188 passed, 3 skipped**。新增 `tests/test_phase7.py` 13 项 + `tests/test_adapters.py` 2 项（Kimi / Moonshot 温度归一与连通性预算）：

| 用例 | 要点 |
| --- | --- |
| `test_extract_pdf_docx_md` | PDF（最小合法 xref 构造）/ DOCX / Markdown 正文提取与 MIME / 标题 |
| `test_bm25_ranking_prefers_title_and_terms` | BM25 分数排序、标题命中加权、命中片段 |
| `test_extract_api` | `POST /extract` 提取 DOCX / PDF；非法 Base64 返回 400 |
| `test_task_tree_edit_crud` | 改目标名、改步骤、加步骤、删步骤与级联依赖清理（含 provider 夹具） |
| `test_task_tree_edit_guard_when_running` | 运行中任务编辑返回 409；不存在步骤 404 |
| `test_task_tree_manual_skip_respected` | `status=skipped` 写入 `manual_status`，执行器跳过该步骤 |
| `test_data_import_dry_run_and_confirm` | 导出 JSON 回灌：未知表 400、dry-run 计数、确认写入、重复导入全部跳过 |
| `test_workflows_crud_and_validation` | 预置种子、无环校验（自依赖 / 环 / 重复 key 400）、预置不可删、自定义可删 |
| `test_workflow_run_executes_in_topo_order` | 3 步预置按拓扑顺序执行、输出注入下游、token 统计；`GET /workflows/runs` 回归断言 |
| `test_workflow_run_cancel` | 取消后终态 cancelled、取消接口 409 幂等 |
| `test_workflow_run_failure_marks_run_failed` | 模型失败 → 步骤 failed、运行 failed |
| `test_workspace_browse_and_conversation_binding` | 浏览子目录、系统目录与盘符根 400、会话绑定 / 清除工作区 |
| `test_task_create_carries_workspace` | `POST /tasks` 携带 `workspace_dir` 写入会话；非法工作区 400 |

顺带修复：`GET /workflows/runs` 被 `/{workflow_id}` 动态段抢先匹配返回 404 —— 路由改为静态前缀先行注册，并补回归断言。

## 2. 浏览器界面自检（`.selftest/ui-phase7.cjs`，27 项断言全过）

7 张截图 `docs/screenshots/phase7/`：

1. 工作流列表（预置三套，阶段七交付徽标）
2. 新建两步工作流（含依赖）
3. 真实运行完成：运行记录、两步「完成」、步骤输出展开
4. 任务树编辑：目标重命名、步骤编辑、新增步骤、手动跳过后截图（随后删除新增步骤并还原目标名）
5. 数据恢复 dry-run：真实导出 870 条 → 逐表「已存在跳过」→ 确认写入
6. DOCX 选择：提示「导入时由后端提取正文并切片」
7. DOCX 导入完成：文档进入列表

补充：自检脚本临时将默认模型切到上游可用的 `deepseek-flash`（原配置 `deepseek-v4.1flash` 被 DeepSeek 拒绝：可用 `deepseek-flash` / `deepseek-v4-pro`），结束后还原；被拒报错在界面如实展示。

## 3. 主自检回归（`scripts/selftest.mjs`，真实 DeepSeek）

**77 / 77 通过**；阶段进度断言更新为 **8 / 8 已完成**（新增阶段七条目）。

## 4. 未验证项（如实说明）

1. **扫描件 / 加密 PDF**：仅文本层提取；无 OCR、加密 PDF 会报提取失败。
2. **向量检索**：仍无嵌入模型，BM25 为词面检索。
3. **工作流内工具调用**：按设计不直接执行工具（只调模型），工具类步骤仍走任务执行器。
4. **运行记录实时推送**：为 1.2s 轮询，不是 SSE。


## 5. 补充：Kimi / Moonshot 接入（同日）

- 新增 `test_moonshot_temperature_forced_to_one`：Moonshot Base URL 下 `temperature=0.0 / 0.35` 均被归一为 `1.0` 再发送。
- 新增 `test_non_moonshot_keeps_requested_temperature`：其他服务商保持调用方传入的温度不变。
- `test_test_connection_ok` 断言连通性测试请求 `max_tokens == 256`（推理模型需为 `reasoning_content` 留预算）。
- 实测：Kimi 供应商 6 个远端模型逐个测试——`kimi-k2-0905-preview` 404（下架），`kimi-k2.6 / k2.7-code / k2.7-code-highspeed / k3 / k3.1-pro` 全部 `ok`；默认模型 `kimi-k3.1-pro` 复测 3/3 通过。数据目录明文扫描未发现 API Key。


## 6. 补充：全供应商模型目录核对与智谱 AI 接入（2026-12-21）

- 核对并更新 `VENDOR_PRESETS`：OpenAI（`gpt-6.2-sol / gpt-6.1-terra / gpt-6-luna / gpt-6.3-astra`）、Anthropic（`claude-sonnet-5-5 / claude-haiku-5-5 / claude-opus-5-5 / claude-fable-5-2`）、Google（`gemini-3.8-flash / gemini-4-carbon / gemini-3.5-flash-lite`）、DeepSeek（`deepseek-flash / deepseek-v4-pro`）、智谱（`glm-5.4 / glm-5 / glm-5.2`）、通义（`qwen4-max / qwen3.8-flash / qwen3.8-max`）、Ollama（`qwen3.8 / gpt-oss:20b / qwen4`）。
- 适配器：`GeminiAdapter` 对 Gemini 4 / Helium 系列省略 `generationConfig.temperature`（Gemini 4 已移除该参数）；新增 `test_gemini4_omits_temperature` 与 `test_gemini3_keeps_temperature`。
- 本机 DeepSeek 配置：默认 `deepseek-flash`、备用 `deepseek-v4-pro`；目录清理 4 个失效/旧模型。真实连通性测试：`deepseek-flash` `ok`（1.6s）、`deepseek-v4-pro` `ok`（1.2s）。
- 智谱 AI 供应商（Key 存凭据库，未落盘）：默认 `glm-5.4`，备用 `glm-5 / glm-5.2`。真实测试：`glm-5.4` `ok`（1.9s）、`glm-5` `ok`（2.4s）、`glm-5.2` `ok`（2.2s）、`glm-4.5-air` `ok`（0.9s）；`glm-4.7-flash` 429 限流，已从目录移除。
- 回归：后端 `pytest` **190 passed, 3 skipped**；`tsc --noEmit` 通过；重启后端确认 `/api/v1/providers/vendors` 返回新预置。


## 7. 补充：受限网络读取工具 `http_fetch`（2026-12-21）

- 新增 `tests/test_net_tools.py`（34 项）：不安全 URL 22 组（非 http(s) 协议、内嵌凭据、非标准端口、回环 / 私网 / 169.254.169.254 / CGNAT / 未指定 / IPv4 映射 IPv6、`.local` / `.internal`、空白字符、空串）；DNS 解析到内网与十进制 / 十六进制 IP 写法拦截；302 重定向到 `http://127.0.0.1/secret` 在发出第二跳前即被 `blocked_url` 拦截；安全相对跳转可跟随；HTML 转纯文本（去 script/style/注释、标题与正文正确）；`max_chars` 与 400KB 双重截断；二进制内容 `unsupported_content_type`；HTTP 404 → `http_error`；网关执行 `http_fetch` 审计（`risk=medium`、`needs_approval=False`、`untrusted=True`）；注册表 `network=ready`、`browser/mcp=planned`；`wrap_untrusted` 内容内 `</untrusted>` / `<untrusted>` 被转义无法逃逸、密钥样式字符串被脱敏；执行器提示词对 `http_fetch` 历史套信封并带安全约束。
- 既有断言同步：`test_tools.py`、`test_tool_gateway_flow.py` 的 `planned` 集合由 `{browser, network, mcp}` 更新为 `{browser, mcp}`，并断言 `http_fetch` 已注册。
- 回归：后端 `pytest` **224 passed, 3 skipped**；前端 `tsc --noEmit` 通过。
- 真实浏览器自检 `.selftest/ui-network.cjs` **12/12**：工具中心展示 `http_fetch` 卡片与「读取网络」可用、文案仍标注浏览器操作 / MCP 规划中；真实抓取 `https://example.com/` 返回 `untrusted=true`、`title=Example Domain`、`bytes_read=577`、`risk=medium`、`needs_approval=false`；`127.0.0.1:8765`、`169.254.169.254`、`file://` 全部 `blocked_url`；调用审计页出现 `http_fetch` 与 `blocked_url` 记录；无 console 错误。截图：`docs/screenshots/phase7/08-tools-network-catalog.png`、`09-tools-network-calls.png`。


## 8. 补充：MCP 管理（2026-12-21）

- 新增 `backend/tests/test_mcp.py`（10 项）与 `backend/tests/fake_mcp_server.py`（真实 JSON-RPC 行协议最小 MCP 服务器，支持 initialize / tools/list / resources/list / tools/call，含通知与 isError 场景）：
  - 客户端：stdio 真实子进程握手 → tools / resources 发现 → echo / add / fail 调用；不存在命令 `spawn_failed`、进程提前退出 `connection_closed`；HTTP 传输 JSON 与 SSE 两种响应、`Mcp-Session-Id` 透传、404 错误。
  - API：CRUD、重名校验 409、7 类非法配置 400、非法 transport 422、未鉴权 401；环境变量写入内存凭据库且数据库 / WAL / 接口 / 导出均无明文；PATCH 更新环境变量时删除旧键；删除服务器同步清理凭据；stdio 与 HTTP 探测成功 + 失败状态记录；连接配置变更清空缓存。
  - 网关：`mcp_call` 高风险创建审批单（目标含「服务器 · 工具」）；批准后立即执行并返回 `approval.execution`（`echo` 结果 + `untrusted=true`）；拒绝不执行；工具 `isError` 执行失败；预检失败（服务器不存在 / 工具不存在 / 未测试 / 已停用）返回 400 且不创建审批单；嵌套 `arguments` 经审批重放保持 JSON 结构。
  - 信封 / 注册表 / 导出：`mcp_call` 在 `UNTRUSTED_TOOLS`，执行器历史包裹 `<untrusted source="mcp_call">` 且内嵌标签无法逃逸；`_allowed_tools({"tools":["mcp"]}) == ["mcp_call"]`；权限表 `mcp=ready` 且 `planned == {"browser"}`；导出 `mcp_servers` 仅含 `env_keys` 不含密钥。
- 新增 `backend/tests/test_tasks.py` 2 项：`complete()` 空回复放大预算重试（700 → 2100 并累计用量）、非空回复不重试。
- 既有断言同步：`test_tools.py`、`test_tool_gateway_flow.py`、`test_net_tools.py` 的 `planned` 集合更新为 `{browser}`；`test_db.py` 期望表加入 `mcp_servers`、ready 集合加入 `mcp`。
- 回归：后端 `pytest` **236 passed, 3 skipped**；前端 `tsc --noEmit` 通过。
- 真实浏览器自检 `.selftest/ui-mcp.cjs` **17/17**：真实子进程握手 + 工具 / 资源展示、试运行触发审批、工具中心批准后审计出现 `mcp_call done`、权限卡 MCP 可用 / 浏览器仍规划中、删除清理无残留、无控制台错误。截图：`docs/screenshots/mcp/01-mcp-empty.png` – `08-mcp-after-delete.png`。
- 主自检 `scripts/selftest.mjs` **77/77**（`LLM_MODEL=deepseek-flash LLM_ALT_MODEL=deepseek-v4-pro`；同步 Ollama 模型占位符、模型中心空态等待 vendors 按钮后再断言；推理模型空回复重试修复后讨论室 2 轮 × 3 席正常落库）。

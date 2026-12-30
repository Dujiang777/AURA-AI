# AURA AI

**本地优先的 Windows 多智能体工作台**　·　[操作演示](docs/screenshots/studio/relay.webm)　·　[用户手册](docs/user-guide.md)　·　[从源码运行](#快速开始)

在一个窗口里对比模型、组织讨论，再把选定的答案交给数字员工。对话和任务记录保存在本机。需要读写文件或运行命令时，先检查执行计划，再决定是否批准。

**下载 AURA AI v0.8.14**　Windows 10 / 11 x64 · EXE · 80.0 MiB

**[下载 Windows 安装包（GitHub）](https://github.com/Dujiang777/AURA-AI/releases/download/v0.8.14/AURA-AI-0.8.14-x64-setup.exe)**　·　[Gitee 发行说明](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.14)

本版 EXE 由 GitHub 提供。两个仓库均保留了旧版下载。桌面版已内置本地服务，无需安装 Python、Node.js 或 Rust。模型需自行配置。

<details>
<summary>文件校验与升级说明</summary>

本版未签名。请在下载目录打开 PowerShell，核对文件摘要。可直接下载 [SHA-256 校验文件](https://github.com/Dujiang777/AURA-AI/releases/download/v0.8.14/AURA-AI-0.8.14-x64-setup.exe.sha256)。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\AURA-AI-0.8.14-x64-setup.exe
```

SHA-256　`3c0cde9ef7fdac89589d1d2e822a76e4e57ecda29fbe270dcf5e42a53bfd5f14`

升级前请等待工作队列结束，退出旧版，备份数据目录。新版首次启动自动迁移至 0014。已有的模型设置、对话和工作记录继续保留。

</details>

<details>
<summary>下载历史版本 · v0.7.0 至 v0.8.13</summary>

保留旧版 v0.8.13　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.13) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.13)

保留旧版 v0.8.12　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.12) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.12)

保留旧版 v0.8.11　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.11) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.11)

保留旧版 v0.8.10　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.10) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.10)

保留旧版 v0.8.9　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.9) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.9)

保留旧版 v0.8.8　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.8) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.8)

保留旧版 v0.8.7　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.7) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.7)

保留旧版 v0.8.6　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.6) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.6)

保留旧版 v0.8.5　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.5) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.5)

保留旧版 v0.8.4　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.4) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.4)

保留旧版 v0.8.3　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.3) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.3)

保留旧版 v0.8.2　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.2) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.2)

保留旧版 v0.8.1　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.1) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.1)

保留旧版 v0.8.0　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.8.0) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.8.0)

保留旧版 v0.7.0　[Gitee](https://gitee.com/du-jiangjiang/aura-ai/releases/tag/v0.7.0) · [GitHub](https://github.com/Dujiang777/AURA-AI/releases/tag/v0.7.0)

</details>

## v0.8.14 · 把常用页面放在手边

![经典主题下的流光工作台](docs/screenshots/workbench/launch-814.png)

在「最近对话」点 **编辑入口**，选中 `Alt + 1`，再选「项目管理」并保存。下次按 `Alt + 1` 就能直接打开项目。选中已占用的入口，两个页面会交换位置。原来固定的其他页面仍在侧栏。

经典主题新增三种封面。点输入区右下方的色点，在流光、棱镜和素色之间切换。切换时会保留正在写的内容。封面和常用入口会同步到本机同一应用的其他窗口。

| AI 技能中心 · 按文件类型浏览示例 | 模型讨论室 · 确认讨论方向和参与模型 |
| --- | --- |
| ![技能中心](docs/screenshots/workbench/skills-814.png) | ![模型讨论室](docs/screenshots/workbench/debate-814.png) |

[查看入口编辑器](docs/screenshots/workbench/editor-814.png) · [设置方法](docs/user-guide.md) · [流光封面](docs/design/silk.md)

设计参考　[工作台分层 SVG](docs/design/Workbench-814.svg) · [入口编辑器分层 SVG](docs/design/Workspace-Editor.svg)

<details>
<summary>查看深色工作台和星空主题</summary>

| 经典 · 深色 | 星空 |
| --- | --- |
| ![深色工作台](docs/screenshots/workbench/dark-814.png) | ![星空主题](docs/screenshots/workbench/space-814.png) |

</details>

<details>
<summary>v0.8.13 · 记住四个入口，收起侧栏也能找到路</summary>

![经典主题中的工作台和双层图标](docs/screenshots/workbench/launch-813.png)

侧栏、首页、快速查找和模块标题共用一套 [17 枚双层矢量图标](docs/design/Workspace-Icons-813.svg)。在小窗口里收起侧栏，悬停或用键盘聚焦图标，就能看到名称、用途和对应的快捷键。

| 想做什么 | 操作 |
| --- | --- |
| 打开首页四个常用入口之一 | 按 `Alt + 1` 到 `Alt + 4`，从左到右依次对应 |
| 调整快捷键对应的页面 | 展开侧栏，使用页面旁的图钉固定或取消固定。首页和快捷键顺序一起更新 |
| 在侧栏选择页面 | 聚焦页面按钮后，用 ↑ ↓ 移动，Home / End 跳到首尾，Enter 打开 |
| 关闭收起侧栏时的提示 | 按 Esc |

输入文字或使用弹窗时，数字快捷键会暂停，避免打断编辑。

<details>
<summary>查看侧栏收起后的提示</summary>

![技能中心的快捷键和用途](docs/screenshots/workbench/rail-813.png)

</details>

</details>

<details>
<summary>v0.8.12 · 从首页直达常用工作区</summary>

![新版经典主题的工作台、对话输入区和四个常用入口](docs/screenshots/workbench/launch-812.png)

把鼠标移到侧栏的「模型讨论室」或其他页面，点图钉。在「最近对话」里，输入框下方的四个入口会优先显示已固定的页面。取消固定后，空位会由默认入口补齐。

新版经典主题以深色侧栏区分导航与内容。侧栏、工作区入口和控制塔使用统一的线性图标。顶栏可以切换六套主题和深浅外观。

在「模型中心」可以按启用状态或上次测试结果缩小范围，再搜索服务和模型名称。筛选只读取已有记录，不会产生新的模型请求。

[查看 17 个导航图标](docs/design/AURA-Icons.svg) · [下载分层工作台 SVG](docs/design/Workbench-812.svg) · [查看测试报告](docs/TEST_REPORT.md)

<details>
<summary>查看新版多模型讨论室</summary>

![选择讨论方向、参与模型、讨论轮数和评审模型](docs/screenshots/workbench/discussion-812.png)

</details>

</details>

## v0.8.11 · 常用页面置顶，新增 12 个团队技能

将鼠标移到左侧页面名称，点图钉即可把它移到「已固定」。再点一次就回到原来的分组。固定顺序保存在本机。经典主题更新了侧栏、工作区边框、页签和表单焦点，也保留了专注模式和六种主题。

在技能市场顶部点选 **DOCX、XLSX 或 PPTX**，可以切换会议纪要、验收用例和项目周报。点「查看示例」直接对照输入与输出，点「试用技能」把测试任务带入实验室。

![技能市场，右侧三个文件可以切换技能示例](docs/screenshots/workbench/skill-showcase.png)

[查看星空主题](docs/screenshots/workbench/skill-space.png) · [下载分组 SVG 设计参考](docs/design/AURA-AI-Design.svg)

打开 **AI 技能中心 → 技能市场 → 团队精选**。点技能名称能看到输入示例、工作步骤和预期成果。选择「安装前试用」后，实验室会自动填入一份样例，确认运行才会调用模型。

![团队精选中的会议纪要、产品需求、用例设计、周报和内容制作技能](docs/screenshots/workbench/team-skills.png)

| 想完成的工作 | 可以选择的技能 |
| --- | --- |
| 从会议到产品验收 | 会议纪要与待办、产品需求说明书、验收测试用例 |
| 项目汇报与发布 | 项目周报演示、版本更新公告、运行故障复盘 |
| 内容运营与客户支持 | SEO 页面诊断、多平台文案改写、客服工单回复 |
| 准备拍摄与网页操作 | 商品图拍摄清单、短视频分镜脚本、浏览器操作流程设计 |

**试试组合使用**　把「产品需求说明书」和「验收测试用例」依次加入测试实验室。输入“上传文件最多 10 MB，超限时保留已选文件”，就可以先生成 Word 需求说明，再生成 Excel 边界测试表。模型输出为规则表格时，工作台会显示表格预览。

新版已内置全部 20 个技能，按需审核安装即可。使用 v0.8.10 的用户也可以单独导入新增技能。

[下载新增 12 个技能](docs/AURA-Team-Skills.zip) · [下载全部 20 个技能](docs/AURA-Skills.zip) · [查看技能用法与输出格式](docs/SKILLS.md)

<details>
<summary>v0.8.10 · 把讨论结论交给数字员工</summary>

拿到一份上线方案后，可以交给测试工程师找遗漏，再交给产品经理整理成稿。每一步都能修改要发送的内容、核对模型和剩余额度，并在确认后派单。

![讨论室的派单预览](docs/screenshots/studio/relay.png)

- **讨论室和竞技场**　在公开结论或已揭晓的回答下点「交给数字员工」，选择拆解行动项、独立复核或整理成稿。
- **数字员工**　查看随单资料，沿着记录返回上一步，也可以继续转交、下载 Markdown 正文或转成任务草稿。执行操作仍需审批。
- **模型选择**　在个人榜单查看不同类型的得分。智能路由按同类任务参考你的评分，历史对局和工作队列支持关键词与状态筛选。

[查看操作录屏](docs/screenshots/studio/relay.webm) · [派单与数据保留说明](docs/STUDIO.md) · [测试报告](docs/TEST_REPORT.md)

<details>
<summary>查看按写作任务排名的竞技场和后续工单</summary>

![分类榜单与回答的后续工作](docs/screenshots/studio/category.png)

</details>

</details>

## 第一次使用

1. 双击安装包，启动后在「模型中心」连接已有的本机模型或配置自己的供应商。选择外部模型时，请先确认哪些资料可以发给该服务。
2. **只有一个模型**时，可以直接对话或在「AI 数字员工」创建一个岗位。**已有两个或更多模型**时，试试「AI 模型竞技场」里的示例题，读完再揭晓模型。
3. 想让模型互相评审，打开「模型讨论室」。要看调用、用量和费用，打开「AI 控制塔」。

[讨论与派单](docs/STUDIO.md) · [AI 技能中心](docs/SKILLS.md) · [AI 控制塔](docs/CONTROL_TOWER.md) · [账户与权限](docs/ACCOUNTS.md) · [GitHub](https://github.com/Dujiang777/AURA-AI) · [Gitee](https://gitee.com/du-jiangjiang/aura-ai)

<details>
<summary>展开历史更新与功能截图 · v0.8.0 至 v0.8.9</summary>

## v0.8.9 · 让模型独立作答、互相评审，再把结论交给团队

![多模型讨论室 2.0](docs/screenshots/studio/debate.png)

| 目标 | 操作 |
| --- | --- |
| 让模型共同打磨一个答案 | 在「模型讨论室」展开 11 种模式，可以中途补充要求、查看票向、过滤往来意见、回放公开发言、追问指定模型，并把答案转成可编辑的任务草稿。 |
| 为新问题选模型 | 在「最近对话」输入问题，点「智能路由」。按质量、首字速度、估算费用或本机范围筛选，核对服务后发送。 |
| 对比模型能力 | 在「AI 模型竞技场」选择 2 至 4 个模型。可对同一批题目分别盲评，揭晓首字耗时、用量和费用，评分计入个人榜单。 |
| 重复交付某类工作 | 在「AI 数字员工」从 8 个岗位模板开始，配置模型、技能、岗位备忘和派单限额。每位员工有独立的工作队列。 |

[查看使用说明](docs/STUDIO.md) · [25 秒操作实录](docs/screenshots/studio/studio.webm) · [批量测试](docs/screenshots/studio/arena.png) · [智能路由](docs/screenshots/studio/route.png)

| 竞技场揭晓结果 | 数字员工工作区 |
| --- | --- |
| ![双模型对比](docs/screenshots/studio/answers.png) | ![员工派单](docs/screenshots/studio/staff.png) |

截图和演示使用隔离工作区，本机 CPU 运行两个小模型。星级为测试操作，费用未知表示没有账单或有效价格。升级前请结束任务并备份本地数据，首次启动会自动迁移到 0013。未登录时使用本机共享区。员工交付文字，执行工具仍需按原流程审批。

## v0.8.8 · 工作概览与任务动态

下图和 [工作台操作实录](docs/screenshots/workbench/workbench-tour.webm) 来自独立的本地测试工作区。升级前请结束运行中的任务并备份数据。首次启动将自动执行数据库迁移 0012，为按日期汇总记录增加索引。

![经典主题工作台、对话列表和工作概览](docs/screenshots/workbench/activity.png)

| 想做什么 | 在哪里操作 |
| --- | --- |
| 找回某一天的对话 | 在「最近对话 → 工作概览」切换 7 天或 30 天，选「消息」或「新对话」，点选日期柱。可叠加置顶、对话类型和关键词筛选。 |
| 查看工作量 | 点击概览右上角下载按钮导出当前周期的 CSV。只含日期、消息数和新建对话数。 |
| 处理待审批任务 | 「任务动态」优先展示待审批任务，点击记录回到原任务查看方案。审批仍在原页面进行。小窗口下点击「工作概览与任务动态」展开。 |
| 精确查找项目或任务 | 用 Ctrl + K 打开查找框，按 Alt + 左右方向键切换搜索范围，上下键选择，Enter 进入。 |
| 选择主题 | 在启动向导最后一步预览主题，也可以在顶栏调色盘随时调整。 |

工作概览按本机自然日汇总当前可见的本地记录。消息统计排除系统消息，活跃天数按存在非系统消息的天数计算。新建对话包含尚未发言的空对话。删除对话后，相应统计会随记录变化。统计无需调用模型。

[控制塔实景](docs/screenshots/workbench/activity-tower.png) · [技能中心实景](docs/screenshots/workbench/activity-skills.png)

## v0.8.7 动态主题

![六套主题在工作台中的动态效果](docs/screenshots/workbench/live-themes.gif)

打开[顶栏调色盘](docs/screenshots/workbench/picker-v087.png)即可预览六套动效。星空会划过流星，极光会在雪峰上方流动，水墨有飞鸟和落花，远山有漂浮的热气球，经典与极简分别使用彩色光带和单色波纹。

在 **主题动效** 中选择「生动」「轻柔」或「静止」。生动模式会响应指针移动，轻柔模式降低速度和亮度。系统开启减少动态效果时自动停用主题动画。动效使用本机绘制的图形，不需要联网或配置模型。工作台滚出视野、弹窗遮挡或切到后台时，背景动画会暂停。

## v0.8.6 工作台主题

点击顶栏右侧的 **调色盘 → 工作台主题**，选一张卡片立即切换。也可以从 **左下角头像 → 设置 → 外观与偏好** 进入。首次使用默认为经典浅色，升级后经典主题沿用原来的明暗偏好。

![六套工作台主题的选择窗口](docs/screenshots/workbench/picker-v086.png)

| 经典 · 浅灰侧栏与动态光带 | 星空 · 行星弧光与深色玻璃 |
| --- | --- |
| ![经典工作台](docs/screenshots/workbench/home-v086.png) | ![星空工作台](docs/screenshots/workbench/space-v086.png) |
| **水墨 · 暖纸与青绿山水** | **极光 · 翡翠色夜空与雪峰** |
| ![水墨工作台](docs/screenshots/workbench/ink-v086.png) | ![极光工作台](docs/screenshots/workbench/aurora-v086.png) |
| **远山 · 淡紫色山峦与落日** | **极简 · 留白与紧凑列表** |
| ![远山工作台](docs/screenshots/workbench/range-v086.png) | ![极简工作台](docs/screenshots/workbench/plain-v086.png) |

每套主题单独记住浅色、深色或跟随系统。顶栏的太阳或月亮按钮可以快速切换当前主题的明暗。背景随安装包提供，离线可用。切换时保留当前页面、草稿和讨论室的参会模型。

本版还增加了「数据分析」快捷入口。[多模型讨论室](docs/screenshots/workbench/discussion-v086.png) 可在侧栏移除参与模型，[技能中心](docs/screenshots/workbench/skills-v086.png) 可按分类和数量浏览，[控制塔](docs/screenshots/workbench/tower-v086.png) 在总览中显示活跃 Agent 占比。截图取自独立测试工作区。

## v0.8.5 工作台与外观

从左下角头像打开 **设置 → 外观与偏好**。未登录时也可以调整。选择会立即生效，关掉应用后仍保留在本机。

| 想要的效果 | 调整方式 |
| --- | --- |
| 让更多任务和对话出现在首屏 | 把界面间距改为「紧凑」。字号和缩放保持原值。 |
| 调整按钮、选中项和输入框的强调色 | 选择鸢尾紫、海洋蓝、松石绿或石墨灰。风险和错误仍使用独立颜色。 |
| 晚上阅读长回复 | 选择深色或跟随系统。需要更大文字时，可把界面缩放调至 105% 或 110%。 |

最近对话按列表显示摘要、模型、消息数和最近更新时间。控制塔把八项运行指标集中到一个面板，点击各项可进入对应分区。讨论室把讨论方向、参与模型和发送范围分开显示，工作流与智能体团队共用列表和详情布局。

[v0.8.5 工作台](docs/screenshots/workbench/home-v085.png) · [外观设置预览](docs/screenshots/workbench/appearance-v085.png) · [深色紧凑模式下的控制塔](docs/screenshots/workbench/tower-v085.png) · [旧版工作台操作实录](docs/screenshots/workbench/tour.gif)

## v0.8.4 任务面板实时同步

从右上角打开**任务面板**。即使已经离开任务对话，也能看到同一本地服务中的协作任务、多模型讨论和工作流。橙色角标显示等待你审批的数量，没有待审批项目时蓝色角标显示当前任务数。

![任务历史与右侧面板同步显示两个待审批任务，使用隔离环境的测试数据](docs/screenshots/task-panel-v084.png)

| 想做什么 | 操作 |
| --- | --- |
| 查看正在进行的任务 | 打开「当前」，依次查看待审批、运行中和暂停的项目。点卡片进入对应的任务、讨论或工作流。 |
| 核对方案和工具权限 | 打开「待审批」。在任务详情查看方案和风险。需要单独确认工具时，点「查看此任务的工具审批」进入对应的审批单。 |
| 检查执行结果 | 在任务详情点「任务树」，或选择「最近」查看最近结束的五条记录。更早的协作任务从「任务历史」查看。 |
| 恢复中断的连接 | 面板会自动重连，按事件序号补齐当前任务的日志。也可以点「实时同步」旁的刷新按钮手动重连。 |

同步范围限于同一个本地服务和当前账户可访问的项目。关闭面板不会暂停后台任务。重连会恢复状态和日志，不会自动批准或重新执行任务。

## v0.8.3 摘录库与对话分支

一段讨论里可能只有几句话值得反复看。在回复或讨论结论下点击「摘录」，再从侧栏打开**摘录库**。左侧按来源筛选，也能搜索标题、原文和备注。右侧可以写备注、复制原文、导出带备注的 Markdown，或者回到当时的对话。

![摘录库，左侧选择答案，右侧阅读原文与备注](docs/screenshots/reading-v083/saved.png)

- **在长对话中找答案**　按 `Ctrl + F` 搜索。用 `Enter` 或 `Shift + Enter` 在匹配消息间跳转，上下文会保留。也可打开对话目录，直接跳到某次提问。
- **只追问一段话**　选中回复中的文字再点「引用」，这段话会追加到草稿。没有选中文字时引用整条回复。发送前仍可编辑。
- **沿另一条思路继续**　在普通对话的某条回复下点「分支」，确认标题和复制范围。新对话保留到这条回复为止的上下文、项目和模型，使用默认工作区。创建时不请求模型，也不会重复计费。
- **保存完整记录**　对话顶部可导出 Markdown，可能包含输入的附件文本。分享前请检查内容。

[创建分支的界面](docs/screenshots/reading-v083/branch.png) · [深色摘录库](docs/screenshots/reading-v083/saved-dark.png) · [测试报告](docs/TEST_REPORT.md)。截图使用隔离环境中的示例内容。

> 访客共用本机摘录库，登录后各自保存。项目访问权限仍然生效。移除摘录不会改变原对话。删除原对话会一并移除关联摘录和备注，已创建的分支会保留。升级前请退出应用并备份本地数据目录。

## v0.8.2 提示词库与模型快选

在工作台、对话或讨论室按 `Ctrl + /` 打开提示词库。用内置的 11 个模板起步，也可以把正在写的内容存成自己的模板。

| 工作台 | 填写变量与预览 |
| --- | --- |
| [![快捷卡片与提示词库入口](docs/screenshots/prompts-v082/home.png)](docs/screenshots/prompts-v082/home.png) | [![从模板生成产品方案提示词](docs/screenshots/prompts-v082/library.png)](docs/screenshots/prompts-v082/library.png) |

- 把「请给 {{读者}} 写一份关于 {{主题}} 的简报」保存一次，每次只填写读者和主题。支持按名称或正文查找、收藏、复制和另存为新模板。
- 用 `Ctrl + Enter` 将预览插入草稿。已有内容时默认追加，可手动选择替换。检查后再发送。访客共用本机模板，登录后使用各自的个人模板库。
- 在普通对话的首页直接搜索和选择模型，只影响即将创建的对话。多智能体任务沿用团队配置。把指针移到之前的提问上，可将原文追加到输入框继续编辑。

[提示词库操作说明](docs/PROMPTS.md) · [深色预览](docs/screenshots/prompts-v082/dark.png)

## v0.8.1 本地账户与用户状态

从左下角头像进入[登录与注册](#本地账户与数据)。第一位用户是本机超级管理员。多人共用同一工作区时，管理员可以在「用户状态管理 → 注册与邮件」开启「审核后登录」，再从「待审核」逐一处理申请。

![用户状态管理，显示本机账户、待审核申请和有效会话](docs/screenshots/accounts-v081/admin.png)

截图中的账户来自隔离测试环境。展开一位用户，可以查看最近登录、有效会话、邮箱验证与双重验证状态，也可以让对方下线、限时停用或恢复使用。管理范围仅限当前本地数据库。

需要用邮箱找回密码时，由超级管理员配置发件邮箱，再由用户验证各自的收件地址。离线用户仍可使用一次性恢复码。详见[账户和邮件设置](docs/ACCOUNTS.md)。

## v0.8.0 多模型讨论室

想让几个模型一起写一段 100 字以内的介绍？选「内容创作」，填写受众和要求，指定最后负责定稿的模型。发起前可以检查发送范围、预计调用次数和预算。讨论结束后，直接复制成稿，或从时间线核对每一轮的审阅意见。

| 发起讨论 | 查看答案 |
| --- | --- |
| ![四种讨论方向、参与模型与评审配置](docs/screenshots/discussion/editor.png) | ![最终答案、字符数及每个模型的状态](docs/screenshots/discussion/answer.png) |

截图来自本地测试环境，模型回复和用量为接口测试样例。实际结果由你选择的模型产生。

- **方案决策**会比较候选方案的成本、收益和改选条件。**风险审查**会检查失败情景及验证办法。开放问题可以直接选**综合讨论**。
- 在「最终答案」点「继续追问」，先检查可编辑的原议题和公开结论，确认后再发送。也可从历史记录复用模型和预算。
- 用 `Ctrl + K` 搜索本地对话正文、项目、工作流和任务。用 `Alt + ← / →` 前后导航，`Ctrl + Shift + F` 切换专注模式。

</details>

## 从一个目标开始

> 为下周的产品发布做一次评审。先梳理需求，再从用户体验和技术风险两个角度分析，最后给出发布建议和需要解决的问题。

- **只做一次**，在首页选择「任务 · 多智能体」，输入目标。总指挥会根据任务选择成员，汇总讨论并给出执行方案。你可以批准、拒绝或要求重新讨论。
- **每次发布都要做**，在「工作流」中保存步骤和依赖。下次只要换一个目标，就能复用评审流程。点击依赖图上的任一步骤，可以查看提示词和上下游关系。

| 智能体团队 | 工作流依赖图 |
| --- | --- |
| [![总指挥的职责、模型绑定与工具权限](docs/screenshots/workbench/agents.png)](docs/screenshots/workbench/agents.png) | [![用户影响与技术风险两个分支汇入发布评审的示例](docs/screenshots/workbench/workflow.png)](docs/screenshots/workbench/workflow.png) |

工作流按依赖顺序执行模型步骤。需要读写文件、运行命令或使用外部工具时，请使用「任务」模式。截图中的「产品发布评审」是自定义工作流示例。

## AI 技能中心

把常用流程装进本地工作台。在「技能市场」查看来源、使用示例和权限，审核后安装。在「测试实验室」选择模型与执行角色，按顺序组合多个技能，还可以用同一个输入对比两个版本。

![验收测试用例的预览、权限说明和试用入口](docs/screenshots/workbench/team-sample.png)

原有的 Python 代码审查、网站开发、Excel 数据分析、市场研究、PPT 生成、数据分析、文档生成和质量检查均可继续使用。项目和工作流可以指定技能，调用记录可在 AI 控制塔中查看。图片、视频和浏览器技能用于生成拍摄清单、分镜和操作方案。

[技能中心使用说明](docs/SKILLS.md) · [20 个内置技能 ZIP](docs/AURA-Skills.zip) · [安装审核界面](docs/screenshots/workbench/skill-review.png)

## AI 控制塔

从侧栏打开「AI 控制塔」，就能在保留当前对话的同时查看任务、模型和工具调用。运行中的 Agent 排在前面，点开卡片可以追溯一次请求的阶段、耗时和用量。需要处理审批时，控制塔会带你回到原审批入口。

![两个本地模型同时输出时的 AURA AI 控制塔](docs/screenshots/workbench/tower.png)

图中两个参与者使用本机 CPU 推理，分别通过 Ollama 和 OpenAI 兼容接口连接。服务没有返回账单，也没有配置单价，所以费用显示为「未知」。Token 旁的星号表示部分调用缺少用量记录。

- **管理运行**　暂停、恢复、取消或重试任务。多模型讨论中可以单独终止一个参与者。
- **控制用量**　按模型、服务商、Agent、项目和任务查看用量，在「用量与预算」设置每日、每月、单模型或单任务上限。
- **排查故障**　从「实时事件」搜索调用记录，或在「系统健康」查看本地服务和 MCP 的检测结果。

查看[授权范围、计费口径和本地验收步骤](docs/CONTROL_TOWER.md)。模型品牌图标来自 [Lobe Icons](https://github.com/lobehub/lobe-icons)，随应用本地加载，详见[许可说明](apps/desktop/public/providers/NOTICE.txt)。

## 工作台功能

| 你想做什么 | 从哪里开始 |
| --- | --- |
| 选用本地或远程模型 | 在「模型中心」配置 Ollama、OpenAI、Anthropic、Gemini 或 OpenAI 兼容服务，测试连接并设置默认模型。 |
| 围绕文档提问 | 在「项目管理」中导入 PDF、DOCX 或 Markdown，检索相关段落，保存项目记忆。 |
| 比较不同模型的意见 | 在「模型讨论室」选择参与模型、讨论轮数和预算。交叉阅读按优点、不足、遗漏、风险和可借鉴之处分组，展开「原始公开输出」可核对原文。 |
| 管理工具调用 | 在「工具中心」按风险筛选工具、处理审批单、查看调用记录。在「MCP 管理」连接本地进程或 HTTP 服务。 |
| 追踪任务和文件变更 | 在「任务历史」检查执行步骤，在「工作空间」查看文件、写入前备份和操作记录。 |
| 切换页面或找回对话 | 按 **Ctrl + K** 打开快速查找。按 **Esc** 返回原页面。 |

## 快速开始

使用上方安装包的用户可以跳过这一节。以下命令用于从源码运行项目，适用于 Windows PowerShell。准备好 Git、Python 3.13 和 Node.js 22。开发模式可直接在浏览器中运行，无需安装 Rust。

### 1. 获取项目

任选一个仓库。两个地址使用相同的本地目录名。

```powershell
git clone https://github.com/Dujiang777/AURA-AI.git AURA-AI
```

```powershell
git clone https://gitee.com/du-jiangjiang/aura-ai.git AURA-AI
```

### 2. 安装依赖

```powershell
Set-Location AURA-AI
py -3.13 -m venv backend/.venv
.\backend\.venv\Scripts\python.exe -m pip install -e "./backend[dev]"
npm.cmd --prefix apps/desktop ci
```

### 3. 启动工作台

从项目根目录打开两个 PowerShell 窗口。第一个运行本地服务，首次启动会自动执行数据库迁移。

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

第二个窗口启动前端。

```powershell
npm.cmd --prefix apps/desktop run dev
```

打开 [localhost:1420](http://localhost:1420)，确认侧栏显示「本地服务在线」。进入「模型中心」添加服务，测试连接并保存，然后回到「最近对话」发送第一条消息。

> **升级已有安装**　先等运行中的任务结束，停止旧服务。保留原数据目录，更新前后端依赖后重启。如果使用了 `AURA_DATA_DIR`，请让两个终端指向同一目录。详见[升级步骤](docs/ACCOUNTS.md)。

## 本地账户与数据

点击左下角头像即可登录、注册或打开设置。登录和注册都在当前工作台内完成。

| 登录账户 | 创建本地账户 |
| --- | --- |
| [![登录弹窗与 Passkey 入口](docs/screenshots/accounts-v081/login.png)](docs/screenshots/accounts-v081/login.png) | [![本地注册弹窗，邮箱可选，密码至少 8 个字符](docs/screenshots/accounts-v081/register.png)](docs/screenshots/accounts-v081/register.png) |

- **账户可选**。未登录也能使用本地工作台。首个注册账户为本机超级管理员，邮箱可选，密码长度为 **8–128 个字符**。请单独保管一次性恢复码。
- **身份与权限**。从「设置」管理多因素验证、Passkey、设备会话和通知。授权用户还能管理角色、团队和项目访问权限。
- **对局与派单**。未登录时保存在本机共享区，登录后按账户隔离。转交会在新工单中保存用户确认的资料副本，删除来源后仍会保留副本。
- **数据范围**。Windows 桌面版默认使用 `%LOCALAPPDATA%\com.aura.ai`，独立启动的后端默认使用 `%LOCALAPPDATA%\AURA-AI`。同一本地工作区的账户共享对话、任务和模型配置。需要隔离资料时，请分别使用独立的系统用户和数据目录。
- **模型请求**。注册账户不会上传工作区。使用远程模型时，参与推理的内容会发送到所选服务。模型 API Key 存入系统凭据库。

## 开发与验证

桌面端使用 Tauri 2、React 19 和 TypeScript，本地服务使用 FastAPI、SQLAlchemy 和 SQLite。数据库变更通过 Alembic 迁移。

| 路径 | 内容 |
| --- | --- |
| [apps/desktop/src](apps/desktop/src) | 工作台、账户、对话和工作流界面 |
| [apps/desktop/src-tauri](apps/desktop/src-tauri) | Windows 桌面壳与后端进程管理 |
| [backend/app](backend/app) | 本地 API、模型适配、智能体、工具和存储 |
| [backend/migrations](backend/migrations) | 数据库迁移 |
| [scripts](scripts) | 开发、浏览器验收和打包脚本 |

在项目根目录运行以下命令，检查前端构建和后端测试。

```powershell
npm.cmd --prefix apps/desktop run build
Push-Location backend
.\.venv\Scripts\python.exe -m pytest -q
Pop-Location
```

账户端到端测试使用独立数据库、内存凭据库和虚拟 Passkey 设备。浏览器环境与运行方式见[账户验收说明](docs/ACCOUNTS.md)。[真实模型自检脚本](scripts/selftest.mjs)会调用外部模型，可能产生费用。

### Windows 安装包

安装 Rust MSVC 工具链、Visual Studio Build Tools（含 C++ 和 Windows SDK）、WebView2 与 PowerShell 7 后，在项目根目录执行以下命令。

```powershell
.\backend\.venv\Scripts\python.exe -m pip install pyinstaller
pwsh ./scripts/build-installer.ps1
```

在 `apps/desktop/src-tauri/target/release/bundle/` 下选择一种安装方式即可。

- `nsis/*-setup.exe` 用于当前 Windows 用户安装。
- `msi/*_zh-CN.msi` 和 `msi/*_en-US.msi` 分别提供中文和英文安装界面。

桌面版自带前端和 Python 服务，启动后无需手动运行 Vite。Windows 默认使用 `%LOCALAPPDATA%\com.aura.ai` 保存桌面数据。浏览器开发预览若使用其他数据目录，两边的历史记录会分开显示。

## 更多文档

[系统架构](docs/ARCHITECTURE.md) · [安全设计](docs/SECURITY.md) · [开发指南](docs/DEVELOPMENT.md) · [测试报告](docs/TEST_REPORT.md) · [分阶段功能记录](docs/FEATURE-HISTORY.md) · [路线图](docs/ROADMAP.md) · [升级审查](docs/UPGRADE-AUDIT.md)

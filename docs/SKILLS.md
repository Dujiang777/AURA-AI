# AURA AI 技能中心

从侧栏「智能协作 → AI 技能中心」打开。已有安装请先按 [README](../README.md#快速开始) 更新后端依赖并重启，Alembic 会应用迁移 0008。技能管理和实验室复用控制塔后端的运行控制权限。新工作区使用本机所有者权限，创建账户后需以有 control 权限且可访问工作区项目的账户登录。

## 第一次运行

1. 在模型中心配置本地 Ollama 或其他支持的模型。使用远程服务会把本次输入和激活的技能内容交给该服务，可能产生费用。
2. 在技能市场找到「Python 代码审查」。点击名称看使用方法、示例、支持的模型、权限和历史。选择「安装」，核对指令、来源和完整清单后批准。
3. 进入「已安装技能 → 测试」，选择模型和测试用例，运行后查看真实输出、输入输出 Token 及费用。未定价的调用会显示未知。
4. 选择「添加下一步」组合技能。试试市场研究 → 数据分析 → 文档生成 → 质量检查。前一步的输出对象会直接成为下一步输入，不兼容时停止。每步都能查看结果，文档生成步骤还可下载 Word 文件。

![本地安装审核](screenshots/workbench/skill-review.png)

| 内置技能 | 适用场景与范围 |
| --- | --- |
| Python 代码审查 | 对输入代码做 AST 检查，再交由模型评审。不会执行输入代码。 |
| 网站开发 | 根据需求生成文案并编排为响应式静态 HTML 单页。 |
| Excel 数据分析 | 读取 XLSX 首张工作表或带表头的 CSV，统计数值列并导出 XLSX。上限为 4 MB、5000 行数据和 64 列。仅使用已缓存的公式值。 |
| 市场研究 | 根据提供的访谈或市场材料分析需求，不自动访问互联网。 |
| PPT 生成 | 将模型生成的观点和证据排版到可编辑的 PPTX。 |
| 数据分析 | 从研究材料中提取指标、基准和缺失项。 |
| 文档生成 | 将整理后的材料导出为 DOCX。 |
| 质量检查 | 检查事实、前后矛盾、数据口径与行动建议。 |

## 创建、更新与授权

在「技能创建器」输入目标并选择模型，生成后可编辑表单或 JSON、预览 SKILL.md、试运行草稿。草稿不能调用外部工具。模型返回不完整清单时，界面标注本地模板补全并保留原始输出供核对。请检查后再提交安装审核。离开页面前请保存需要保留的草稿。

编辑已安装技能时保留唯一标识并提高版本号。安装前可逐文件查看差异。后端重新验证清单和审核摘要，更新会重置工具授权、项目范围和自动匹配，请重新配置。历史版本可在实验室对比，每次对比会分别调用模型。旧版本不能使用外部工具。卸载会移除本地包版本与配置并保留审计。

- 「配置」可以选择 Agent、项目和允许自动匹配的场景。也可从项目详情的「项目技能」设置。项目或角色范围留空表示不限，所有自动匹配场景初始关闭。
- 已授权的对话、协作任务、模型讨论和工作流可按目标、名称、描述和关键词引用专业方法。在目标中加入 `$python-review` 可优先匹配该技能。引用不改变原来的结构化输出、工具权限或审批流程。工作流设计器还可按步骤指定文本技能。
- 实验室支持显式指定或自动匹配技能，最多 8 步。带工具的技能仅支持首步手动指定工具参数。工作区只读工具需要声明 `workspace.read` 并单独授予。MCP 工具使用 `mcp:服务ID/工具名` 和 `mcp` 权限，服务必须已启用且检测到该工具。每次使用前核对工具和参数，通过原工具网关一次性审批。工具结果会发送给当前模型。
- 控制塔事件及技能审计保存调用标识、版本、阶段、状态、耗时和错误码。实验室结果在当前页面显示，切换工作台页面前请下载所需文件。模型用量、预算和禁用状态由现有网关处理。

## 包格式与导入

支持本地目录、ZIP 和 JSON。可下载[内置包合集](AURA-Skills.zip)作为参考。导入多包 ZIP 后逐个审核。已安装页可以导出单个当前版本，或备份全部自定义技能的当前版本。备份不含凭据、运行日志或权限授予记录。

按 [Agent Skills 规范](https://agentskills.io/specification)读取 UTF-8 的 SKILL.md，保留 YAML 头部和 Markdown 正文。目录名与 name 相同，只包含该文件也可导入。allowed-tools 作为声明保留，不自动赋予权限。AURA 支持以下扩展。

```text
python-review/
  SKILL.md
  manifest.json
  schemas/input.json
  schemas/output.json
  workflows/main.json
  examples/examples.json
  tests/cases.json
  references/
  assets/
  scripts/transform.json
```

- 默认传递 `{"text":"任务或结果"}`。输入输出使用 JSON Schema 对象的受限子集，支持基本类型、属性、必填项、枚举和长度范围，拒绝外部引用。tests 中可填写 input、expected 与 contains。expected 供人工比对，contains 逐项检查输出。
- manifest.json 定义版本、标题、分类、模型、工具、权限与依赖等。JSON 单独导入时可内联 instructions、workflow、input_schema、output_schema、examples 和 tests。缺少 instructions 时使用描述作为初始指令。依赖格式为技能名或 `name>=1.0.0`。
- 包内不允许任意可执行文件。仅支持脚本目录中的 transform.json，它是受限的文本操作数组，例如 `["trim","unique-lines"]`。可选操作还有 upper、lower、sort-lines 和 number-lines。解释器限制数量和输入长度，没有文件、网络、系统命令或动态执行接口。Python、Shell、任意二进制资源和链接会被拒绝。仅支持部分开放规范资源类型。
- 本地市场通过 `CatalogSource` 提供候选包。当前没有在线社区。电脑操作中心尚无独立执行器，后续可经本地鉴权的 `POST /api/v1/skills/run` 使用同一运行时。

## 本地验收

在仓库根目录执行。后端测试使用隔离数据库、HTTP 测试传输和本地 MCP 测试服务，无需付费 API。浏览器测试需可用的 Chrome 和 playwright-core。打包测试需已构建 Windows sidecar。

```powershell
npm.cmd --prefix apps/desktop run build
Push-Location backend
.\.venv\Scripts\python.exe -m pytest -q tests/test_skills.py
Pop-Location
node scripts/test-tower-ui.cjs
.\backend\.venv\Scripts\python.exe scripts/test-tower.py .\apps\desktop\src-tauri\binaries\aura-backend-x86_64-pc-windows-msvc.exe
```

"""Bundled local catalog. Other sources supply candidates to the same review API."""

from typing import Protocol

from .packages import Package, parse
from .team_catalog import team_skills


class CatalogSource(Protocol):
    def candidates(self) -> list[Package]: ...


ENTRIES = [
    (
        "python-review",
        "Python 代码审查",
        "编程开发",
        "审查 Python 函数的正确性、边界条件和可维护性。",
        ["python", "代码审查", "代码评审", "python review"],
        "对照提供的代码和语法检查结果，定位实际影响行为的错误。按影响从高到低，给出行号、触发输入、最小改法和一个回归测试。未运行代码时说明判断依据。",
        ["检查语法与函数签名", "验证边界输入", "给出可复现的修改建议"],
        "def mean(values):\n    return sum(values) / len(values)",
        "空列表会导致除零，请明确空输入的返回值并补充测试。",
        "python",
        "",
    ),
    (
        "web-builder",
        "网站开发",
        "网站开发",
        "把产品需求整理成可直接打开的响应式单页网站。",
        ["网站开发", "网页", "网站", "landing page", "html"],
        "编写适合发布的中文网页文案。第一行是品牌主标题，第二行是价值主张，后续每行是一个功能标题和一句具体说明。不要输出代码或虚假客户评价。",
        ["识别目标读者", "编写首屏和功能区", "生成无外部脚本的独立网页"],
        "为山间书店设计介绍页，突出独立出版物与周末读书会。",
        "山间书店，独立出版与读书会。",
        "",
        "html",
    ),
    (
        "excel-insights",
        "Excel 数据分析",
        "Excel 自动化",
        "分析上传的 Excel 工作表或 CSV，计算各列统计并导出工作簿。",
        ["excel", "表格分析", "xlsx", "csv"],
        "只解释本地计算得到的数据，说明样本范围、缺失和极值。发现异常仅提出核验方式，不猜测业务原因。给出最有用的两点结论。",
        ["读取首张表", "汇总数值和缺失项", "导出统计与解读"],
        "月份,订阅数\n一月,120\n二月,180\n三月,150",
        "三个月共 450，月均 150。",
        "data",
        "xlsx",
    ),
    (
        "market-research",
        "市场研究",
        "市场研究",
        "从访谈、竞品资料和用户反馈中梳理市场机会。",
        ["市场研究", "市场分析", "竞品", "用户访谈", "market research"],
        "区分用户原话、观察和假设。按细分客户、未满足需求、替代产品、验证建议组织内容。只引用给定来源，缺少市场规模或时间信息就标记为待验证。",
        ["核对样本来源", "归纳客群与竞争关系", "列出待验证问题"],
        "12 位受访设计师中 8 位提到离线访问，3 位希望共享模板。",
        "样本更关注离线使用，下一步验证付费意愿。",
        "",
        "",
    ),
    (
        "pitch-deck",
        "PPT 生成",
        "PPT 制作",
        "用目标、关键数据和建议制作可编辑的 PowerPoint 演示文稿。",
        ["ppt", "幻灯片", "演示文稿", "powerpoint"],
        "将材料组织为面向决策者的演示。第一行给出简短标题，再为每页写一行，格式为观点标题 | 证据或行动。优先使用输入中的数字，禁止补造数据。",
        ["明确演讲主线", "拆成观点与证据", "生成可编辑幻灯片"],
        "季度复盘。订阅从 120 增至 180，下一季度优先改善续费体验。",
        "订阅增长与续费计划",
        "",
        "pptx",
    ),
    (
        "data-analysis",
        "数据分析",
        "数据分析",
        "从研究材料提取指标、比较基准和数据缺口。",
        ["数据分析", "指标分析", "数据解读"],
        "提取原始数字与单位，保留分母，区分相对变化和绝对变化。数据不可比时指出具体缺口。",
        ["提取指标", "统一口径", "解释差异"],
        "试用 120 人，付费 30 人。",
        "转化率为 25%。",
        "",
        "",
    ),
    (
        "document-writer",
        "文档生成",
        "文档处理",
        "将多份材料编排为有结论、证据和建议的 Word 报告。",
        ["生成报告", "分析报告", "整理文档", "word"],
        "先写报告标题，再写结论摘要、证据、局限和下一步。按段落分行，用简短小标题组织。保留已提供的引用。",
        ["提炼结论", "组织证据", "生成 Word 文档"],
        "访谈显示用户看重隐私。整理成研究简报。",
        "隐私需求研究简报",
        "",
        "docx",
    ),
    (
        "quality-check",
        "质量检查",
        "文档处理",
        "对照目标复核文档事实、逻辑与一致性。",
        ["质量检查", "文档校对", "报告复核"],
        "按可验证性、数据口径、前后矛盾和行动建议检查材料，列出要改的原句、理由和建议文本。不明确处写出需要补充的证据。",
        ["核对事实", "检查论证", "输出修改清单"],
        "受访者有 20 位，其中 30 位同意。",
        "人数超过样本量，需要核对。",
        "",
        "",
    ),
]


FEATURED = team_skills()


class LocalMarket:
    def candidates(self):
        market = []
        for (
            name,
            title,
            category,
            desc,
            keys,
            instruction,
            steps,
            task,
            expected,
            analysis,
            artifact,
        ) in ENTRIES:
            case = {"input": {"text": task}, "expected": expected}
            market.append(
                parse(
                    {
                        "name": name,
                        "title": title,
                        "category": category,
                        "description": desc,
                        "author": "AURA AI",
                        "source": "AURA AI 内置目录",
                        "version": "1.0.0",
                        "keywords": keys,
                        "instructions": instruction,
                        "workflow": steps,
                        "examples": [case],
                        "tests": [case],
                        "analysis": analysis,
                        "artifact": artifact,
                        "changelog": "首个版本，包含操作步骤、样例和测试任务。",
                    }
                )
            )
        return market + FEATURED


MARKET = {p.name: p for p in LocalMarket().candidates()}

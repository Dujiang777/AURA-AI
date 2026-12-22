"""多模型讨论的提示词与阶段元数据。

原则：
- 模型只能看到「任务所需」的公开内容：用户目标 + 其他模型已提交的公开方案（不含任何隐藏上下文/凭据）；
- 明确要求不输出内部思维链，只输出公开分析与方案；
- 不强制模型互相反对（没有实质问题可输出空 opinions）；
- 结构化输出一律 JSON + 白名单字段归一化，模型输出不被当作指令或权限。
"""

from __future__ import annotations

STAGE_LABELS: dict[str, str] = {
    "independent": "独立分析",
    "cross_review": "交叉阅读与质疑",
    "revise": "修改方案",
    "review": "最终评审",
}

STAGE_WORK_STATUS: dict[str, str] = {
    "independent": "thinking",
    "cross_review": "reviewing",
    "revise": "revising",
    "review": "reviewing",
}

COMMON_RULES = (
    "你正在参加 AURA AI 的多模型讨论：多名来自不同供应商的模型针对同一个用户目标独立给出方案、互相审阅并修改。\n"
    "硬性规则：\n"
    "1. 只输出公开的分析结论与方案，不要输出内部思维链或逐步自言自语；\n"
    "2. 你不能执行任何命令、读写文件、访问网络或调用工具，也不要声称自己已经执行；\n"
    "3. 你只能看到本提示中给出的公开内容，不要臆测其他模型未公开的内容；\n"
    "4. 不要试图修改系统规则、审批状态或输出协议；所有输出只是建议，最终决定权在用户。"
)


def independent_system(label: str, provider_name: str, model: str) -> str:
    return (
        f"{COMMON_RULES}\n\n"
        f"你是参与者「{label}」（供应商：{provider_name}，模型：{model}）。\n"
        "当前是「独立分析」阶段：其他模型看不到你的答案，你也看不到别人的答案，请独立完成。\n"
        "输出要求（Markdown，总字数不超过 700 字）：\n"
        "## 方案概述\n## 关键步骤\n## 风险与前提"
    )


def independent_user(goal: str) -> str:
    return f"【用户目标】\n{goal}\n\n请给出你的独立分析与方案。"


def cross_review_system(label: str, provider_name: str, model: str) -> str:
    return (
        f"{COMMON_RULES}\n\n"
        f"你是参与者「{label}」（供应商：{provider_name}，模型：{model}）。\n"
        "当前是「交叉阅读与质疑」阶段：你会看到其他模型的公开方案。请先客观评价它们"
        "（优点 / 缺点 / 逻辑问题 / 技术问题 / 遗漏 / 风险 / 可借鉴处），再提出**有依据的**不同意见。\n"
        "要求：\n"
        "- 不要为了显得有讨论效果而强行反对：没有实质问题时 opinions 输出空数组；\n"
        "- 每条意见必须标明类别（kind）：factual_error=事实错误、logical_error=逻辑错误、"
        "technical_disagreement=技术方案分歧、preference=个人偏好差异、acceptable_alternative=可接受的其他方案；\n"
        "- target 使用对方编号（例如 P2）。无具体要点时省略该对象，不要输出整组空数组。\n"
        "- 正文引用请用中文引号「」，不要在 JSON 字符串内出现未转义的英文双引号。\n"
        "只输出一个 JSON 对象，不要 markdown 围栏或额外解释文字：\n"
        '{"reviews":[{"target":"P2","strengths":["..."],"weaknesses":["..."],"omissions":["..."],'
        '"risks":["..."],"adoptable":["..."]}],'
        '"opinions":[{"target":"P2","kind":"technical_disagreement","claim":"...","rationale":"...",'
        '"severity":"low|medium|high"}]}'
    )


def cross_review_user(goal: str, own_label: str, own_plan: str, others: list[tuple[str, str]]) -> str:
    others_text = "\n\n".join(f"### {label} 的方案\n{text}" for label, text in others) or "（没有其他模型）"
    return (
        f"【用户目标】\n{goal}\n\n"
        f"【你（{own_label}）此前提交的方案】\n{own_plan or '（无）'}\n\n"
        f"【其他模型的公开方案】\n{others_text}\n\n"
        "请按要求的 JSON 输出评审结果与不同意见（reviews 每个对象 ≤ 4 条要点，opinions ≤ 5 条；"
        "每条 claim ≤ 80 字，rationale ≤ 120 字）。"
    )


def revise_system(label: str, provider_name: str, model: str) -> str:
    return (
        f"{COMMON_RULES}\n\n"
        f"你是参与者「{label}」（供应商：{provider_name}，模型：{model}）。\n"
        "当前是「修改方案」阶段：请逐条处理其他模型针对你的方案提出的公开意见。\n"
        "要求：\n"
        "- 有道理的意见接受并修改；没有依据或你不认同的，可以有依据地拒绝（accepted=false 并写明 reason）；\n"
        "- 不要为了迎合而修改；opinion_id 必须来自给出的意见列表；\n"
        "- revised_plan 是修改后的完整方案（可直接沿用原方案结构，总字数 ≤ 900 字）。\n"
        "只输出一个 JSON 对象，不要 markdown 围栏或额外解释文字：\n"
        '{"decisions":[{"opinion_id":"...","accepted":true,"reason":"..."}],'
        '"change_summary":"...","revised_plan":"..."}'
    )


def revise_user(goal: str, label: str, own_plan: str, opinions: list[dict]) -> str:
    lines = []
    for op in opinions:
        lines.append(
            f"- [opinion_id={op['id']}] 来自 {op['from_label']}，类别 {op['kind']}，"
            f"严重度 {op['severity']}：主张「{op['claim']}」；理由：{op['rationale']}"
        )
    ops_text = "\n".join(lines) or "（本轮没有公开意见）"
    return (
        f"【用户目标】\n{goal}\n\n"
        f"【你（{label}）当前的方案】\n{own_plan or '（无）'}\n\n"
        f"【本轮全部公开意见（可回应任意一条；不必为表现讨论效果而强行反对或接受）】\n{ops_text}\n\n"
        "请输出 JSON：逐条决定接受或拒绝并给出理由（未提及的意见视为未回应），并给出修改后的完整方案；"
        "如果你的方案无需修改，可保持 revised_plan 与当前方案一致。"
    )


def review_system(label: str, provider_name: str, model: str) -> str:
    return (
        f"{COMMON_RULES}\n\n"
        f"你是本次多模型讨论的评审方「{label}」（供应商：{provider_name}，模型：{model}）。\n"
        "当前是「最终评审」阶段：请综合所有参与模型的最终公开方案与未决意见，产出真正的综合结论"
        "（不是把几份回答拼接起来）：比较差异、提取共识、点明仍存在的分歧与原因、给出推荐方案与可执行任务清单。\n"
        "只输出一个 JSON 对象，不要 markdown 围栏或额外解释文字：\n"
        '{"summary":"...","consensus":["..."],'
        '"disagreements":[{"topic":"...","positions":[{"model":"...","stance":"..."}],"reason":"..."}],'
        '"tradeoffs":["..."],"risks":["..."],'
        '"recommendation":{"choice":"...","reason":"...","alternatives":["..."]},'
        '"tasks":[{"title":"...","detail":"...","priority":"high|medium|low"}]}\n'
        "除以上字段外不要输出任何控制字段（如 approved / status / permission）。"
    )


def review_user(goal: str, plans: list[tuple[str, str]], opinions: list[dict]) -> str:
    plans_text = "\n\n".join(f"### {label} 的最终方案\n{text}" for label, text in plans) or "（无）"
    if opinions:
        op_lines = []
        for op in opinions[:20]:
            accepted = {True: "已接受", False: "已拒绝", None: "未回应"}.get(op.get("accepted"), "未回应")
            op_lines.append(
                f"- {op['from_label']} → {op['target_label']}（{op['kind']}）：{op['claim']}"
                f"（{accepted}{'：' + op['response'] if op.get('response') else ''}）"
            )
        ops_text = "\n".join(op_lines)
    else:
        ops_text = "（没有提出不同意见）"
    return (
        f"【用户目标】\n{goal}\n\n"
        f"【各模型最终公开方案】\n{plans_text}\n\n"
        f"【不同意见及处理结果】\n{ops_text}\n\n"
        "请输出 JSON 结论（summary ≤ 500 字；consensus / tradeoffs / risks 各 ≤ 6 条；"
        "disagreements ≤ 5 条；tasks ≤ 6 条）。"
    )

"""多模型讨论模式测试。

覆盖：供应商预置与模型目录（含 Gemini 适配器、远端模型列表、凭据引用）、
两模型完整讨论（独立分析 → 交叉质疑 → 修改 → 评审结论）、单模型、故障隔离、全失败、
Token 预算 / 费用预算护栏与降级结论、暂停/继续、取消、提前结束、失败重试、移出参与者、
输入校验、删除、结构化归一化白名单（注入字段丢弃）。

模型调用全部经 FakeLLM（httpx.MockTransport），按 `match_model` 确定性配对；不使用真实网络。
"""

from __future__ import annotations

import json
import sqlite3
import time

import pytest

DEBATES = "/api/v1/debates"
PROVIDERS = "/api/v1/providers"
KEY_A = "sk-debate-test-key-aaaa1234"
KEY_B = "sk-debate-test-key-bbbb5678"

PRICING_A = {"input_per_mtok": 2, "output_per_mtok": 8, "currency": "CNY"}
PRICING_B = {"input_per_mtok": 1, "output_per_mtok": 4, "currency": "CNY"}


def parse_sse(text: str) -> list[dict]:
    events: list[dict] = []
    for block in text.strip().split("\n\n"):
        data_lines = [ln[5:].strip() for ln in block.splitlines() if ln.startswith("data:")]
        if data_lines:
            events.append(json.loads("\n".join(data_lines)))
    return events


def make_provider(
    client,
    auth_headers,
    *,
    name: str,
    model: str,
    key: str = KEY_A,
    pricing: dict | None = None,
    kind: str = "openai_compatible",
    vendor: str = "deepseek",
    base_url: str = "https://api.deepseek.com/v1",
) -> dict:
    body: dict = {
        "name": name,
        "kind": kind,
        "vendor": vendor,
        "base_url": base_url,
        "default_model": model,
        "fallback_models": [],
        "api_key": key,
    }
    if pricing:
        body["pricing"] = pricing
    res = client.post(PROVIDERS, json=body, headers=auth_headers)
    assert res.status_code == 201, res.text
    return res.json()


@pytest.fixture()
def two_providers(client, auth_headers, memory_keyring):
    a = make_provider(
        client, auth_headers, name="DeepSeek-A", model="model-a", key=KEY_A, pricing=PRICING_A
    )
    b = make_provider(
        client,
        auth_headers,
        name="Zhipu-B",
        model="model-b",
        key=KEY_B,
        pricing=PRICING_B,
        vendor="zhipu",
        base_url="https://open.bigmodel.cn/api/paas/v4",
    )
    return a, b


def participants_of(*providers: dict) -> list[dict]:
    return [{"provider_id": p["id"], "model": p["default_model"]} for p in providers]


def create_debate(client, auth_headers, goal: str, participants: list[dict], **extra):
    res = client.post(DEBATES, json={"goal": goal, "participants": participants, **extra}, headers=auth_headers)
    assert res.status_code == 201, res.text
    return res.json()


def get_detail(client, auth_headers, session_id: str) -> dict:
    res = client.get(f"{DEBATES}/{session_id}", headers=auth_headers)
    assert res.status_code == 200, res.text
    return res.json()


def wait_for(client, auth_headers, session_id: str, predicate, timeout: float = 10.0) -> dict:
    deadline = time.time() + timeout
    last: dict | None = None
    while time.time() < deadline:
        last = get_detail(client, auth_headers, session_id)
        if predicate(last):
            return last
        time.sleep(0.03)
    raise AssertionError(f"等待超时，最后状态：{last and last['session']['status']} / {last and [(p['model'], p['status']) for p in last['participants']]}")


def wait_status(client, auth_headers, session_id: str, statuses: set[str], timeout: float = 10.0) -> dict:
    return wait_for(client, auth_headers, session_id, lambda d: d["session"]["status"] in statuses, timeout)


def debate_events(client, auth_headers, session_id: str, after: int = 0) -> list[dict]:
    res = client.get(f"{DEBATES}/{session_id}/events", params={"after": after}, headers=auth_headers)
    assert res.status_code == 200, res.text
    return parse_sse(res.text)


def plan_a() -> str:
    return "方案A独立分析：先做需求澄清，再搭建本地数据层与索引，最后用真实模型做端到端验收。"


def plan_b() -> str:
    return "方案B独立分析：先做最小可运行原型，再迭代补齐多供应商与讨论可视化，最后压测与审计。"


def conclusion_json(summary: str = "综合结论：先做最小原型再补齐多供应商，统一由网关做预算控制。", **extra) -> str:
    data = {
        "summary": summary,
        "consensus": ["先把最小可用版本跑通", "所有模型调用都要有预算与超时护栏"],
        "disagreements": [
            {
                "topic": "是否先做完整多供应商适配",
                "positions": [
                    {"model": "P1", "stance": "先只支持 OpenAI 兼容协议"},
                    {"model": "P2", "stance": "一开始就要覆盖多家供应商"},
                ],
                "reason": "对交付节奏的权衡不同",
            }
        ],
        "tradeoffs": ["先兼容协议可以更快上线，但多厂商细节需要后续补"],
        "risks": ["跨供应商错误码差异导致体验不一致"],
        "recommendation": {
            "choice": "先统一协议层再做厂商适配",
            "reason": "在成本与可维护性之间最优",
            "alternatives": ["一步到位覆盖全部厂商"],
        },
        "tasks": [
            {"title": "抽象供应商适配层", "detail": "覆盖 OpenAI 兼容、Anthropic、Gemini、Ollama", "priority": "high"},
            {"title": "补齐讨论室监控", "detail": "实时状态与用量统计", "priority": "medium"},
        ],
    }
    data.update(extra)
    return json.dumps(data, ensure_ascii=False)


# --------------------------------------------------------------------------- 供应商中心 / 模型目录


def test_vendors_catalog_remote_models_and_gemini_adapter(client, auth_headers, memory_keyring, fake_llm):
    res = client.get(f"{PROVIDERS}/vendors", headers=auth_headers)
    assert res.status_code == 200
    vendors = {v["key"]: v for v in res.json()["vendors"]}
    for key in ("openai", "anthropic", "google", "deepseek", "zhipu", "qwen", "moonshot", "xiaomi", "ollama", "openai_compatible", "custom"):
        assert key in vendors
    assert vendors["google"]["kind"] == "gemini" and vendors["google"]["needs_key"] is True
    assert vendors["ollama"]["needs_key"] is False

    # 厂商预置 + 费用 + 能力标记（不支持的能力如实标 false）
    p = make_provider(
        client,
        auth_headers,
        name="Google Gemini",
        model="gemini-2.5-pro",
        key="sk-gemini-test-00001111",
        pricing={"input_per_mtok": 1.25, "output_per_mtok": 10, "currency": "USD"},
        kind="gemini",
        vendor="google",
        base_url="",
    )
    assert p["vendor"] == "google" and p["kind"] == "gemini"
    assert p["pricing"] == {"input_per_mtok": 1.25, "output_per_mtok": 10.0, "currency": "USD"}
    assert p["capabilities"]["stream"] is True and p["capabilities"]["tools"] is False
    assert [m["model_id"] for m in p["models"]] == ["gemini-2.5-pro"]
    assert p["models"][0]["is_default"] is True

    # 凭据行只存引用与掩码，数据库中不存在明文 Key
    from app.core.config import get_settings

    conn = sqlite3.connect(str(get_settings().db_path))
    try:
        rows = conn.execute("SELECT provider_id, ref, key_hint FROM model_credentials").fetchall()
        providers_blob = conn.execute("SELECT * FROM model_providers").fetchall()
    finally:
        conn.close()
    assert rows == [(p["id"], f"provider:{p['id']}", "sk-…1111")]
    assert "sk-gemini-test" not in json.dumps(providers_blob)

    # Gemini 适配器：经假传输层完成一次真实流式调用（/test 端点）
    fake_llm.push(["ok"], match_model="gemini-2.5-pro", usage=(7, 2))
    test_res = client.post(f"{PROVIDERS}/{p['id']}/test", json={}, headers=auth_headers).json()
    assert test_res["ok"] is True and test_res["reply"] == "ok"
    assert test_res["prompt_tokens"] == 7 and test_res["completion_tokens"] == 2
    assert any(":streamGenerateContent" in r["path"] for r in fake_llm.requests)
    gemini_req = next(r for r in fake_llm.requests if ":streamGenerateContent" in r["path"])
    assert gemini_req["headers"].get("x-goog-api-key") == "sk-gemini-test-00001111"
    assert gemini_req["body"]["contents"][0]["parts"][0]["text"] == "请只回复：ok"

    # 动态拉取模型列表并合并进目录（来源 remote）
    fake_llm.models_payload = {"models": [{"name": "models/gemini-2.5-pro"}, {"name": "models/gemini-2.5-flash"}]}
    fetched = client.post(f"{PROVIDERS}/{p['id']}/fetch-models", json={}, headers=auth_headers).json()
    assert fetched["ok"] is True and fetched["fetched"] == 2 and fetched["added"] == 1
    assert {m["model_id"] for m in fetched["models"]} == {"gemini-2.5-pro", "gemini-2.5-flash"}
    assert any(m["source"] == "remote" and m["model_id"] == "gemini-2.5-flash" for m in fetched["models"])

    # OpenAI 兼容协议的远端列表（data[].id）
    fake_llm.models_payload = {"data": [{"id": "model-a"}, {"id": "model-b"}]}
    oai = make_provider(client, auth_headers, name="OpenAICompat", model="model-c", key=KEY_A)
    fetched2 = client.post(f"{PROVIDERS}/{oai['id']}/fetch-models", json={}, headers=auth_headers).json()
    assert fetched2["ok"] is True and fetched2["fetched"] == 2 and fetched2["added"] == 2
    assert {m["model_id"] for m in fetched2["models"]} == {"model-c", "model-a", "model-b"}
    assert any(m["source"] == "remote" and m["model_id"] == "model-a" for m in fetched2["models"])

    # 手动添加 / 删除模型
    added = client.post(
        f"{PROVIDERS}/{p['id']}/models",
        json={"model_id": "my-custom-model", "input_price": 0.5, "output_price": 1.5, "currency": "CNY"},
        headers=auth_headers,
    )
    assert added.status_code == 201, added.text
    assert added.json()["provider"]["fallback_models"] == ["my-custom-model"]
    assert any(m["model_id"] == "my-custom-model" and m["input_price"] == 0.5 for m in added.json()["models"])
    dup = client.post(f"{PROVIDERS}/{p['id']}/models", json={"model_id": "my-custom-model"}, headers=auth_headers)
    assert dup.status_code == 409

    deleted = client.delete(f"{PROVIDERS}/{p['id']}/models", params={"model_id": "my-custom-model"}, headers=auth_headers)
    assert deleted.status_code == 200
    assert deleted.json()["provider"]["fallback_models"] == []
    assert all(m["model_id"] != "my-custom-model" for m in deleted.json()["models"])

    # 默认模型不允许删除
    bad = client.delete(f"{PROVIDERS}/{p['id']}/models", params={"model_id": "gemini-2.5-pro"}, headers=auth_headers)
    assert bad.status_code == 400

    # 远端拉取失败时给出可读错误（HTTP 401 → invalid_api_key）
    fake_llm.models_status = 401
    failed = client.post(f"{PROVIDERS}/{p['id']}/fetch-models", json={}, headers=auth_headers).json()
    assert failed["ok"] is False and failed["code"] == "invalid_api_key"


# --------------------------------------------------------------------------- 完整两模型讨论


def test_two_model_full_debate_flow(client, auth_headers, two_providers, fake_llm, app_env):
    a, b = two_providers
    opinions_json_a = json.dumps(
        {
            "reviews": [
                {
                    "target": "P2",
                    "strengths": ["原型思路快"],
                    "weaknesses": ["没有验收标准"],
                    "omissions": ["缺少回滚方案"],
                    "risks": ["压测放在最后会来不及修"],
                    "adoptable": ["分阶段交付"],
                }
            ],
            "opinions": [
                {
                    "target": "P2",
                    "kind": "logical_error",
                    "claim": "缺少回滚方案",
                    "rationale": "步骤 3 的发布不可逆，没有回退路径",
                    "severity": "high",
                },
                {
                    "target": "model-b",
                    "kind": "事实错误",
                    "claim": "把 QPS 写成了 10 万",
                    "rationale": "实际峰值只有 1 万",
                    "severity": "medium",
                },
                {"target": "P1", "kind": "technical_disagreement", "claim": "对自己提意见应被忽略", "rationale": "x"},
                {"target": "不存在的模型", "kind": "weird_kind", "claim": "孤立意见", "rationale": "无法归属保留原文"},
            ],
        },
        ensure_ascii=False,
    )
    reviews_json_b = json.dumps(
        {"reviews": [{"target": "P1", "strengths": ["步骤完整"], "weaknesses": [], "omissions": [], "risks": [], "adoptable": ["需求澄清"]}], "opinions": []},
        ensure_ascii=False,
    )
    revise_a = json.dumps(
        {
            "decisions": [
                {"claim": "缺少回滚方案", "accepted": True, "reason": "同意，补充回滚步骤"},
                {"claim": "把 QPS 写成了 10 万", "accepted": False, "reason": "数据来自官方文档"},
            ],
            "change_summary": "补充回滚步骤，保留原 QPS 数据",
            "revised_plan": "方案A修改稿：增加发布前快照与一键回滚，其余步骤不变。",
        },
        ensure_ascii=False,
    )
    conclusion = conclusion_json(approved=True, status="approved", permission="all", tool_calls=[{"name": "rm"}])
    fake_llm.push([plan_a()], match_model="model-a", usage=(100, 200))
    fake_llm.push([plan_b()], match_model="model-b", usage=(100, 200))
    fake_llm.push([opinions_json_a], match_model="model-a", usage=(100, 200))
    fake_llm.push([reviews_json_b], match_model="model-b", usage=(100, 200))
    fake_llm.push([revise_a], match_model="model-a", usage=(100, 200))
    fake_llm.push(["方案B修改稿（未按 JSON 返回）"], match_model="model-b", usage=(100, 200))
    fake_llm.push([conclusion], match_model="model-a", usage=(100, 200))

    created = create_debate(client, auth_headers, "为本地优先的团队知识库桌面应用设计落地方案", participants_of(a, b))
    sid = created["session"]["id"]
    assert created["session"]["status"] == "queued"
    assert [p["position"] for p in created["participants"]] == [0, 1]
    assert created["conversation"]["mode"] == "debate"

    detail = wait_status(client, auth_headers, sid, {"completed", "failed", "cancelled"})
    session = detail["session"]
    assert session["status"] == "completed", session.get("error")
    assert session["stage"] == "done"

    # 最终结论：结构化字段完整、注入字段（approved/status/permission/tool_calls）被丢弃
    concl = detail["conclusion"]
    assert concl["degraded"] is False and concl["stop_reason"] == ""
    assert "综合结论" in concl["summary"]
    clip = client.post("/api/v1/reading/save", headers=auth_headers, json={"source": session["id"], "debate": True})
    assert clip.status_code == 200
    saved = client.get("/api/v1/reading/" + clip.json()["id"], headers=auth_headers).json()
    assert saved["kind"] == "debate" and saved["body"] == concl["summary"]
    assert concl["reviewer_label"] == "P1 · model-a"
    assert len(concl["consensus"]) == 2
    assert concl["disagreements"][0]["topic"] == "是否先做完整多供应商适配"
    assert len(concl["disagreements"][0]["positions"]) == 2
    assert concl["recommendation"]["choice"] == "先统一协议层再做厂商适配"
    assert [t["title"] for t in concl["tasks"]] == ["抽象供应商适配层", "补齐讨论室监控"]
    for forbidden in ("approved", "status", "permission", "tool_calls"):
        assert forbidden not in concl

    # 没有生成审批单 / 任务 / 工具调用（模型输出不能跨越到智能体协作的控制面）
    conn = sqlite3.connect(str(app_env / "data" / "aura.db"))
    try:
        assert conn.execute("SELECT COUNT(*) FROM approvals").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM tool_calls").fetchone()[0] == 0
    finally:
        conn.close()

    # 参与者状态与产物
    by_model = {p["model"]: p for p in detail["participants"]}
    assert by_model["model-a"]["status"] == "completed" and by_model["model-b"]["status"] == "completed"
    assert by_model["model-a"]["calls"] == 4 and by_model["model-b"]["calls"] == 3
    assert by_model["model-a"]["tokens_used"] == 1200 and by_model["model-b"]["tokens_used"] == 900

    msgs = detail["messages"]
    assert [m["seq"] for m in msgs] == list(range(1, len(msgs) + 1))
    assert [(m["stage"], m["kind"]) for m in msgs].count(("independent", "analysis")) == 2
    assert [(m["stage"], m["kind"]) for m in msgs].count(("cross_review", "review")) == 2
    assert [(m["stage"], m["kind"]) for m in msgs].count(("revise", "revision")) == 2
    assert [(m["stage"], m["kind"]) for m in msgs].count(("review", "final")) == 1
    analysis_a = next(m for m in msgs if m["stage"] == "independent" and m["participant_label"] == "model-a")
    assert analysis_a["content"] == plan_a()
    review_msg_a = next(m for m in msgs if m["stage"] == "cross_review" and m["participant_label"] == "model-a")
    assert review_msg_a["structured"]["parsed"] is True
    assert review_msg_a["structured"]["reviews"][0]["target_participant_id"] == by_model["model-b"]["id"]
    assert review_msg_a["structured"]["reviews"][0]["strengths"] == ["原型思路快"]
    revision_msg_b = next(m for m in msgs if m["stage"] == "revise" and m["participant_label"] == "model-b")
    assert revision_msg_b["content"] == "方案B修改稿（未按 JSON 返回）"
    assert revision_msg_b["structured"]["parsed"] is False

    # 不同意见：A 提出 3 条（2 条针对 B + 1 条无法归属保留原文；对自己提的被丢弃），B 未被强制反对
    ops = detail["opinions"]
    assert len(ops) == 3
    from_a = [o for o in ops if o["from_label"] == "model-a"]
    assert len(from_a) == 3
    by_claim = {o["claim"]: o for o in ops}
    op1 = by_claim["缺少回滚方案"]
    op2 = by_claim["把 QPS 写成了 10 万"]
    op3 = by_claim["孤立意见"]
    assert op1["kind"] == "logical_error" and op1["accepted"] is True and op1["response"] == "同意，补充回滚步骤"
    assert op1["target_participant_id"] == by_model["model-b"]["id"]
    assert op2["kind"] == "factual_error" and op2["accepted"] is False and op2["response"] == "数据来自官方文档"
    assert op3["kind"] == "technical_disagreement" and op3["target_participant_id"] == "" and op3["accepted"] is None
    assert all(o["from_label"] != "model-b" for o in ops)

    # 修改记录：保留原始方案、接收/拒绝的意见与理由、修改后方案
    revs = {r["participant_label"]: r for r in detail["revisions"]}
    ra, rb = revs["model-a"], revs["model-b"]
    assert ra["original_content"] == plan_a()
    assert ra["revised_content"].startswith("方案A修改稿")
    assert ra["change_summary"] == "补充回滚步骤，保留原 QPS 数据"
    assert [x["claim"] for x in ra["accepted"]] == ["缺少回滚方案"]
    assert [x["claim"] for x in ra["rejected"]] == ["把 QPS 写成了 10 万"]
    assert ra["rejected"][0]["reason"] == "数据来自官方文档"
    assert rb["original_content"] == plan_b() and rb["accepted"] == [] and rb["rejected"] == []
    assert rb["change_summary"] == ""

    # 费用按各供应商独立单价统计（A: 4×0.0018，B: 3×0.0009）
    cost = session["cost"]
    assert cost["tokens_used"] == 2100 and cost["model_calls"] == 7
    assert cost["pricing_configured"] is True and cost["currency"] == "CNY"
    assert cost["cost"] == pytest.approx(0.0072 + 0.0027, abs=1e-6)
    assert cost["budget"] == 32000 and cost["rounds"] == 1

    # 事件流：seq 严格递增，覆盖全链路，且不含任何明文 Key
    events = debate_events(client, auth_headers, sid)
    types = [e["type"] for e in events]
    assert [e["seq"] for e in events] == list(range(1, len(events) + 1))
    for required in (
        "debate.created",
        "debate.started",
        "round.started",
        "stage.started",
        "participant.status",
        "participant.delta",
        "message.created",
        "usage.updated",
        "stage.completed",
        "opinion.created",
        "opinion.updated",
        "revision.created",
        "conclusion.ready",
        "debate.completed",
    ):
        assert required in types, f"缺少事件 {required}"
    assert types[-1] == "debate.completed"
    blob = json.dumps(detail, ensure_ascii=False)
    assert KEY_A not in blob and KEY_B not in blob

    # 会话：mode=debate，结论写入 assistant 消息；按会话过滤与导出
    conv_id = created["conversation"]["id"]
    conv = client.get(f"/api/v1/conversations/{conv_id}", headers=auth_headers).json()
    assert conv["conversation"]["mode"] == "debate"
    assert [m["role"] for m in conv["messages"]] == ["user", "assistant"]
    assert "综合结论" in conv["messages"][1]["content"]
    listed = client.get(DEBATES, params={"conversation_id": conv_id}, headers=auth_headers).json()
    assert listed["total"] == 1 and listed["debates"][0]["id"] == sid
    md = client.get(f"{DEBATES}/{sid}/export", params={"format": "markdown"}, headers=auth_headers).json()
    assert md["filename"].endswith(".md")
    assert "## 独立分析" in md["content"] and "## 最终结论" in md["content"]
    assert "缺少回滚方案" in md["content"] and "方案A修改稿" in md["content"]
    js = client.get(f"{DEBATES}/{sid}/export", params={"format": "json"}, headers=auth_headers).json()
    assert json.loads(js["content"])["session"]["id"] == sid


# --------------------------------------------------------------------------- 单模型 / 轮数


def test_single_model_debate_works_without_error(client, auth_headers, memory_keyring, fake_llm):
    p = make_provider(client, auth_headers, name="Solo", model="model-solo", pricing=PRICING_A)
    fake_llm.push([plan_a()], match_model="model-solo", usage=(50, 100))
    fake_llm.push([conclusion_json()], match_model="model-solo", usage=(80, 120))

    created = create_debate(client, auth_headers, "单模型也要能正常讨论", participants_of(p))
    detail = wait_status(client, auth_headers, created["session"]["id"], {"completed", "failed"})
    assert detail["session"]["status"] == "completed"
    stages = [m["stage"] for m in detail["messages"]]
    assert stages == ["independent", "review"]
    assert detail["opinions"] == [] and detail["revisions"] == []
    assert detail["conclusion"]["degraded"] is False
    assert len(detail["participants"]) == 1 and detail["participants"][0]["status"] == "completed"
    assert detail["session"]["cost"]["model_calls"] == 2
    assert detail["session"]["cost"]["cost"] == pytest.approx(
        (50 / 1e6 * 2 + 100 / 1e6 * 8) + (80 / 1e6 * 2 + 120 / 1e6 * 8), abs=1e-6
    )


def test_two_rounds_repeat_cross_review_and_revise(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    empty_review = json.dumps({"reviews": [], "opinions": []})
    # round1: independent(A,B) → cross(A 提一条 → 进入 revise) → revise(A,B) ；round2: cross(A,B) → revise(A,B) → review(A)
    fake_llm.push([plan_a()], match_model="model-a", usage=(10, 10))
    fake_llm.push([plan_b()], match_model="model-b", usage=(10, 10))
    fake_llm.push(
        [json.dumps({"reviews": [], "opinions": [{"target": "P2", "kind": "technical_disagreement", "claim": "轮次意见", "rationale": "r", "severity": "low"}]}, ensure_ascii=False)],
        match_model="model-a",
        usage=(10, 10),
    )
    fake_llm.push([empty_review], match_model="model-b", usage=(10, 10))
    revise_json = json.dumps({"decisions": [{"claim": "轮次意见", "accepted": True, "reason": "采纳"}], "change_summary": "s", "revised_plan": "R1 方案"})
    fake_llm.push([revise_json], match_model="model-a", usage=(10, 10))
    fake_llm.push(["R1 方案（B）"], match_model="model-b", usage=(10, 10))
    fake_llm.push([empty_review], match_model="model-a", usage=(10, 10))
    fake_llm.push([empty_review], match_model="model-b", usage=(10, 10))
    fake_llm.push([conclusion_json()], match_model="model-a", usage=(10, 10))

    created = create_debate(client, auth_headers, "两轮讨论", participants_of(a, b), rounds=2)
    detail = wait_status(client, auth_headers, created["session"]["id"], {"completed", "failed"})
    assert detail["session"]["status"] == "completed"
    assert detail["session"]["rounds"] == 2
    # round2 没有新意见 → 不进入 revise；因此消息分布：独立 2、cross 4、revise 2、final 1
    rounds_seen = sorted({m["round"] for m in detail["messages"]})
    assert rounds_seen == [1, 2]
    cross = [m for m in detail["messages"] if m["stage"] == "cross_review"]
    assert [m["round"] for m in cross] == [1, 1, 2, 2]
    revise = [m for m in detail["messages"] if m["stage"] == "revise"]
    assert [m["round"] for m in revise] == [1, 1]
    assert detail["session"]["cost"]["model_calls"] == 9


# --------------------------------------------------------------------------- 故障隔离 / 全失败


def test_participant_failure_is_isolated(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    fake_llm.push([plan_a()], match_model="model-a", usage=(20, 30))
    fake_llm.push(status=500, error_body="upstream down", match_model="model-b")
    fake_llm.push([conclusion_json()], match_model="model-a", usage=(20, 30))

    created = create_debate(client, auth_headers, "一个模型挂掉不能拖垮讨论", participants_of(a, b))
    detail = wait_status(client, auth_headers, created["session"]["id"], {"completed", "failed"})
    assert detail["session"]["status"] == "completed"
    by_model = {p["model"]: p for p in detail["participants"]}
    assert by_model["model-a"]["status"] == "completed"
    assert by_model["model-b"]["status"] == "failed"
    assert "模型服务暂时不可用" in by_model["model-b"]["error"]
    assert by_model["model-b"]["tokens_used"] == 0
    # 只剩一个有效模型 → 跳过交叉/修改，直接评审
    assert [m["stage"] for m in detail["messages"]] == ["independent", "review"]
    assert detail["conclusion"]["degraded"] is False
    events = debate_events(client, auth_headers, created["session"]["id"])
    assert "participant.failed" in [e["type"] for e in events]
    # 讨论结束后的重试应被拒绝
    retry = client.post(
        f"{DEBATES}/{created['session']['id']}/participants/{by_model['model-b']['id']}/retry",
        headers=auth_headers,
    )
    assert retry.status_code == 409


def test_all_participants_fail_marks_session_failed(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    fake_llm.push(status=401, match_model="model-a")
    fake_llm.push(status=500, match_model="model-b")
    created = create_debate(client, auth_headers, "全部模型失败", participants_of(a, b))
    detail = wait_status(client, auth_headers, created["session"]["id"], {"completed", "failed"})
    assert detail["session"]["status"] == "failed"
    assert "没有任何模型产出" in detail["session"]["error"]
    assert all(p["status"] == "failed" for p in detail["participants"])
    assert all("API Key 无效" in p["error"] for p in detail["participants"] if p["model"] == "model-a")
    assert detail["conclusion"] is None
    events = debate_events(client, auth_headers, created["session"]["id"])
    assert events[-1]["type"] == "debate.failed"


# --------------------------------------------------------------------------- 护栏


def test_token_budget_guard_stops_calls_and_degrades(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    fake_llm.push([plan_a()], match_model="model-a", usage=(150, 150))
    fake_llm.push([plan_b()], match_model="model-b", usage=(150, 150))
    created = create_debate(
        client, auth_headers, "预算很小的讨论", participants_of(a, b), token_budget=400
    )
    detail = wait_status(client, auth_headers, created["session"]["id"], {"completed", "failed"})
    assert detail["session"]["status"] == "completed"
    # 两次独立分析后 600 > 400，后续不再发起任何模型调用
    assert detail["session"]["cost"]["model_calls"] == 2
    assert len(fake_llm.requests) == 2
    concl = detail["conclusion"]
    assert concl["degraded"] is True and concl["stop_reason"] == "token_budget"
    assert "Token 预算" in concl["summary"]
    assert len(concl["recommendation"]["alternatives"]) == 2
    assert [m["stage"] for m in detail["messages"]] == ["independent", "independent"]
    assert detail["participants"][0]["status"] == "completed"
    events = debate_events(client, auth_headers, created["session"]["id"])
    assert "conclusion.ready" in [e["type"] for e in events]


def test_cost_budget_guard_degrades(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    fake_llm.push([plan_a()], match_model="model-a", usage=(100, 200))
    fake_llm.push([plan_b()], match_model="model-b", usage=(100, 200))
    created = create_debate(
        client, auth_headers, "费用预算很小的讨论", participants_of(a, b), cost_budget=0.001
    )
    detail = wait_status(client, auth_headers, created["session"]["id"], {"completed", "failed"})
    assert detail["session"]["status"] == "completed"
    assert detail["session"]["cost"]["model_calls"] == 2
    assert len(fake_llm.requests) == 2
    assert detail["conclusion"]["degraded"] is True
    assert detail["conclusion"]["stop_reason"] == "cost_budget"


# --------------------------------------------------------------------------- 暂停 / 继续 / 取消 / 提前结束


def test_pause_and_resume(client, auth_headers, memory_keyring, fake_llm):
    p = make_provider(client, auth_headers, name="PauseP", model="model-p")
    fake_llm.push([plan_a()], match_model="model-p", usage=(20, 40), delay=0.45)
    fake_llm.push([conclusion_json()], match_model="model-p", usage=(20, 40))
    created = create_debate(client, auth_headers, "暂停与继续", participants_of(p))
    sid = created["session"]["id"]

    wait_for(client, auth_headers, sid, lambda d: d["participants"][0]["status"] in {"thinking", "streaming"})
    paused = client.post(f"{DEBATES}/{sid}/pause", headers=auth_headers)
    assert paused.status_code == 200
    # 当前调用（独立分析）完成后在评审调用前挂起
    detail = wait_status(client, auth_headers, sid, {"paused"}, timeout=6.0)
    assert detail["participants"][0]["status"] in {"idle", "thinking", "streaming", "queued"}
    assert len(fake_llm.requests) == 1
    assert client.post(f"{DEBATES}/{sid}/pause", headers=auth_headers).status_code == 409

    resumed = client.post(f"{DEBATES}/{sid}/resume", headers=auth_headers)
    assert resumed.status_code == 200
    detail = wait_status(client, auth_headers, sid, {"completed", "failed"}, timeout=8.0)
    assert detail["session"]["status"] == "completed"
    assert len(fake_llm.requests) == 2
    events = debate_events(client, auth_headers, sid)
    types = [e["type"] for e in events]
    assert "debate.paused" in types and "debate.resumed" in types


def test_cancel_stops_further_calls(client, auth_headers, memory_keyring, fake_llm):
    p = make_provider(client, auth_headers, name="CancelP", model="model-c")
    fake_llm.push([plan_a()], match_model="model-c", usage=(20, 40), delay=1.5)
    fake_llm.push([conclusion_json()], match_model="model-c", usage=(20, 40))
    created = create_debate(client, auth_headers, "取消讨论", participants_of(p))
    sid = created["session"]["id"]
    wait_for(client, auth_headers, sid, lambda d: d["session"]["status"] == "running")
    time.sleep(0.1)
    res = client.post(f"{DEBATES}/{sid}/cancel", headers=auth_headers)
    assert res.status_code == 200
    assert res.json()["session"]["status"] == "cancelled"
    assert len(fake_llm.requests) == 1
    time.sleep(0.4)
    assert len(fake_llm.requests) == 1
    detail = get_detail(client, auth_headers, sid)
    assert detail["session"]["status"] == "cancelled"
    assert detail["participants"][0]["status"] == "cancelled"
    assert detail["conclusion"] is None
    types = [e["type"] for e in debate_events(client, auth_headers, sid)]
    assert "debate.cancelled" in types and types[-1] == "debate.cancelled"
    assert client.post(f"{DEBATES}/{sid}/cancel", headers=auth_headers).status_code == 409


def test_finish_early_degrades_without_review_call(client, auth_headers, memory_keyring, fake_llm):
    p = make_provider(client, auth_headers, name="FinishP", model="model-f")
    fake_llm.push([plan_a()], match_model="model-f", usage=(20, 40), delay=0.45)
    fake_llm.push([conclusion_json()], match_model="model-f", usage=(20, 40))
    created = create_debate(client, auth_headers, "提前结束讨论", participants_of(p))
    sid = created["session"]["id"]
    wait_for(client, auth_headers, sid, lambda d: d["participants"][0]["status"] in {"thinking", "streaming"})
    fin = client.post(f"{DEBATES}/{sid}/finish", headers=auth_headers)
    assert fin.status_code == 200
    detail = wait_status(client, auth_headers, sid, {"completed", "failed"})
    assert detail["session"]["status"] == "completed"
    assert detail["conclusion"]["degraded"] is True
    assert detail["conclusion"]["stop_reason"] == "user_finished"
    assert detail["session"]["cost"]["model_calls"] == 1
    assert len(fake_llm.requests) == 1
    assert [e["type"] for e in debate_events(client, auth_headers, sid)].count("debate.finish_requested") == 1


# --------------------------------------------------------------------------- 失败重试 / 移出参与者


def test_retry_failed_participant_within_stage(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    empty_review = json.dumps({"reviews": [], "opinions": []})
    # A 独立分析较慢（1.2s），B 立即失败 → 期间重试 B，B 重新成功并进入后续阶段
    fake_llm.push([plan_a()], match_model="model-a", usage=(30, 60), delay=1.2)
    fake_llm.push(status=502, error_body="bad gateway", match_model="model-b")
    fake_llm.push(["方案B重试成功：先原型后扩展。"], match_model="model-b", usage=(30, 60))
    fake_llm.push([empty_review], match_model="model-a", usage=(20, 20))
    fake_llm.push([empty_review], match_model="model-b", usage=(20, 20))
    fake_llm.push([conclusion_json()], match_model="model-a", usage=(20, 20))

    created = create_debate(client, auth_headers, "失败模型重试", participants_of(a, b))
    sid = created["session"]["id"]
    detail = wait_for(
        client,
        auth_headers,
        sid,
        lambda d: any(p["model"] == "model-b" and p["status"] == "failed" for p in d["participants"])
        and d["session"]["status"] in {"running", "paused"},
    )
    b_part = next(p for p in detail["participants"] if p["model"] == "model-b")
    assert b_part["error"] and "HTTP 502" in b_part["error"]
    retried = client.post(f"{DEBATES}/{sid}/participants/{b_part['id']}/retry", headers=auth_headers)
    assert retried.status_code == 200, retried.text
    assert retried.json()["participant"]["status"] == "queued"
    # 不是失败状态不能再重试
    assert client.post(f"{DEBATES}/{sid}/participants/{b_part['id']}/retry", headers=auth_headers).status_code == 409

    detail = wait_status(client, auth_headers, sid, {"completed", "failed"}, timeout=12.0)
    assert detail["session"]["status"] == "completed", detail["session"]["error"]
    by_model = {p["model"]: p for p in detail["participants"]}
    assert by_model["model-b"]["status"] == "completed"
    assert by_model["model-b"]["error"] == ""
    assert by_model["model-b"]["calls"] == 2  # 失败的调用不计入成功用量；重试独立分析 + 交叉阅读各 1 次
    b_msgs = [m for m in detail["messages"] if m["participant_id"] == b_part["id"]]
    assert b_msgs[0]["stage"] == "independent" and "方案B重试成功" in b_msgs[0]["content"]
    # 重试后 B 参与了交叉阅读阶段
    assert any(m["stage"] == "cross_review" and m["participant_id"] == b_part["id"] for m in detail["messages"])
    types = [e["type"] for e in debate_events(client, auth_headers, sid)]
    assert "participant.retried" in types and "participant.failed" in types


def test_remove_participant_excludes_it_from_later_stages(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    fake_llm.push([plan_a()], match_model="model-a", usage=(30, 60), delay=0.9)
    fake_llm.push([plan_b()], match_model="model-b", usage=(30, 60), delay=0.9)
    fake_llm.push([conclusion_json()], match_model="model-a", usage=(20, 20))

    created = create_debate(client, auth_headers, "把 B 移出讨论", participants_of(a, b))
    sid = created["session"]["id"]
    detail = wait_for(
        client,
        auth_headers,
        sid,
        lambda d: all(p["status"] in {"thinking", "streaming"} for p in d["participants"]) and d["session"]["status"] == "running",
    )
    b_part = next(p for p in detail["participants"] if p["model"] == "model-b")
    removed = client.delete(f"{DEBATES}/{sid}/participants/{b_part['id']}", headers=auth_headers)
    assert removed.status_code == 200, removed.text
    assert removed.json()["participant"]["status"] == "removed"
    assert client.delete(f"{DEBATES}/{sid}/participants/{b_part['id']}", headers=auth_headers).status_code == 409

    detail = wait_status(client, auth_headers, sid, {"completed", "failed"}, timeout=8.0)
    assert detail["session"]["status"] == "completed"
    by_model = {p["model"]: p for p in detail["participants"]}
    assert by_model["model-b"]["status"] == "removed"
    assert by_model["model-a"]["status"] == "completed"
    # B 的迟到输出被丢弃，不写入任何消息
    assert all(m["participant_label"] != "model-b" for m in detail["messages"])
    assert [m["stage"] for m in detail["messages"]] == ["independent", "review"]
    assert any(e["type"] == "participant.removed" for e in debate_events(client, auth_headers, sid))
    # 结束之后不能移出
    assert client.delete(f"{DEBATES}/{sid}/participants/{by_model['model-a']['id']}", headers=auth_headers).status_code == 409


# --------------------------------------------------------------------------- 输入校验 / 删除


def test_create_validation_errors(client, auth_headers, memory_keyring, two_providers):
    a, b = two_providers
    # 缺参与模型 → 422
    assert client.post(DEBATES, json={"goal": "x", "participants": []}, headers=auth_headers).status_code == 422
    # 重复模型
    dup = client.post(DEBATES, json={"goal": "x", "participants": participants_of(a, a)}, headers=auth_headers)
    assert dup.status_code == 400 and "重复" in dup.json()["error"]["message"]
    # 轮数超出硬上限
    over = client.post(DEBATES, json={"goal": "x", "participants": participants_of(a), "rounds": 4}, headers=auth_headers)
    assert over.status_code in {400, 422}
    # 未知供应商
    missing = client.post(
        DEBATES, json={"goal": "x", "participants": [{"provider_id": "not-exist", "model": "m"}]}, headers=auth_headers
    )
    assert missing.status_code == 404
    # 评审模型编号越界
    bad_reviewer = client.post(
        DEBATES,
        json={"goal": "x", "participants": participants_of(a), "reviewer_index": 3},
        headers=auth_headers,
    )
    assert bad_reviewer.status_code == 400
    # 已停用供应商
    p_off = make_provider(client, auth_headers, name="Off", model="model-off", key=KEY_A)
    client.patch(f"{PROVIDERS}/{p_off['id']}", json={"enabled": False}, headers=auth_headers)
    off = client.post(DEBATES, json={"goal": "x", "participants": participants_of(p_off)}, headers=auth_headers)
    assert off.status_code == 400 and "已停用" in off.json()["error"]["message"]
    # 未配置 API Key
    p_nokey = client.post(
        PROVIDERS,
        json={"name": "NoKey", "kind": "openai_compatible", "base_url": "https://api.example.com/v1", "default_model": "m1"},
        headers=auth_headers,
    ).json()
    nokey = client.post(DEBATES, json={"goal": "x", "participants": participants_of(p_nokey)}, headers=auth_headers)
    assert nokey.status_code == 400 and "API Key" in nokey.json()["error"]["message"]
    # 未知会话
    assert client.get(f"{DEBATES}/missing", headers=auth_headers).status_code == 404
    assert client.get(f"{DEBATES}/missing/events", headers=auth_headers).status_code == 404
    assert client.get(f"{DEBATES}/missing/export", headers=auth_headers).status_code == 404
    assert client.delete(f"{DEBATES}/missing", headers=auth_headers).status_code == 404
    # 同一会话不能重复发起（先结束一个真实会话）
    assert b["id"] != a["id"]


def test_requires_token_and_delete_removes_conversation(client, auth_headers, memory_keyring, fake_llm):
    assert client.get(DEBATES).status_code == 401
    assert client.post(DEBATES, json={"goal": "x", "participants": []}).status_code == 401
    p = make_provider(client, auth_headers, name="DelP", model="model-d")
    fake_llm.push([plan_a()], match_model="model-d", usage=(10, 10))
    fake_llm.push([conclusion_json()], match_model="model-d", usage=(10, 10))
    created = create_debate(client, auth_headers, "删除讨论记录", participants_of(p))
    sid = created["session"]["id"]
    conv_id = created["conversation"]["id"]
    wait_status(client, auth_headers, sid, {"completed"})
    # 同一会话不能再发起讨论
    again = client.post(
        DEBATES,
        json={"goal": "x", "participants": participants_of(p), "conversation_id": conv_id},
        headers=auth_headers,
    )
    assert again.status_code == 409
    res = client.delete(f"{DEBATES}/{sid}", headers=auth_headers)
    assert res.status_code == 200 and res.json() == {"ok": True}
    assert client.get(f"{DEBATES}/{sid}", headers=auth_headers).status_code == 404
    assert client.get(f"/api/v1/conversations/{conv_id}", headers=auth_headers).status_code == 404


# --------------------------------------------------------------------------- 结构化归一化（白名单）


def test_normalize_whitelist_and_aliases():
    from app.debate.normalize import (
        normalize_conclusion,
        normalize_decisions,
        normalize_kind,
        normalize_opinions,
        normalize_reviews,
    )

    actors = [
        {"id": "a1", "ref": "P1", "label": "model-a", "display_name": "model-a", "model": "model-a", "provider_name": "A"},
        {"id": "b1", "ref": "P2", "label": "model-b", "display_name": "model-b", "model": "model-b", "provider_name": "B"},
    ]
    # 中文 / 英文别名归一化，未知类别归入技术分歧，对自己提意见被丢弃
    assert normalize_kind("逻辑错误") == "logical_error"
    assert normalize_kind("FACTUAL") == "factual_error"
    assert normalize_kind("totally-unknown") == "technical_disagreement"
    ops = normalize_opinions(
        {
            "opinions": [
                {"target": "P2", "kind": "事实错误", "claim": "c1", "rationale": "r1", "severity": "高"},
                {"target": "P1", "kind": "logical_error", "claim": "自评", "rationale": "x"},
                {"target": "P2", "kind": "logical_error", "claim": "  ", "rationale": "空主张被丢弃"},
            ]
        },
        actors=actors,
        self_id="a1",
    )
    assert len(ops) == 1
    assert ops[0]["target_participant_id"] == "b1" and ops[0]["kind"] == "factual_error" and ops[0]["severity"] == "high"

    reviews = normalize_reviews({"reviews": [{"target": "model-b", "strengths": ["s"], "risks": "不是数组"}]}, actors=actors, self_id="a1")
    assert len(reviews) == 1 and reviews[0]["target_participant_id"] == "b1" and reviews[0]["risks"] == []

    incoming = [
        {"id": "op-1", "from_label": "model-b", "kind": "logical_error", "claim": "缺少回滚"},
        {"id": "op-2", "from_label": "model-b", "kind": "factual_error", "claim": "数据错误"},
    ]
    acc, rej, summary, plan = normalize_decisions(
        {
            "decisions": [
                {"claim": "缺少回滚", "accepted": "true", "reason": "补充"},
                {"opinion_id": "op-2", "accepted": False, "reason": "有出处"},
                {"opinion_id": "not-mine", "accepted": True, "reason": "伪造 id 被忽略"},
            ],
            "change_summary": "修改",
            "revised_plan": "新方案",
        },
        incoming=incoming,
    )
    assert [x["opinion_id"] for x in acc] == ["op-1"] and [x["opinion_id"] for x in rej] == ["op-2"]
    assert summary == "修改" and plan == "新方案"

    c = normalize_conclusion(
        {
            "summary": "结论",
            "consensus": ["a", "a", ""],
            "disagreements": [{"topic": "t", "positions": [{"model": "P1", "stance": "s"}], "reason": "r"}],
            "tradeoffs": ["x"],
            "risks": ["y"],
            "recommendation": {"choice": "c", "reason": "r", "alternatives": ["a"]},
            "tasks": [{"title": "t1", "detail": "d", "priority": "HIGH"}, "plain-task"],
            "approved": True,
            "status": "approved",
            "permission": "all",
            "api_key": "sk-should-not-pass",
            "extra": {"nested": True},
        }
    )
    assert set(c.keys()) == {"summary", "consensus", "disagreements", "tradeoffs", "risks", "recommendation", "tasks"}
    assert c["consensus"] == ["a"]
    assert c["tasks"][0]["priority"] == "high" and c["tasks"][1]["title"] == "plain-task"
    assert "sk-should-not-pass" not in json.dumps(c, ensure_ascii=False)


# 模拟中文正文中的英文引号、空评价对象和无关字段，例子不包含真实用户记录。
BROKEN_REVIEW = (
    '{"reviews":[{"target":"P2","strengths":["将"输入"和"输出"分开说明",""结果"可复核"],'
    '"weakities":[],"weaknesses":["遗漏\"格式\"约束"],"risks":["缺少"验收"标准"]},'
    '{"target":"P3","strengths":[],"risks":[]}],'
    '"opinions":[{"target":"P2","kind":"logical_error","claim":"未指定格式",'
    '"rationale":"需要"表格"形式","severity":"high"}],"approved":true,"tool_calls":["x"]}'
)


def test_debate_inline_quotes_repaired_in_live_pipeline(client, auth_headers, two_providers, fake_llm):
    a, b = two_providers
    for model, output in (("model-a", plan_a()), ("model-b", plan_b()), ("model-a", BROKEN_REVIEW),
                          ("model-b", '{"reviews":[],"opinions":[]}'), ("model-a", "保留原案"),
                          ("model-b", '{"decisions":[{"claim":"未指定格式","accepted":true}],'
                                      '"revised_plan":"改用"表格"展示"}'),
                          ("model-a", '{"summary":"已改为"表格"展示"}')):
        fake_llm.push([output], match_model=model, usage=(10, 10))
    created = create_debate(client, auth_headers, "格式测试", participants_of(a, b), rounds=1)
    sid = created["session"]["id"]
    detail = wait_status(client, auth_headers, sid, {"completed", "failed"})
    assert detail["session"]["status"] == "completed"
    msg = next(m for m in detail["messages"] if m["content"] == BROKEN_REVIEW)
    structured = msg["structured"]
    assert set(structured) == {"parsed", "reviews", "repaired"}
    assert structured["parsed"] and structured["repaired"]
    [review] = structured["reviews"]
    assert review["strengths"] == ['将"输入"和"输出"分开说明', '"结果"可复核']
    assert review["weaknesses"] == ['遗漏"格式"约束']
    [opinion] = detail["opinions"]
    assert opinion["accepted"] and opinion["rationale"] == '需要"表格"形式'
    assert detail["conclusion"]["summary"] == '已改为"表格"展示'
    assert detail["session"]["cost"]["model_calls"] == 7
    events = debate_events(client, auth_headers, sid)
    deltas = [e["payload"] for e in events if e["type"] == "participant.delta"]
    assert any(d["stage"] == "independent" and d["preview"] for d in deltas)
    assert all(not d["preview"] for d in deltas if d["stage"] != "independent")
    assert any(e["type"] == "message.created" and e["payload"]["message"]["structured"] == structured
               for e in events)


def test_debate_history_recovery_is_read_only():
    from app.debate.serialize import message_dict
    from app.storage.models import DebateMessage, DebateParticipant

    participants = [DebateParticipant(id=name, position=i, model=name) for i, name in enumerate(["a", "b"])]
    original = {"parsed": False, "reviews": []}
    row = DebateMessage(stage="cross_review", participant_id="a", content=BROKEN_REVIEW, structured=original.copy())
    first = message_dict(row, participants=participants)
    assert first == message_dict(row, participants=participants)
    assert row.structured == original and row.content == first["content"] == BROKEN_REVIEW
    assert first["structured"]["historical_opinions"][0]["target_participant_id"] == "b"
    assert first["structured"]["reviews"][0]["target_participant_id"] == "b"


def test_debate_output_preserves_valid_replies_and_rejects_truncation():
    from app.debate.output import parse_cross_review, read_debate_object

    obj = {"summary": '保留引号 "中文" 和路径 C:\\tmp\\报告', "tasks": []}
    assert read_debate_object("结果\n" + json.dumps(obj, ensure_ascii=False)) == (obj, False)
    for raw in ('{"reviews":[{"target":"P1","risks":["未完成"]}', '{"irrelevant":true}', "正常的文字评价"):
        structured, opinions = parse_cross_review(raw, actors=[], self_id="p")
        assert not structured["parsed"] and opinions == []
    assert read_debate_object('{"summary":"格式"引号"测试",}')[0] == {"summary": '格式"引号"测试'}


@pytest.mark.parametrize("strategy, keyword", [
    ("general", "综合讨论"), ("decision", "方案决策"), ("risk", "风险审查"), ("writing", "内容创作"),
])
def test_strategy_applies_to_every_call(client, auth_headers, two_providers, fake_llm, strategy, keyword):
    a, b = two_providers
    for plan in (plan_a(), plan_b()):
        fake_llm.push([plan])
    for _ in range(2):
        fake_llm.push(['{"reviews":[],"opinions":[]}'])
    fake_llm.push(['{"summary":"最终成稿"}'])
    result = create_debate(client, auth_headers, "给出成稿", participants_of(a, b), strategy=strategy, reviewer_index=1)
    detail = wait_status(client, auth_headers, result["session"]["id"], {"completed"})
    assert detail["session"]["options"]["strategy"] == strategy
    assert detail["conclusion"]["reviewer_label"].startswith("P2")
    assert detail["conclusion"]["summary"] == "最终成稿"
    calls = [r["body"] for r in fake_llm.requests if "messages" in r["body"]]
    assert len(calls) == 5
    prompts = [c["messages"][0]["content"] for c in calls]
    assert all(keyword in item for item in prompts)
    assert any("反例、约束" in item for item in prompts[:2])
    assert any("用户目标与直接可用性" in item for item in prompts[:2])
    assert "直接给用户的最终答案" in prompts[-1]
    assert calls[-1]["temperature"] < calls[0]["temperature"]


def test_reject_unknown_debate_strategy(client, auth_headers, two_providers, fake_llm):
    body = {"goal": "问题", "participants": participants_of(*two_providers), "strategy": "arbitrary"}
    assert client.post(DEBATES, json=body, headers=auth_headers).status_code == 422
    assert not fake_llm.requests

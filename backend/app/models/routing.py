"""Local recommendations. No probes, weights learned from this user's explicit ratings."""

import hashlib
import json
import re
from collections import defaultdict

import httpx

from ..tower.meter import admission, quote
from .base import ModelError, normalize_base_url


def endpoint(kind, url):
    return hashlib.sha256(
        (kind + "\n" + normalize_base_url(kind, url)).encode()
    ).hexdigest()


def verify_lock(target, lock):
    if lock and endpoint(target.kind, target.base_url) != lock:
        raise ModelError(
            "destination_changed", "服务地址已变更，请重新选择模型并确认发送范围"
        )


def intent(text):
    groups = {
        "编程": r"代码|函数|编程|调试|python|javascript|typescript|sql|debug|\b(?:code|coding|rust|function|refactor)\b",
        "分析": r"分析|推理|数学|证明|决策|比较|研究|计算|评估|逻辑|判断|\b(?:analy[sz]e|analysis|compare|evaluate|calculate)\b",
        "写作": r"写作|文案|写一|文章|翻译|润色|改写|故事|\b(?:write|story|rewrite|translate|summarize|draft)\b",
    }
    return next(
        (k for k, v in groups.items() if re.search(v, text, re.IGNORECASE)),
        "长文" if len(text) > 4000 else "通用",
    )


def rankings(db, owner):
    data = defaultdict(lambda: defaultdict(list))
    last_job = None
    for p, m, i, key, raw, prompt in db.execute(
        """SELECT o.provider,o.model,o.seat,j.id,j.scores,j.prompt
        FROM studio_jobs j JOIN studio_outputs o ON o.job=j.id
        WHERE j.owner IS ? AND j.kind='arena' AND j.scores IS NOT NULL AND o.status='completed'
        ORDER BY j.rowid""",
        (owner,),
    ):
        if key != last_job:
            scores = json.loads(raw)
            category = intent(prompt)
            last_job = key
        if scores:
            data["all"][p, m].append(scores[i])
            data[category][p, m].append(scores[i])
    return {category: leaderboard(group) for category, group in data.items()}


def leaderboard(data):
    return sorted(
        [
            {
                "provider": p,
                "model": m,
                "votes": len(v),
                "score": round(sum(v) / len(v), 2),
            }
            for (p, m), v in data.items()
        ],
        key=lambda r: (-r["score"], -r["votes"], r["model"]),
    )


def catalog(db):
    models = {
        (r["provider_id"], r["model_id"]): r for r in db.execute("SELECT * FROM models")
    }
    for p in db.execute(
        "SELECT * FROM model_providers WHERE enabled=1 ORDER BY is_default DESC,created_at"
    ):
        try:
            url = normalize_base_url(p["kind"], p["base_url"])
            host = httpx.URL(url).host
        except (ValueError, ModelError, httpx.InvalidURL):
            continue
        if p["kind"] != "ollama" and not p["api_key_ref"]:
            continue
        names = [
            p["default_model"],
            *(json.loads(p["fallback_models"] or "[]") or []),
            *(name for pid, name in models if pid == p["id"]),
        ]
        for name in dict.fromkeys(names):
            if not name:
                continue
            row = models.get((p["id"], name))
            caps = (json.loads(row["capabilities"] or "{}") or {}) if row else {}
            if (row and not row["enabled"]) or caps.get("chat") is False:
                continue
            price = quote(db, p["id"], name)
            if admission(db, p["id"], name, None, price):
                continue
            yield {
                "provider": p["id"],
                "name": p["name"],
                "model": name,
                "local": host in {"127.0.0.1", "::1"},
                "host": host,
                "endpoint": endpoint(p["kind"], url),
                "context": row["context_window"] if row else 0,
                "caps": caps,
                "price": price,
                "default": bool(p["is_default"] and name == p["default_model"]),
            }


def recommend(db, owner, body):
    category = intent(body.prompt)
    scores = {
        (r["provider"], r["model"]): r for r in rankings(db, owner).get(category, [])
    }
    metrics = {
        (r[0], r[1]): r
        for r in db.execute("""SELECT provider_id,model_id,
        avg(CASE WHEN status='completed' THEN first_delta-started END),
        count(*),sum(CASE WHEN status='completed' THEN 1 ELSE 0 END)
        FROM (SELECT *,row_number() OVER(PARTITION BY provider_id,model_id ORDER BY started DESC) rn
            FROM model_calls WHERE status IN ('completed','failed') AND mode!='probe')
        WHERE rn<=30 GROUP BY provider_id,model_id""")
    }
    choices = []
    for item in catalog(db):
        pid, name = item["provider"], item["model"]
        if (body.providers and pid not in body.providers) or (
            body.policy == "private" and not item["local"]
        ):
            continue
        ctx = item["context"]
        if ctx and ctx < len(body.prompt) // 2 + 512:
            continue
        stats = metrics.get((pid, name))
        latency = round(stats[2]) if stats and stats[2] is not None else None
        rate = round(100 * stats[4] / stats[3]) if stats else None
        votes = scores.get((pid, name))
        price = item["price"]
        cost = None
        if (
            price.get("currency") == body.currency
            and price.get("input", 0) > 0
            and price.get("output", 0) > 0
        ):
            cost = (
                price["input"] * max(1, len(body.prompt) // 2) + price["output"] * 512
            ) / 1_000_000
        if body.policy == "cost" and cost is None:
            continue
        caps = item["caps"]
        match = (
            category == "编程"
            and (
                caps.get("code")
                or re.search("coder|code|devstral", name, re.IGNORECASE)
            )
            or category == "分析"
            and (
                caps.get("reasoning")
                or re.search(r"reason|think|\br1\b|^o[134]", name, re.IGNORECASE)
            )
            or category == "写作"
            and caps.get("writing")
            or category == "长文"
            and ctx >= 32000
        )
        quality = (1 if match else 0) + (rate if rate is not None else 80) / 100
        if votes:
            quality += (votes["score"] - 3) * min(votes["votes"], 5) / 5
        priority = {
            "speed": latency if latency is not None else float("inf"),
            "cost": cost,
            "quality": -quality,
            "private": -quality,
        }[body.policy]
        reasons = []
        if match:
            reasons.append(category + "方向匹配")
        if votes:
            reasons.append(
                f"{category}个人评分 {votes['score']}/5 · {votes['votes']} 次"
            )
        if stats:
            reasons.append(f"近 {stats[3]} 次成功率 {rate}%")
        if latency is not None:
            reasons.append(f"首字 {latency} ms")
        if cost is not None:
            reasons.append(f"约 {cost:.6g} {body.currency}")
        if ctx:
            reasons.append(f"上下文 {ctx:,}")
        if item["default"]:
            reasons.append("默认模型")
        choices.append(
            (
                (priority, -quality, not item["default"]),
                dict(**item, reasons=reasons or ["暂无表现记录"]),
            )
        )
    choices.sort(key=lambda pair: pair[0])
    return {"category": category, "choices": [item for _, item in choices]}

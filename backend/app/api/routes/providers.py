"""模型中心接口：模型服务配置（供应商）CRUD、模型目录、API Key 写入系统凭据库、连接测试。

安全约定：
- 创建 / 更新接口接受 `api_key` 明文仅在请求体内，立即写入系统凭据库；
- 数据库只保存 `api_key_ref` 与掩码提示（`model_credentials`），任何响应只返回 `has_key` 与 `key_hint`；
- 凭据库异常直接返回错误，不落明文。
"""

from __future__ import annotations

import time
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update

from ...models.adapters import list_remote_models, test_connection
from ...models.base import (
    ADAPTER_CAPABILITIES,
    ChatTarget,
    ModelError,
    VENDOR_PRESETS,
    normalize_base_url,
)
from ...security.credentials import (
    CredentialError,
    delete_secret,
    get_secret,
    make_provider_ref,
    mask_secret,
    set_secret,
)
from ...storage.db import get_sessionmaker
from ...storage.models import ModelCatalog, ModelCredential, ModelProvider, new_id, now_ms

router = APIRouter(prefix="/providers", tags=["providers"])

Kind = Literal["openai", "anthropic", "gemini", "openai_compatible", "ollama"]


class PricingIn(BaseModel):
    input_per_mtok: float = Field(default=0, ge=0, le=100000)
    output_per_mtok: float = Field(default=0, ge=0, le=100000)
    currency: str = Field(default="CNY", max_length=8)


class ProviderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    kind: Kind
    vendor: str | None = Field(default=None, max_length=24)
    base_url: str = Field(default="", max_length=300)
    default_model: str = Field(min_length=1, max_length=120)
    fallback_models: list[str] = Field(default_factory=list)
    pricing: PricingIn | None = None
    api_key: str | None = None
    enabled: bool = True
    is_default: bool = False


class ProviderUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    vendor: str | None = Field(default=None, max_length=24)
    base_url: str | None = Field(default=None, max_length=300)
    default_model: str | None = Field(default=None, min_length=1, max_length=120)
    fallback_models: list[str] | None = None
    pricing: PricingIn | None = None
    # api_key: 不传 = 保持不变；空字符串 = 删除已存凭据；非空 = 覆盖
    api_key: str | None = None
    enabled: bool | None = None
    is_default: bool | None = None


class ProviderTestRequest(BaseModel):
    api_key: str | None = None
    base_url: str | None = None
    model: str | None = None


class ProviderTestTransient(BaseModel):
    kind: Kind
    base_url: str = Field(default="", max_length=300)
    default_model: str = Field(min_length=1, max_length=120)
    api_key: str | None = None


class ModelCreate(BaseModel):
    model_id: str = Field(min_length=1, max_length=120)
    label: str = Field(default="", max_length=120)
    input_price: float = Field(default=0, ge=0, le=100000)
    output_price: float = Field(default=0, ge=0, le=100000)
    currency: str = Field(default="", max_length=8)


class FetchModelsRequest(BaseModel):
    api_key: str | None = None
    base_url: str | None = None


def _clean_models(models: list[str], *, exclude: set[str] | None = None) -> list[str]:
    out: list[str] = []
    skip = exclude or set()
    for raw in models:
        name = (raw or "").strip()
        if not name or name in skip or name in out:
            continue
        out.append(name[:120])
    return out[:20]


def _infer_vendor(kind: str) -> str:
    return {"openai": "openai", "anthropic": "anthropic", "gemini": "google", "ollama": "ollama"}.get(
        kind, "openai_compatible"
    )


def _clean_vendor(vendor: str | None, kind: str) -> str:
    if vendor is None:
        return ""
    key = vendor.strip().lower()
    if not key:
        return ""
    if key not in VENDOR_PRESETS:
        raise HTTPException(status_code=400, detail=f"未知的供应商预置：{vendor}")
    return key


def _pricing_dict(p: PricingIn | None) -> dict | None:
    if p is None:
        return None
    return {
        "input_per_mtok": float(p.input_per_mtok),
        "output_per_mtok": float(p.output_per_mtok),
        "currency": (p.currency or "CNY").strip()[:8] or "CNY",
    }


def _catalog_dict(m: ModelCatalog, provider: ModelProvider) -> dict:
    return {
        "id": m.id,
        "provider_id": m.provider_id,
        "model_id": m.model_id,
        "label": m.label or m.model_id,
        "context_window": int(m.context_window or 0),
        "input_price": float(m.input_price or 0),
        "output_price": float(m.output_price or 0),
        "currency": m.currency or "",
        "capabilities": dict(m.capabilities or {}),
        "source": m.source,
        "enabled": bool(m.enabled),
        "is_default": m.model_id == provider.default_model,
    }


def _serialize(p: ModelProvider, models: list[ModelCatalog] | None = None) -> dict:
    has_key = False
    hint = ""
    if p.api_key_ref:
        try:
            secret = get_secret(p.api_key_ref)
        except CredentialError:
            secret = None
        if secret:
            has_key = True
            hint = mask_secret(secret)
    return {
        "id": p.id,
        "name": p.name,
        "kind": p.kind,
        "vendor": p.vendor or _infer_vendor(p.kind),
        "base_url": p.base_url,
        "default_model": p.default_model,
        "fallback_models": list(p.fallback_models or []),
        "pricing": dict(p.pricing or {}),
        "capabilities": ADAPTER_CAPABILITIES.get(p.kind, {}),
        "models": [_catalog_dict(m, p) for m in (models or [])],
        "enabled": bool(p.enabled),
        "is_default": bool(p.is_default),
        "has_key": has_key,
        "key_hint": hint,
        "api_key_ref": p.api_key_ref,
        "last_test_status": p.last_test_status,
        "last_test_at": p.last_test_at,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
    }


async def _catalog_of(session, provider_ids: list[str]) -> dict[str, list[ModelCatalog]]:
    if not provider_ids:
        return {}
    rows = (
        await session.execute(
            select(ModelCatalog)
            .where(ModelCatalog.provider_id.in_(provider_ids))
            .order_by(ModelCatalog.created_at.asc(), ModelCatalog.model_id.asc())
        )
    ).scalars().all()
    grouped: dict[str, list[ModelCatalog]] = {}
    for row in rows:
        grouped.setdefault(row.provider_id, []).append(row)
    return grouped


async def _ensure_catalog(session, provider: ModelProvider) -> list[ModelCatalog]:
    """确保默认模型与备用模型都存在于模型目录（旧数据惰性补齐）。"""
    existing = (
        await session.execute(select(ModelCatalog).where(ModelCatalog.provider_id == provider.id))
    ).scalars().all()
    by_model = {m.model_id: m for m in existing}
    wanted = [provider.default_model, *(provider.fallback_models or [])]
    capabilities = ADAPTER_CAPABILITIES.get(provider.kind, {})
    created = False
    for model_id in wanted:
        if not model_id or model_id in by_model:
            continue
        row = ModelCatalog(
            id=new_id(),
            provider_id=provider.id,
            model_id=model_id,
            label=model_id,
            context_window=0,
            input_price=0.0,
            output_price=0.0,
            currency="",
            capabilities=dict(capabilities),
            source="manual",
            enabled=True,
        )
        session.add(row)
        by_model[model_id] = row
        existing.append(row)
        created = True
    if created:
        await session.flush()
    return list(existing)


async def _sync_credential(session, provider: ModelProvider, raw_key: str) -> None:
    """凭据写入后同步 `model_credentials` 引用行（只存引用与掩码）。"""
    row = (
        await session.execute(select(ModelCredential).where(ModelCredential.ref == provider.api_key_ref))
    ).scalar_one_or_none()
    hint = mask_secret(raw_key)
    if row is None:
        session.add(
            ModelCredential(
                id=new_id(), provider_id=provider.id, ref=provider.api_key_ref, key_hint=hint
            )
        )
    else:
        row.provider_id = provider.id
        row.key_hint = hint
        row.updated_at = now_ms()


async def _drop_credential(session, provider: ModelProvider) -> None:
    row = (
        await session.execute(select(ModelCredential).where(ModelCredential.ref == provider.api_key_ref))
    ).scalar_one_or_none()
    if row is not None:
        await session.delete(row)


async def _load(session, provider_id: str) -> ModelProvider:
    provider = await session.get(ModelProvider, provider_id)
    if provider is None:
        raise HTTPException(status_code=404, detail="模型服务不存在")
    return provider


def _bad_request(exc: ModelError) -> HTTPException:
    return HTTPException(status_code=400, detail=exc.message)


def _apply_test_result(provider: ModelProvider, ok: bool) -> None:
    provider.last_test_status = "ok" if ok else "failed"
    provider.last_test_at = now_ms()


def _stored_key(provider: ModelProvider) -> str | None:
    if not provider.api_key_ref:
        return None
    try:
        return get_secret(provider.api_key_ref)
    except CredentialError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


async def _serialized_provider(session, provider: ModelProvider) -> dict:
    models = await _ensure_catalog(session, provider)
    return _serialize(provider, models)


# --------------------------------------------------------------------------- 供应商预置


@router.get("/vendors")
async def list_vendors() -> dict:
    """供应商预置（界面快速填入用；不限制用户手动配置更多兼容服务）。"""
    return {
        "vendors": [
            {
                "key": key,
                "label": preset["label"],
                "kind": preset["kind"],
                "base_url": preset["base_url"],
                "models": list(preset["models"]),
                "needs_key": preset["kind"] != "ollama",
            }
            for key, preset in VENDOR_PRESETS.items()
        ]
    }


@router.get("")
async def list_providers() -> dict:
    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(
                select(ModelProvider).order_by(ModelProvider.is_default.desc(), ModelProvider.created_at.asc())
            )
        ).scalars().all()
        for p in rows:
            await _ensure_catalog(session, p)
        await session.commit()
        catalog = await _catalog_of(session, [p.id for p in rows])
        return {"providers": [_serialize(p, catalog.get(p.id, [])) for p in rows]}


@router.post("", status_code=201)
async def create_provider(payload: ProviderCreate) -> dict:
    name = payload.name.strip()
    model = payload.default_model.strip()
    if not name:
        raise HTTPException(status_code=400, detail="服务名称不能为空")
    if not model:
        raise HTTPException(status_code=400, detail="默认模型不能为空")
    try:
        base_url = normalize_base_url(payload.kind, payload.base_url)
    except ModelError as exc:
        raise _bad_request(exc) from exc
    vendor = _clean_vendor(payload.vendor, payload.kind)
    fallback = _clean_models(payload.fallback_models, exclude={model})

    provider_id = new_id()
    api_key_ref = make_provider_ref(provider_id)
    raw_key = (payload.api_key or "").strip()
    if raw_key:
        try:
            set_secret(api_key_ref, raw_key)
        except CredentialError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        async with get_sessionmaker()() as session:
            dup = (
                await session.execute(select(ModelProvider).where(ModelProvider.name == name))
            ).scalar_one_or_none()
            if dup is not None:
                raise HTTPException(status_code=409, detail="已存在同名的模型服务")
            total = (await session.execute(select(func.count()).select_from(ModelProvider))).scalar_one()
            make_default = bool(payload.is_default) or total == 0
            if make_default:
                await session.execute(update(ModelProvider).values(is_default=False))
            provider = ModelProvider(
                id=provider_id,
                name=name,
                kind=payload.kind,
                vendor=vendor or _infer_vendor(payload.kind),
                base_url=base_url,
                default_model=model,
                fallback_models=fallback,
                pricing=_pricing_dict(payload.pricing),
                api_key_ref=api_key_ref,
                enabled=bool(payload.enabled),
                is_default=make_default and bool(payload.enabled),
            )
            session.add(provider)
            await session.flush()
            models = await _ensure_catalog(session, provider)
            if raw_key:
                await _sync_credential(session, provider, raw_key)
            await session.commit()
            await session.refresh(provider)
            return _serialize(provider, models)
    except HTTPException:
        if raw_key:
            try:
                delete_secret(api_key_ref)
            except CredentialError:
                pass
        raise


@router.post("/test")
async def test_transient(payload: ProviderTestTransient) -> dict:
    """未保存配置的连通性测试：不写数据库、不写凭据库。"""
    try:
        base_url = normalize_base_url(payload.kind, payload.base_url)
    except ModelError as exc:
        return {"ok": False, "code": exc.code, "message": exc.message}
    model = payload.default_model.strip()
    if not model:
        return {"ok": False, "code": "missing_model", "message": "请先填写模型名称"}
    api_key = (payload.api_key or "").strip() or None
    if payload.kind != "ollama" and not api_key:
        return {"ok": False, "code": "missing_api_key", "message": "请先填写 API Key，再测试连接"}
    target = ChatTarget(
        provider_id="",
        provider_name="未保存的配置",
        kind=payload.kind,
        base_url=base_url,
        api_key=api_key,
        model=model,
    )
    started = time.perf_counter()
    try:
        result = await test_connection(target)
    except ModelError as exc:
        return {"ok": False, "code": exc.code, "message": exc.message}
    return {
        "ok": True,
        "latency_ms": result["latency_ms"],
        "reply": result["reply"],
        "model": model,
        "prompt_tokens": result["prompt_tokens"],
        "completion_tokens": result["completion_tokens"],
        "elapsed_ms": int((time.perf_counter() - started) * 1000),
    }


@router.get("/{provider_id}")
async def get_provider(provider_id: str) -> dict:
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)
        data = await _serialized_provider(session, provider)
        await session.commit()
        return data


@router.patch("/{provider_id}")
async def update_provider(provider_id: str, payload: ProviderUpdate) -> dict:
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)

        if payload.name is not None:
            name = payload.name.strip()
            if not name:
                raise HTTPException(status_code=400, detail="服务名称不能为空")
            dup = (
                await session.execute(
                    select(ModelProvider).where(ModelProvider.name == name, ModelProvider.id != provider_id)
                )
            ).scalar_one_or_none()
            if dup is not None:
                raise HTTPException(status_code=409, detail="已存在同名的模型服务")
            provider.name = name

        if payload.vendor is not None:
            vendor = _clean_vendor(payload.vendor, provider.kind)
            if vendor:
                provider.vendor = vendor

        if payload.base_url is not None:
            try:
                provider.base_url = normalize_base_url(provider.kind, payload.base_url)
            except ModelError as exc:
                raise _bad_request(exc) from exc

        if payload.default_model is not None:
            model = payload.default_model.strip()
            if not model:
                raise HTTPException(status_code=400, detail="默认模型不能为空")
            provider.default_model = model

        if payload.fallback_models is not None:
            provider.fallback_models = _clean_models(payload.fallback_models)
        # 备用模型永远不与默认模型重复（即使本次只改了默认模型）
        provider.fallback_models = [m for m in (provider.fallback_models or []) if m != provider.default_model]

        if payload.pricing is not None:
            provider.pricing = _pricing_dict(payload.pricing)

        if payload.api_key is not None:
            key = payload.api_key.strip()
            try:
                if key:
                    set_secret(provider.api_key_ref, key)
                    await _sync_credential(session, provider, key)
                else:
                    delete_secret(provider.api_key_ref)
                    await _drop_credential(session, provider)
            except CredentialError as exc:
                raise HTTPException(status_code=503, detail=str(exc)) from exc

        if payload.enabled is not None:
            provider.enabled = bool(payload.enabled)
            if not provider.enabled:
                provider.is_default = False

        if payload.is_default is not None:
            if payload.is_default:
                if not provider.enabled:
                    raise HTTPException(status_code=400, detail="已停用的模型服务不能设为默认，请先启用")
                await session.execute(
                    update(ModelProvider).where(ModelProvider.id != provider_id).values(is_default=False)
                )
                provider.is_default = True
            else:
                provider.is_default = False

        provider.updated_at = now_ms()
        await session.flush()
        models = await _ensure_catalog(session, provider)
        await session.commit()
        await session.refresh(provider)
        return _serialize(provider, models)


@router.delete("/{provider_id}")
async def delete_provider(provider_id: str) -> dict:
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)
        ref = provider.api_key_ref
        was_default = bool(provider.is_default)
        if ref:
            try:
                delete_secret(ref)
            except CredentialError as exc:
                raise HTTPException(status_code=503, detail=str(exc)) from exc
        await session.delete(provider)
        await session.flush()
        if was_default:
            nxt = (
                await session.execute(
                    select(ModelProvider)
                    .where(ModelProvider.enabled.is_(True))
                    .order_by(ModelProvider.created_at.asc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            if nxt is not None:
                nxt.is_default = True
        await session.commit()
        return {"ok": True}


@router.post("/{provider_id}/test")
async def test_provider(provider_id: str, payload: ProviderTestRequest | None = None) -> dict:
    """测试已保存的模型服务；请求体可带临时覆盖值（不会保存）。"""
    body = payload or ProviderTestRequest()
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)
        raw_base = body.base_url if body.base_url is not None else provider.base_url
        try:
            base_url = normalize_base_url(provider.kind, raw_base)
        except ModelError as exc:
            return {"ok": False, "code": exc.code, "message": exc.message}

        override_key = (body.api_key or "").strip()
        if override_key:
            api_key: str | None = override_key
        else:
            try:
                api_key = _stored_key(provider)
            except HTTPException as exc:
                return {"ok": False, "code": "credential_unavailable", "message": str(exc.detail)}
        if provider.kind != "ollama" and not api_key:
            return {"ok": False, "code": "missing_api_key", "message": "尚未配置 API Key，请先填写后再测试"}

        model = (body.model or "").strip() or provider.default_model
        if not model:
            return {"ok": False, "code": "missing_model", "message": "该服务没有默认模型，请填写模型名称"}

        target = ChatTarget(
            provider_id=provider.id,
            provider_name=provider.name,
            kind=provider.kind,
            base_url=base_url,
            api_key=api_key,
            model=model,
        )
        try:
            result = await test_connection(target)
        except ModelError as exc:
            _apply_test_result(provider, False)
            await session.commit()
            return {"ok": False, "code": exc.code, "message": exc.message, "model": model}
        except Exception:  # 未知异常也不把堆栈或凭据回传给前端
            _apply_test_result(provider, False)
            await session.commit()
            return {"ok": False, "code": "unknown_error", "message": "测试连接时发生未知错误", "model": model}

        _apply_test_result(provider, True)
        provider.updated_at = now_ms()
        await session.commit()
        return {
            "ok": True,
            "latency_ms": result["latency_ms"],
            "reply": result["reply"],
            "model": model,
            "prompt_tokens": result["prompt_tokens"],
            "completion_tokens": result["completion_tokens"],
        }


# --------------------------------------------------------------------------- 模型目录


@router.get("/{provider_id}/models")
async def list_models(provider_id: str) -> dict:
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)
        models = await _ensure_catalog(session, provider)
        await session.commit()
        return {
            "models": [_catalog_dict(m, provider) for m in models],
            "default_model": provider.default_model,
            "pricing": dict(provider.pricing or {}),
        }


@router.post("/{provider_id}/models", status_code=201)
async def add_model(provider_id: str, payload: ModelCreate) -> dict:
    model_id = payload.model_id.strip()
    if not model_id:
        raise HTTPException(status_code=400, detail="模型 ID 不能为空")
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)
        models = await _ensure_catalog(session, provider)
        if any(m.model_id == model_id for m in models):
            raise HTTPException(status_code=409, detail="该模型已存在")
        row = ModelCatalog(
            id=new_id(),
            provider_id=provider.id,
            model_id=model_id,
            label=(payload.label or "").strip()[:120] or model_id,
            context_window=0,
            input_price=float(payload.input_price or 0),
            output_price=float(payload.output_price or 0),
            currency=(payload.currency or "").strip()[:8],
            capabilities=dict(ADAPTER_CAPABILITIES.get(provider.kind, {})),
            source="manual",
            enabled=True,
        )
        session.add(row)
        if model_id != provider.default_model and model_id not in (provider.fallback_models or []):
            provider.fallback_models = [*(provider.fallback_models or []), model_id][:20]
        provider.updated_at = now_ms()
        await session.commit()
        await session.refresh(provider)
        models = await _ensure_catalog(session, provider)
        return {"provider": _serialize(provider, models), "models": [_catalog_dict(m, provider) for m in models]}


@router.delete("/{provider_id}/models")
async def delete_model(provider_id: str, model_id: str = Query(min_length=1, max_length=120)) -> dict:
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)
        if model_id == provider.default_model:
            raise HTTPException(status_code=400, detail="默认模型不能删除，请先更换默认模型")
        row = (
            await session.execute(
                select(ModelCatalog).where(
                    ModelCatalog.provider_id == provider_id, ModelCatalog.model_id == model_id
                )
            )
        ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=404, detail="模型不存在")
        await session.delete(row)
        provider.fallback_models = [m for m in (provider.fallback_models or []) if m != model_id]
        provider.updated_at = now_ms()
        await session.commit()
        await session.refresh(provider)
        models = await _ensure_catalog(session, provider)
        return {"ok": True, "provider": _serialize(provider, models), "models": [_catalog_dict(m, provider) for m in models]}


@router.post("/{provider_id}/fetch-models")
async def fetch_models(provider_id: str, payload: FetchModelsRequest | None = None) -> dict:
    """从供应商官方接口动态获取模型列表并合并进模型目录（不改变默认 / 备用模型）。"""
    body = payload or FetchModelsRequest()
    async with get_sessionmaker()() as session:
        provider = await _load(session, provider_id)
        raw_base = body.base_url if body.base_url is not None else provider.base_url
        try:
            base_url = normalize_base_url(provider.kind, raw_base)
        except ModelError as exc:
            return {"ok": False, "code": exc.code, "message": exc.message}
        override_key = (body.api_key or "").strip()
        if override_key:
            api_key: str | None = override_key
        else:
            try:
                api_key = _stored_key(provider)
            except HTTPException as exc:
                return {"ok": False, "code": "credential_unavailable", "message": str(exc.detail)}
        if provider.kind != "ollama" and not api_key:
            return {"ok": False, "code": "missing_api_key", "message": "尚未配置 API Key，请先填写后再获取"}
        target = ChatTarget(
            provider_id=provider.id,
            provider_name=provider.name,
            kind=provider.kind,
            base_url=base_url,
            api_key=api_key,
            model=provider.default_model,
        )
        try:
            remote = await list_remote_models(target)
        except ModelError as exc:
            return {"ok": False, "code": exc.code, "message": exc.message}
        except Exception:  # noqa: BLE001 - 不向界面泄漏堆栈或凭据
            return {"ok": False, "code": "unknown_error", "message": "获取模型列表时发生未知错误"}

        models = await _ensure_catalog(session, provider)
        known = {m.model_id for m in models}
        added = 0
        capabilities = dict(ADAPTER_CAPABILITIES.get(provider.kind, {}))
        for model_id in remote:
            if model_id in known:
                continue
            row = ModelCatalog(
                id=new_id(),
                provider_id=provider.id,
                model_id=model_id,
                label=model_id,
                context_window=0,
                input_price=0.0,
                output_price=0.0,
                currency="",
                capabilities=dict(capabilities),
                source="remote",
                enabled=True,
            )
            session.add(row)
            models.append(row)
            known.add(model_id)
            added += 1
        await session.commit()
        return {
            "ok": True,
            "fetched": len(remote),
            "added": added,
            "models": [_catalog_dict(m, provider) for m in models],
        }

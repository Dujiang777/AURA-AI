"""把数据库里的模型服务配置解析为一次调用可用的 ChatTarget（含凭据读取）。"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..security.credentials import CredentialError, get_secret
from ..storage.models import ModelProvider
from .base import ChatTarget, ModelError, normalize_base_url


async def resolve_target(
    session: AsyncSession,
    *,
    provider_id: str | None,
    model: str | None,
) -> ChatTarget:
    """解析默认或指定模型服务；失败时抛出 ModelError（中文、可直接展示）。"""
    provider: ModelProvider | None = None
    if provider_id:
        provider = await session.get(ModelProvider, provider_id)
        if provider is None:
            raise ModelError("provider_not_found", "指定的模型服务不存在")
        if not provider.enabled:
            raise ModelError("provider_disabled", "该模型服务已停用，请在模型中心启用或选择其他服务")
    else:
        stmt = (
            select(ModelProvider)
            .where(ModelProvider.enabled.is_(True))
            .order_by(ModelProvider.is_default.desc(), ModelProvider.created_at.asc())
            .limit(1)
        )
        provider = (await session.execute(stmt)).scalar_one_or_none()
        if provider is None:
            raise ModelError("no_provider", "尚未配置可用的模型服务，请先到「模型中心」添加并启用")

    chosen_model = (model or "").strip() or provider.default_model.strip()
    if not chosen_model:
        raise ModelError("missing_model", f"「{provider.name}」没有设置默认模型，请指定模型名称")

    api_key: str | None = None
    if provider.api_key_ref:
        try:
            api_key = get_secret(provider.api_key_ref)
        except CredentialError as exc:
            raise ModelError("credential_unavailable", str(exc)) from exc
    if provider.kind != "ollama" and not api_key:
        raise ModelError("missing_api_key", f"「{provider.name}」尚未配置 API Key，请在模型中心填写")

    try:
        base_url = normalize_base_url(provider.kind, provider.base_url)
    except ModelError as exc:
        raise ModelError(exc.code, f"「{provider.name}」的 Base URL 配置有误：{exc.message}") from exc

    return ChatTarget(
        provider_id=provider.id,
        provider_name=provider.name,
        kind=provider.kind,
        base_url=base_url,
        api_key=api_key,
        model=chosen_model,
    )

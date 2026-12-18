import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { ApiError, apiPatch, apiPost, apiDelete } from '../lib/api';
import {
  KIND_DEFAULT_URL,
  KIND_LABELS,
  KIND_NEEDS_KEY,
  type CredentialsInfo,
  type Provider,
  type ProviderKind,
  type ProviderPayload,
  type ProviderTestResult,
} from '../lib/types';

interface Props {
  providers: Provider[];
  loading: boolean;
  error: string | null;
  credentials: CredentialsInfo | null;
  onChanged: () => Promise<void> | void;
  onBack: () => void;
  onOpenChat: () => void;
}

interface FormState {
  id: string | null;
  name: string;
  kind: ProviderKind;
  base_url: string;
  default_model: string;
  fallback: string;
  api_key: string;
  enabled: boolean;
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  kind: 'openai_compatible',
  base_url: '',
  default_model: '',
  fallback: '',
  api_key: '',
  enabled: true,
};

const PRESETS: { label: string; hint: string; patch: Partial<FormState> }[] = [
  {
    label: 'DeepSeek',
    hint: 'OpenAI 兼容',
    patch: { name: 'DeepSeek', kind: 'openai_compatible', base_url: 'https://api.deepseek.com/v1', default_model: 'deepseek-chat', fallback: 'deepseek-reasoner' },
  },
  {
    label: 'OpenAI',
    hint: '官方',
    patch: { name: 'OpenAI', kind: 'openai', base_url: '', default_model: '' },
  },
  {
    label: 'Anthropic',
    hint: '官方',
    patch: { name: 'Anthropic', kind: 'anthropic', base_url: '', default_model: '' },
  },
  {
    label: 'Ollama 本地',
    hint: '无需 Key',
    patch: { name: 'Ollama', kind: 'ollama', base_url: '', default_model: '', fallback: '' },
  },
];

function splitModels(raw: string): string[] {
  return Array.from(new Set(raw.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)));
}

function formatWhen(ts: number | null): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export default function ModelCenterView({ providers, loading, error, credentials, onChanged, onBack, onOpenChat }: Props) {
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingForm, setTestingForm] = useState(false);
  const [formTest, setFormTest] = useState<ProviderTestResult | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const enabledCount = useMemo(() => providers.filter((p) => p.enabled).length, [providers]);

  // ------------------------------------------------------------------ 表单

  const openCreate = (preset?: Partial<FormState>) => {
    setForm({ ...EMPTY_FORM, ...(preset ?? {}) });
    setFormError(null);
    setFormTest(null);
    setShowKey(false);
  };

  const openEdit = (p: Provider) => {
    setForm({
      id: p.id,
      name: p.name,
      kind: p.kind,
      base_url: p.base_url,
      default_model: p.default_model,
      fallback: p.fallback_models.join(', '),
      api_key: '',
      enabled: p.enabled,
    });
    setFormError(null);
    setFormTest(null);
    setShowKey(false);
  };

  const patchForm = (patch: Partial<FormState>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setFormTest(null);
  };

  const changeKind = (kind: ProviderKind) => {
    if (!form) return;
    // 原 Base URL 为空或仍是旧类型的默认值时，自动切换为新类型默认值
    const oldDefault = KIND_DEFAULT_URL[form.kind];
    const nextBase = !form.base_url || form.base_url === oldDefault ? KIND_DEFAULT_URL[kind] : form.base_url;
    patchForm({ kind, base_url: nextBase });
  };

  const buildPayload = (): ProviderPayload => {
    if (!form) throw new Error('empty form');
    return {
      name: form.name.trim(),
      kind: form.kind,
      base_url: form.base_url.trim(),
      default_model: form.default_model.trim(),
      fallback_models: splitModels(form.fallback),
      enabled: form.enabled,
    };
  };

  const testForm = async () => {
    if (!form || testingForm) return;
    setTestingForm(true);
    setFormTest(null);
    setFormError(null);
    try {
      const base = buildPayload();
      let result: ProviderTestResult;
      if (form.id) {
        const body: Record<string, unknown> = {
          base_url: base.base_url,
          model: base.default_model,
        };
        if (form.api_key.trim()) body.api_key = form.api_key.trim();
        result = await apiPost<ProviderTestResult>(`/api/v1/providers/${form.id}/test`, body, 40000);
      } else {
        result = await apiPost<ProviderTestResult>(
          '/api/v1/providers/test',
          { kind: base.kind, base_url: base.base_url, default_model: base.default_model, api_key: form.api_key.trim() || undefined },
          40000,
        );
      }
      setFormTest(result);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '测试连接失败');
    } finally {
      setTestingForm(false);
    }
  };

  const saveForm = async () => {
    if (!form || saving) return;
    if (!form.name.trim()) return setFormError('请填写服务名称');
    if (!form.default_model.trim()) return setFormError('请填写默认模型');
    if (form.kind === 'openai_compatible' && !form.base_url.trim()) return setFormError('OpenAI 兼容服务必须填写 Base URL');
    setSaving(true);
    setFormError(null);
    try {
      const base = buildPayload();
      if (form.id) {
        const body: Record<string, unknown> = {
          name: base.name,
          base_url: base.base_url,
          default_model: base.default_model,
          fallback_models: base.fallback_models,
          enabled: base.enabled,
        };
        if (form.api_key.trim()) body.api_key = form.api_key.trim();
        await apiPatch(`/api/v1/providers/${form.id}`, body);
      } else {
        const body: Record<string, unknown> = { ...base };
        if (form.api_key.trim()) body.api_key = form.api_key.trim();
        await apiPost('/api/v1/providers', body);
      }
      setForm(null);
      await onChanged();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  // ------------------------------------------------------------------ 列表操作

  const runAction = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id);
    setActionError(null);
    try {
      await fn();
      await onChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '操作失败，请重试');
    } finally {
      setBusyId(null);
    }
  };

  const testSaved = async (p: Provider) => {
    setTestingId(p.id);
    setActionError(null);
    let result: ProviderTestResult;
    try {
      result = await apiPost<ProviderTestResult>(`/api/v1/providers/${p.id}/test`, {}, 40000);
    } catch (err) {
      result = { ok: false, message: err instanceof ApiError ? err.message : '测试失败' };
    }
    // 测试结果与列表刷新分开：刷新失败也不能把已经成功的测试结果覆盖成失败
    setTestResults((prev) => ({ ...prev, [p.id]: result }));
    setTestingId(null);
    void onChanged();
  };

  const removeProvider = async (p: Provider) => {
    setBusyId(p.id);
    setActionError(null);
    try {
      await apiDelete(`/api/v1/providers/${p.id}`);
      setConfirmDeleteId(null);
      await onChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '删除失败，请重试');
    } finally {
      setBusyId(null);
    }
  };

  // ------------------------------------------------------------------ 渲染

  return (
    <div className="mx-auto w-full max-w-[1040px] px-7 pb-16 pt-3">
      {/* 头部 */}
      <section className="fade-up glass rounded-[28px] p-7">
        <div className="flex flex-wrap items-start gap-4">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
            <Cpu size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[24px] font-semibold tracking-tight text-ink">模型中心</h1>
              <span className="mono rounded-full px-2.5 py-1 text-[10px] tracking-[0.06em]" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}>
                阶段二 · 已启用
              </span>
            </div>
            <div className="mt-1.5 text-[12.5px] text-muted">
              已配置 {providers.length} 个服务 · {enabledCount} 个启用中 · OpenAI / Anthropic / OpenAI 兼容 / 本地 Ollama
            </div>
            <p className="mt-3 max-w-[640px] text-[13px] leading-[1.85] text-muted">
              添加模型服务后即可在对话中切换使用。API Key 通过系统凭据库保存，数据库只记录凭据引用名，界面只显示掩码。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" className="ghost-btn" onClick={onBack}>
              <ArrowLeft size={13} />
              启动台
            </button>
            <button type="button" className="primary-btn" style={{ height: 36 }} onClick={() => openCreate()}>
              <Plus size={14} />
              新增模型服务
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 rounded-2xl border px-4 py-3" style={{ borderColor: 'var(--line)', background: 'var(--panel)' }}>
          <ShieldCheck size={14} style={{ color: 'var(--ok)' }} />
          <span className="text-[12px] text-muted">
            凭据存放：<span className="mono text-[11.5px] text-ink">{credentials?.backend || '系统凭据库'}</span>
            {credentials?.available ? ' · 可用' : ' · 不可用'} · API Key 不明文入库、不进日志、不下发到页面
          </span>
          {enabledCount > 0 && (
            <button type="button" className="ghost-btn ml-auto h-8" onClick={onOpenChat}>
              去对话
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </section>

      {error && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl border px-4 py-3" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}>
          <TriangleAlert size={15} style={{ color: 'var(--danger)' }} />
          <span className="text-[12.5px] text-ink">{error}</span>
        </div>
      )}
      {actionError && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl border px-4 py-3" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}>
          <TriangleAlert size={15} style={{ color: 'var(--danger)' }} />
          <span className="text-[12.5px] text-ink">{actionError}</span>
          <button type="button" className="icon-btn ml-auto h-7 w-7" onClick={() => setActionError(null)} aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      )}

      {/* 列表 */}
      <div className="mt-6">
        <div className="mb-3 flex items-end justify-between px-1">
          <div>
            <div className="mono text-[9.5px] tracking-[0.22em] text-faint">PROVIDERS</div>
            <h2 className="mt-1 text-[16px] font-medium text-ink">模型服务</h2>
          </div>
          <span className="mono text-[10px] text-faint">{providers.length} 个</span>
        </div>

        {loading && providers.length === 0 && (
          <div className="glass flex items-center gap-2 rounded-2xl px-5 py-6 text-[12.5px] text-muted">
            <RefreshCw size={14} className="animate-spin" />
            正在读取模型服务…
          </div>
        )}

        {!loading && providers.length === 0 && (
          <div className="fade-up rounded-[24px] border border-dashed px-6 py-9 text-center" style={{ borderColor: 'var(--line-strong)', background: 'var(--panel)' }}>
            <div className="mx-auto grid h-11 w-11 place-items-center rounded-2xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
              <KeyRound size={20} />
            </div>
            <div className="mt-4 text-[15px] font-medium text-ink">还没有配置任何模型服务</div>
            <p className="mx-auto mt-2 max-w-[460px] text-[12.5px] leading-relaxed text-muted">
              选择一个常用服务快速填入模板，再填写你的 API Key 与模型名称。Key 只会保存在本机系统凭据库。
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" className="ghost-btn h-9" onClick={() => openCreate(p.patch)}>
                  <Plus size={13} />
                  {p.label}
                  <span className="mono text-[9.5px] text-faint">{p.hint}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3">
          {providers.map((p) => {
            const result = testResults[p.id];
            const testing = testingId === p.id;
            const busy = busyId === p.id;
            const needsKey = KIND_NEEDS_KEY[p.kind];
            return (
              <article
                key={p.id}
                className="fade-up rounded-[22px] border px-5 py-4 transition-colors"
                style={{
                  borderColor: p.is_default ? 'color-mix(in srgb, var(--accent) 38%, var(--line))' : 'var(--line)',
                  background: p.is_default ? 'var(--panel-strong)' : 'var(--panel)',
                }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14.5px] font-medium text-ink">{p.name}</span>
                  <span className="mono rounded-full border border-line px-2 py-0.5 text-[9.5px] tracking-[0.05em] text-muted">{KIND_LABELS[p.kind]}</span>
                  {p.is_default && (
                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                      <Star size={10} fill="currentColor" />
                      默认
                    </span>
                  )}
                  {!p.enabled && (
                    <span className="mono rounded-full px-2 py-0.5 text-[9.5px]" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
                      已停用
                    </span>
                  )}
                  {p.last_test_status && (
                    <span className="mono text-[9.5px]" style={{ color: p.last_test_status === 'ok' ? 'var(--ok)' : 'var(--danger)' }}>
                      上次测试{p.last_test_status === 'ok' ? '成功' : '失败'} · {formatWhen(p.last_test_at)}
                    </span>
                  )}
                  <button
                    type="button"
                    className="ghost-btn ml-auto h-8"
                    onClick={() => void testSaved(p)}
                    disabled={testing || busy}
                  >
                    <RefreshCw size={12} className={testing ? 'animate-spin' : ''} />
                    {testing ? '测试中…' : '测试连接'}
                  </button>
                </div>

                <div className="mt-3 grid gap-2 text-[12px] sm:grid-cols-2">
                  <div className="min-w-0">
                    <span className="text-faint">Base URL　</span>
                    <span className="mono break-all text-[11.5px] text-muted">{p.base_url}</span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-faint">模型　</span>
                    <span className="mono text-[11.5px] text-ink">{p.default_model}</span>
                    {p.fallback_models.length > 0 && (
                      <span className="mono text-[11px] text-faint"> ＋ {p.fallback_models.join(' · ')}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <KeyRound size={12} style={{ color: p.has_key ? 'var(--ok)' : 'var(--faint)' }} />
                    <span className="text-muted">
                      {p.has_key ? (
                        <>
                          API Key 已存凭据库 <span className="mono text-[11px] text-ink">{p.key_hint}</span>
                        </>
                      ) : needsKey ? (
                        <span style={{ color: 'var(--warn)' }}>尚未配置 API Key（对话前需填写）</span>
                      ) : (
                        '本地服务，无需 API Key'
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                    {!p.is_default && p.enabled && (
                      <button
                        type="button"
                        className="ghost-btn h-8"
                        disabled={busy}
                        onClick={() => void runAction(p.id, () => apiPatch(`/api/v1/providers/${p.id}`, { is_default: true }))}
                      >
                        <Star size={12} />
                        设为默认
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost-btn h-8"
                      disabled={busy}
                      onClick={() => void runAction(p.id, () => apiPatch(`/api/v1/providers/${p.id}`, { enabled: !p.enabled }))}
                    >
                      <Power size={12} />
                      {p.enabled ? '停用' : '启用'}
                    </button>
                    <button type="button" className="ghost-btn h-8" disabled={busy} onClick={() => openEdit(p)}>
                      <Pencil size={12} />
                      编辑
                    </button>
                    {confirmDeleteId === p.id ? (
                      <>
                        <button
                          type="button"
                          className="ghost-btn h-8"
                          style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 45%, transparent)' }}
                          disabled={busy}
                          onClick={() => void removeProvider(p)}
                        >
                          <Trash2 size={12} />
                          确认删除
                        </button>
                        <button type="button" className="ghost-btn h-8" onClick={() => setConfirmDeleteId(null)}>
                          取消
                        </button>
                      </>
                    ) : (
                      <button type="button" className="ghost-btn h-8" disabled={busy} onClick={() => setConfirmDeleteId(p.id)}>
                        <Trash2 size={12} />
                        删除
                      </button>
                    )}
                  </div>
                </div>

                {result && (
                  <div
                    className="mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-[12px]"
                    style={{
                      borderColor: result.ok ? 'color-mix(in srgb, var(--ok) 36%, transparent)' : 'color-mix(in srgb, var(--danger) 40%, transparent)',
                      background: result.ok ? 'var(--ok-soft)' : 'var(--danger-soft)',
                    }}
                  >
                    {result.ok ? (
                      <>
                        <Check size={13} className="mt-[2px] shrink-0" style={{ color: 'var(--ok)' }} />
                        <span className="text-ink">
                          连接成功 · {result.latency_ms} ms · 模型 <span className="mono text-[11.5px]">{result.model}</span>
                          {result.reply ? (
                            <span className="text-muted"> · 回复：<span className="mono text-[11.5px]">{result.reply.slice(0, 60)}</span></span>
                          ) : null}
                        </span>
                      </>
                    ) : (
                      <>
                        <TriangleAlert size={13} className="mt-[2px] shrink-0" style={{ color: 'var(--danger)' }} />
                        <span className="text-ink">
                          测试失败：{result.message || '未知错误'}
                          {result.code ? <span className="mono ml-1 text-[10px] text-faint">[{result.code}]</span> : null}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>

      {/* 新增 / 编辑弹窗 */}
      {form && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
          style={{ background: 'color-mix(in srgb, #05060a 62%, transparent)', backdropFilter: 'blur(6px)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) setForm(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={form.id ? '编辑模型服务' : '新增模型服务'}
            className="modal-card fade-up w-full max-w-[560px] max-h-[88vh] overflow-y-auto rounded-[24px] p-6"
          >
            <div className="flex items-center gap-2">
              <h2 className="text-[17px] font-medium text-ink">{form.id ? '编辑模型服务' : '新增模型服务'}</h2>
              <button type="button" className="icon-btn ml-auto h-8 w-8" onClick={() => setForm(null)} aria-label="关闭弹窗">
                <X size={15} />
              </button>
            </div>

            {!form.id && (
              <div className="mt-4">
                <div className="mb-2 text-[11px] text-faint">快速模板</div>
                <div className="flex flex-wrap gap-2">
                  {PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className="chip cursor-pointer transition-colors hover:border-line-strong"
                      onClick={() => {
                        setForm({ ...EMPTY_FORM, ...p.patch });
                        setFormTest(null);
                        setFormError(null);
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-[12px] text-muted">服务名称</span>
                  <input
                    className="field"
                    value={form.name}
                    onChange={(e) => patchForm({ name: e.target.value })}
                    placeholder="例如 DeepSeek"
                    maxLength={80}
                    autoFocus
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[12px] text-muted">服务类型</span>
                  <select
                    className="field"
                    value={form.kind}
                    disabled={Boolean(form.id)}
                    onChange={(e) => changeKind(e.target.value as ProviderKind)}
                    title={form.id ? '已有服务的类型不可修改' : undefined}
                  >
                    {(Object.keys(KIND_LABELS) as ProviderKind[]).map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block">
                <span className="mb-1.5 block text-[12px] text-muted">
                  Base URL
                  {form.kind === 'openai_compatible' ? <span style={{ color: 'var(--warn)' }}>（必填）</span> : <span className="text-faint">（留空使用默认地址）</span>}
                </span>
                <input
                  className="field mono"
                  value={form.base_url}
                  onChange={(e) => patchForm({ base_url: e.target.value })}
                  placeholder={KIND_DEFAULT_URL[form.kind] || 'https://api.example.com/v1'}
                  spellCheck={false}
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-[12px] text-muted">默认模型</span>
                  <input
                    className="field mono"
                    value={form.default_model}
                    onChange={(e) => patchForm({ default_model: e.target.value })}
                    placeholder={form.kind === 'ollama' ? '例如 qwen2.5' : form.kind === 'anthropic' ? '例如 claude-sonnet-4-5' : '例如 deepseek-chat'}
                    spellCheck={false}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[12px] text-muted">备用模型<span className="text-faint">（可选，逗号分隔）</span></span>
                  <input
                    className="field mono"
                    value={form.fallback}
                    onChange={(e) => patchForm({ fallback: e.target.value })}
                    placeholder="例如 deepseek-reasoner"
                    spellCheck={false}
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1.5 block text-[12px] text-muted">
                  API Key
                  {KIND_NEEDS_KEY[form.kind] ? (
                    <span className="text-faint">
                      {form.id ? '（留空则保持现有 Key 不变）' : '（仅保存到系统凭据库）'}
                    </span>
                  ) : (
                    <span className="text-faint">（本地 Ollama 通常无需填写）</span>
                  )}
                </span>
                <div className="relative">
                  <input
                    className="field mono pr-10"
                    type={showKey ? 'text' : 'password'}
                    value={form.api_key}
                    onChange={(e) => patchForm({ api_key: e.target.value })}
                    placeholder={form.id ? '已配置的 Key 不会回显，留空保持不变' : 'sk-…'}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="icon-btn absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2"
                    onClick={() => setShowKey((s) => !s)}
                    aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                  >
                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <span className="mt-1.5 block text-[11px] leading-relaxed text-faint">
                  留空不会清除已有 Key；填入新值会覆盖旧 Key。凭据库条目随服务创建 / 删除而写入 / 清理。
                </span>
              </label>

              {form.id && (
                <label className="flex items-center gap-2 text-[12.5px] text-muted">
                  <input type="checkbox" checked={form.enabled} onChange={(e) => patchForm({ enabled: e.target.checked })} />
                  启用该服务（停用后对话不可选择）
                </label>
              )}
            </div>

            {formTest && (
              <div
                className="mt-4 rounded-xl border px-3.5 py-3 text-[12.5px]"
                style={{
                  borderColor: formTest.ok ? 'color-mix(in srgb, var(--ok) 36%, transparent)' : 'color-mix(in srgb, var(--danger) 40%, transparent)',
                  background: formTest.ok ? 'var(--ok-soft)' : 'var(--danger-soft)',
                }}
              >
                {formTest.ok ? (
                  <span className="text-ink">
                    <Check size={13} className="mr-1 inline" style={{ color: 'var(--ok)' }} />
                    连接成功 · {formTest.latency_ms} ms · 模型 <span className="mono text-[11.5px]">{formTest.model}</span> · 回复：
                    <span className="mono text-[11.5px]">{formTest.reply || '（空）'}</span>
                  </span>
                ) : (
                  <span className="text-ink">
                    <TriangleAlert size={13} className="mr-1 inline" style={{ color: 'var(--danger)' }} />
                    测试失败：{formTest.message || '未知错误'}
                  </span>
                )}
              </div>
            )}
            {formError && (
              <div className="mt-4 rounded-xl border px-3.5 py-2.5 text-[12.5px] text-ink" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}>
                {formError}
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <button type="button" className="ghost-btn" onClick={() => void testForm()} disabled={testingForm || saving}>
                <RefreshCw size={13} className={testingForm ? 'animate-spin' : ''} />
                {testingForm ? '测试中…' : '测试连接'}
              </button>
              <span className="text-[11px] text-faint">测试不会保存任何内容</span>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" className="ghost-btn" onClick={() => setForm(null)} disabled={saving}>
                  取消
                </button>
                <button type="button" className="primary-btn" style={{ height: 34 }} onClick={() => void saveForm()} disabled={saving}>
                  {saving ? '保存中…' : form.id ? '保存修改' : '保存并启用'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

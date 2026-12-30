import {FilterBox} from '../components/SectionTabs';
import ModuleHeader from '../components/ModuleHeader';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  Cpu,
  Download,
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
import { ApiError, apiPatch, apiPost, apiDelete, apiGet } from '../lib/api';
import {
  KIND_DEFAULT_URL,
  KIND_LABELS,
  KIND_NEEDS_KEY,
  type CredentialsInfo,
  type FetchModelsResult,
  type ModelCatalogItem,
  type Provider,
  type ProviderKind,
  type ProviderPayload,
  type ProviderTestResult,
  type VendorPreset,
} from '../lib/types';
import { ProviderMark } from '../components/ModuleArt';
import { vendorLabel } from '../lib/debate';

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
  vendor: string;
  base_url: string;
  default_model: string;
  fallback: string;
  input_price: string;
  output_price: string;
  currency: string;
  api_key: string;
  enabled: boolean;
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  kind: 'openai_compatible',
  vendor: 'custom',
  base_url: '',
  default_model: '',
  fallback: '',
  input_price: '',
  output_price: '',
  currency: 'CNY',
  api_key: '',
  enabled: true,
};

const VENDOR_KIND_LABEL: Record<string, string> = {
  openai: '官方',
  anthropic: '官方',
  google: 'Gemini 协议',
  ollama: '无需 Key',
  openai_compatible: 'OpenAI 兼容',
  custom: '自定义',
};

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

  // 供应商预置（来自后端 /providers/vendors，前端不硬编码模型名与端点）
  const [showPresets, setShowPresets] = useState(false);
  const [vendorQuery,setVendorQuery]=useState('');
  const [vendors, setVendors] = useState<VendorPreset[]>([]);
  // 模型目录展开状态与管理输入
  const [catalogOpenId, setCatalogOpenId] = useState<string | null>(null);
  const [newModel, setNewModel] = useState<Record<string, string>>({});
  const [catalogBusy, setCatalogBusy] = useState<string | null>(null);
  const [catalogMsg, setCatalogMsg] = useState<Record<string, { ok: boolean; text: string }>>({});

  useEffect(() => {
    let alive = true;
    apiGet<{ vendors: VendorPreset[] }>('/api/v1/providers/vendors')
      .then((res) => {
        if (alive) setVendors(res.vendors);
      })
      .catch(() => {
        /* 预置读取失败不影响已有服务的编辑 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const enabledCount = useMemo(() => providers.filter((p) => p.enabled).length, [providers]);

  const [serviceQuery, setServiceQuery] = useState('');
  const [scope, setScope] = useState('all');
  const groups = [
    { id: 'all', label: '全部服务', items: providers },
    { id: 'enabled', label: '已启用', items: providers.filter(p => p.enabled) },
    { id: 'disabled', label: '已停用', items: providers.filter(p => !p.enabled) },
    { id: 'failed', label: '上次测试失败', items: providers.filter(p => p.last_test_status && p.last_test_status !== 'ok') },
    { id: 'untested', label: '尚未测试', items: providers.filter(p => !p.last_test_status) },
  ];
  const matchingProviders = (groups.find(group => group.id === scope)?.items ?? providers).filter((provider) =>
    [provider.name, vendorLabel(provider.vendor), provider.default_model, ...provider.fallback_models]
      .join(' ').toLowerCase().includes(serviceQuery.trim().toLowerCase()),
  );

  const matchingVendors = vendors.filter((v) =>
    v.key !== 'custom' && [v.label, v.key, ...v.models].join(' ').toLowerCase().includes(vendorQuery.trim().toLowerCase())
  );
  const presetOf = (vendor: string) => vendors.find((v) => v.key === vendor);

  // ------------------------------------------------------------------ 表单

  const openCreate = (patch?: Partial<FormState>) => {
    setShowPresets(false);
    setForm({ ...EMPTY_FORM, ...(patch ?? {}) });
    setFormError(null);
    setFormTest(null);
    setShowKey(false);
  };

  const applyVendor = (vendorKey: string) => {
    const preset = presetOf(vendorKey);
    if (!preset) {
      patchForm({ vendor: vendorKey });
      return;
    }
    const oldDefault = KIND_DEFAULT_URL[form?.kind ?? 'openai_compatible'];
    const keepBase = form && form.base_url && form.base_url !== oldDefault;
    patchForm({
      vendor: preset.key,
      kind: preset.kind,
      name: form && form.name.trim() ? form.name : preset.label,
      base_url: keepBase ? form?.base_url ?? '' : preset.base_url,
      default_model: preset.models[0] ?? '',
      fallback: preset.models.slice(1).join(', '),
    });
  };

  const openEdit = (p: Provider) => {
    setForm({
      id: p.id,
      name: p.name,
      kind: p.kind,
      vendor: p.vendor || 'custom',
      base_url: p.base_url,
      default_model: p.default_model,
      fallback: p.fallback_models.join(', '),
      input_price: p.pricing?.input_per_mtok ? String(p.pricing.input_per_mtok) : '',
      output_price: p.pricing?.output_per_mtok ? String(p.pricing.output_per_mtok) : '',
      currency: p.pricing?.currency || 'CNY',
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
      vendor: form.vendor || 'custom',
      base_url: form.base_url.trim(),
      default_model: form.default_model.trim(),
      fallback_models: splitModels(form.fallback),
      pricing: {
        input_per_mtok: Number(form.input_price) || 0,
        output_per_mtok: Number(form.output_price) || 0,
        currency: (form.currency || 'CNY').trim().toUpperCase() || 'CNY',
      },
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
          vendor: base.vendor,
          base_url: base.base_url,
          default_model: base.default_model,
          fallback_models: base.fallback_models,
          pricing: base.pricing,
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

  // ------------------------------------------------------------------ 模型目录

  const fetchRemoteModels = async (p: Provider) => {
    setCatalogBusy(`fetch-${p.id}`);
    setCatalogMsg((m) => ({ ...m, [p.id]: { ok: true, text: '正在从供应商接口获取模型列表…' } }));
    try {
      const res = await apiPost<FetchModelsResult>(`/api/v1/providers/${p.id}/fetch-models`, {}, 40000);
      if (res.ok) {
        setCatalogMsg((m) => ({
          ...m,
          [p.id]: { ok: true, text: `远端返回 ${res.fetched ?? 0} 个模型，新增 ${res.added ?? 0} 个到目录` },
        }));
        await onChanged();
      } else {
        setCatalogMsg((m) => ({ ...m, [p.id]: { ok: false, text: `获取失败：${res.message || res.code || '未知错误'}` } }));
      }
    } catch (err) {
      setCatalogMsg((m) => ({ ...m, [p.id]: { ok: false, text: err instanceof ApiError ? err.message : '获取模型列表失败' } }));
    } finally {
      setCatalogBusy(null);
    }
  };

  const addCatalogModel = async (p: Provider) => {
    const modelId = (newModel[p.id] || '').trim();
    if (!modelId) return;
    setCatalogBusy(`add-${p.id}`);
    try {
      await apiPost(`/api/v1/providers/${p.id}/models`, { model_id: modelId });
      setNewModel((m) => ({ ...m, [p.id]: '' }));
      setCatalogMsg((m) => ({ ...m, [p.id]: { ok: true, text: `已手动添加模型 ${modelId}` } }));
      await onChanged();
    } catch (err) {
      setCatalogMsg((m) => ({ ...m, [p.id]: { ok: false, text: err instanceof ApiError ? err.message : '添加模型失败' } }));
    } finally {
      setCatalogBusy(null);
    }
  };

  const removeCatalogModel = async (p: Provider, modelId: string) => {
    setCatalogBusy(`del-${p.id}-${modelId}`);
    try {
      await apiDelete(`/api/v1/providers/${p.id}/models?model_id=${encodeURIComponent(modelId)}`);
      setCatalogMsg((m) => ({ ...m, [p.id]: { ok: true, text: `已移除模型 ${modelId}` } }));
      await onChanged();
    } catch (err) {
      setCatalogMsg((m) => ({ ...m, [p.id]: { ok: false, text: err instanceof ApiError ? err.message : '移除模型失败' } }));
    } finally {
      setCatalogBusy(null);
    }
  };

  // ------------------------------------------------------------------ 渲染

  return (
    <div className="mx-auto w-full max-w-[1040px] px-7 pb-16 pt-3">
      {/* 头部 */}
      <section className="fade-up glass rounded-[28px] p-7">
        <ModuleHeader icon={Cpu} title="模型中心" badge={<>{enabledCount} / {providers.length} 已启用</>}
          description="管理模型服务、默认模型和费用，测试连接与响应。">
          <button type="button" className="ghost-btn" onClick={onBack}>
              <ArrowLeft size={13} />
              启动台
            </button>
          <button type="button" className="primary-btn" style={{ height: 36 }} onClick={() => openCreate()}>
              <Plus size={14} />
              新增模型服务
            </button>
        </ModuleHeader>

        <div className="provider-vault mt-5 flex flex-wrap items-center gap-2 rounded-2xl border border-line px-4 py-3">
          <ShieldCheck size={15} style={{ color: credentials?.available ? 'var(--ok)' : 'var(--muted)' }} />
          <span className="text-[12px] text-muted">
            凭据库 <span className="mono text-[11.5px] text-ink">{credentials?.backend || '系统凭据库'}</span>
            {!credentials ? ' · 检测中' : credentials.available ? ' · 可用' : ' · 不可用'}　API Key 不明文入库、不进日志、不下发到页面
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
        {providers.length > 0 && <div className="table-tools">
          <h2 className="text-[17px] font-semibold text-ink">
            模型服务 <span className="recent-count">{providers.length}</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <FilterBox label="查找服务或模型" value={serviceQuery} onChange={setServiceQuery}/>
            <button type="button" className="ghost-btn" aria-expanded={showPresets} onClick={() => setShowPresets(!showPresets)}>
              {showPresets ? '收起预设' : '浏览预设'}
            </button>
          </div>
        </div>}

        {providers.length > 0 && (
          <div className="provider-filters" role="group" aria-label="筛选模型服务">
            {groups.map(group => (
              <button key={group.id} type="button" aria-pressed={scope === group.id}
                onClick={() => setScope(group.id)}>
                {group.label} <span>{group.items.length}</span>
              </button>
            ))}
          </div>
        )}
        {loading && providers.length === 0 && (
          <div className="glass flex items-center gap-2 rounded-2xl px-5 py-6 text-[12.5px] text-muted">
            <RefreshCw size={14} className="animate-spin" />
            正在读取模型服务…
          </div>
        )}

        {((!loading && providers.length === 0) || (providers.length > 0 && showPresets)) && (
          <div className="fade-up vendor-picker mb-6">
            <div className="table-tools">
              <div><strong>选择模型供应商</strong><p>选择预设以填入服务地址和默认模型，或添加自定义服务。</p></div>
              <FilterBox label="查找供应商" value={vendorQuery} onChange={setVendorQuery}/>
            </div>
            {!matchingVendors.length && vendorQuery && <p className="no-results">没有匹配的供应商或模型</p>}
            <div className="vendor-templates">
              {matchingVendors.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  className="ghost-btn h-9"
                  onClick={() =>
                    openCreate({
                      name: v.label,
                      vendor: v.key,
                      kind: v.kind,
                      base_url: v.base_url,
                      default_model: v.models[0] ?? '',
                      fallback: v.models.slice(1).join(', '),
                    })
                  }
                >
                  <span className="vendor-initial" data-vendor={v.key} aria-hidden="true">
                    <ProviderMark vendor={v.key}/>
                  </span>
                  <span className="vendor-name">{v.label}<small>{VENDOR_KIND_LABEL[v.key] || KIND_LABELS[v.kind]}</small></span>
                  <span className="vendor-preview" title={v.models.join(' · ')}>
                    <code>{v.models[0] || '手动填写模型 ID'}</code>
                    {v.models.length>1 && <span>+{v.models.length-1}</span>}
                  </span>
                  <Plus className="ml-auto" size={14}/>
                </button>
              ))}
              <button type="button" className="ghost-btn vendor-custom" onClick={() => openCreate()}>
                <Plus size={15} />
                自定义供应商
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3">
          {providers.length > 0 && !matchingProviders.length && (
            <div className="no-results">
              没有匹配的模型服务
              <button className="ghost-btn ml-3" onClick={() => { setScope('all'); setServiceQuery(''); }}>清除筛选</button>
            </div>
          )}
          {matchingProviders.map((p) => {
            const result = testResults[p.id];
            const testing = testingId === p.id;
            const busy = busyId === p.id;
            const needsKey = KIND_NEEDS_KEY[p.kind];
            const labels = [p.name, vendorLabel(p.vendor), KIND_LABELS[p.kind]];
            const uniqueLabels = labels.filter((label, index) => {
              const normalize = (s: string) => s.toLowerCase().replace(/[\s()（）]/g, '');
              return labels.findIndex((item) => normalize(item) === normalize(label)) === index;
            });
            return (
              <article
                key={p.id}
                data-default={p.is_default || undefined}
                className="provider-card fade-up rounded-xl border border-line bg-elev px-5 py-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <ProviderMark vendor={p.vendor||p.kind}/>
                  <span className="text-[15px] font-semibold text-ink">{p.name}</span>
                  {uniqueLabels.length > 1 && <span className="text-[12px] text-muted">
                    {uniqueLabels.slice(1).join(' · ')}
                  </span>}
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

                {/* 费用 · 能力标记 · 模型目录 */}
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-line bg-panel-strong px-3 py-2 text-[11px] text-muted">
                  <span>
                    <span className="text-faint">费用单价：</span>
                    {Number(p.pricing?.input_per_mtok || 0) > 0 || Number(p.pricing?.output_per_mtok || 0) > 0 ? (
                      <span className="mono text-[10.5px] text-ink">
                        输入 {Number(p.pricing?.input_per_mtok || 0)} / 输出 {Number(p.pricing?.output_per_mtok || 0)} {p.pricing?.currency || 'CNY'} · 每百万 tokens
                      </span>
                    ) : (
                      <span className="text-faint">未配置（讨论费用按 0 统计）</span>
                    )}
                  </span>
                  <span className="hidden h-3 w-px sm:inline-block" style={{ background: 'var(--line)' }} />
                  <span className="flex flex-wrap items-center gap-1">
                    {(['chat', 'stream', 'usage', 'tools', 'structured_output'] as const).map((cap) => {
                      const on = Boolean(p.capabilities?.[cap]);
                      const label = { chat: '对话', stream: '流式', usage: 'Token 统计', tools: '工具调用', structured_output: '结构化输出' }[cap];
                      return (
                        <span
                          key={cap}
                          className="rounded-full px-1.5 py-0.5 text-[9.5px]"
                          style={{
                            background: on ? 'var(--ok-soft)' : 'var(--panel)',
                            color: on ? 'var(--ok)' : 'var(--faint)',
                            border: `1px solid ${on ? 'color-mix(in srgb, var(--ok) 30%, transparent)' : 'var(--line)'}`,
                          }}
                          title={on ? '适配层支持' : '当前适配层不支持该能力（如实标记，不会假装支持）'}
                        >
                          {label}
                          {on ? '' : ' · 不支持'}
                        </span>
                      );
                    })}
                  </span>
                  <button
                    type="button"
                    className="ghost-btn ml-auto h-7"
                    onClick={() => setCatalogOpenId(catalogOpenId === p.id ? null : p.id)}
                  >
                    <Boxes size={12} />
                    模型目录{(p.models ?? []).length} 个
                  </button>
                </div>

                {catalogOpenId === p.id && (
                  <div className="mt-2 rounded-xl border border-line bg-panel-strong px-3 py-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {(p.models ?? []).length === 0 && <span className="text-[11.5px] text-faint">目录为空，可手动添加或从远端获取</span>}
                      {(p.models ?? []).map((m: ModelCatalogItem) => (
                        <span key={m.id} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-2 py-1 text-[11px]">
                          <span className="mono text-[11px] text-ink">{m.model_id}</span>
                          {m.is_default && (
                            <span className="rounded-full px-1.5 text-[9px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                              默认
                            </span>
                          )}
                          <span className="mono text-[9px] text-faint">{m.source === 'remote' ? '远端' : m.source === 'preset' ? '预置' : '手动'}</span>
                          {!m.is_default && (
                            <button
                              type="button"
                              className="text-faint transition-colors hover:text-danger"
                              disabled={catalogBusy === `del-${p.id}-${m.model_id}`}
                              onClick={() => void removeCatalogModel(p, m.model_id)}
                              title="从模型目录移除（不影响默认模型）"
                              aria-label={`移除模型 ${m.model_id}`}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <input
                        className="field mono"
                        style={{ height: 32, maxWidth: 220, fontSize: 12 }}
                        placeholder="手动添加模型 ID"
                        value={newModel[p.id] ?? ''}
                        spellCheck={false}
                        onChange={(e) => setNewModel((mm) => ({ ...mm, [p.id]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void addCatalogModel(p);
                        }}
                      />
                      <button type="button" className="ghost-btn h-8" disabled={catalogBusy === `add-${p.id}` || !(newModel[p.id] || '').trim()} onClick={() => void addCatalogModel(p)}>
                        <Plus size={12} />
                        手动添加
                      </button>
                      <button type="button" className="ghost-btn h-8" disabled={catalogBusy === `fetch-${p.id}`} onClick={() => void fetchRemoteModels(p)}>
                        <Download size={12} className={catalogBusy === `fetch-${p.id}` ? 'animate-spin' : ''} />
                        {catalogBusy === `fetch-${p.id}` ? '获取中…' : '获取模型列表'}
                      </button>
                      <span className="text-[10.5px] text-faint">动态拉取不会改变默认 / 备用模型</span>
                    </div>
                    {catalogMsg[p.id] && (
                      <div
                        className="mt-2 rounded-lg border px-2.5 py-1.5 text-[11.5px]"
                        style={{
                          borderColor: catalogMsg[p.id].ok ? 'color-mix(in srgb, var(--ok) 32%, transparent)' : 'color-mix(in srgb, var(--danger) 40%, transparent)',
                          background: catalogMsg[p.id].ok ? 'var(--ok-soft)' : 'var(--danger-soft)',
                          color: 'var(--text)',
                        }}
                      >
                        {catalogMsg[p.id].text}
                      </div>
                    )}
                  </div>
                )}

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
          className="model-layer fixed inset-0 z-50 flex items-center justify-center p-6"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) setForm(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={form.id ? '编辑模型服务' : '新增模型服务'}
            className="modal-card fade-up w-full max-w-[610px] max-h-[90vh] overflow-y-auto rounded-[24px] p-6"
          >
            <div className="flex items-center gap-2">
              <h2 className="text-[17px] font-medium text-ink">{form.id ? '编辑模型服务' : '新增模型服务'}</h2>
              <button type="button" className="icon-btn ml-auto h-8 w-8" onClick={() => setForm(null)} aria-label="关闭弹窗">
                <X size={15} />
              </button>
            </div>

            {!form.id && (
              <div className="mt-4">
                <div className="mb-2 text-[11px] text-faint">厂商预置（来自后端供应商目录，可再手动修改）</div>
                <div className="flex flex-wrap gap-2">
                  {vendors.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      className="chip cursor-pointer transition-colors hover:border-line-strong"
                      title={v.base_url || '自定义 Base URL'}
                      onClick={() => {
                        const patch: Partial<FormState> = {
                          name: v.label,
                          vendor: v.key,
                          kind: v.kind,
                          base_url: v.base_url,
                          default_model: v.models[0] ?? '',
                          fallback: v.models.slice(1).join(', '),
                        };
                        setForm({ ...EMPTY_FORM, ...patch });
                        setFormTest(null);
                        setFormError(null);
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <ProviderMark vendor={v.key}/>{v.label}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className="chip cursor-pointer transition-colors hover:border-line-strong"
                    onClick={() => {
                      setForm({ ...EMPTY_FORM });
                      setFormTest(null);
                      setFormError(null);
                    }}
                  >
                    自定义
                  </button>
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
                  <span className="mb-1.5 block text-[12px] text-muted">厂商标识</span>
                  <select className="field" value={form.vendor} onChange={(e) => applyVendor(e.target.value)}>
                    <option value="custom">自定义 / 其他</option>
                    {vendors.map((v) => (
                      <option key={v.key} value={v.key}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-[12px] text-muted">协议适配器（服务类型）</span>
                  <select
                    className="field"
                    value={form.kind}
                    disabled={Boolean(form.id)}
                    onChange={(e) => changeKind(e.target.value as ProviderKind)}
                    title={form.id ? '已有服务的协议类型不可修改' : undefined}
                  >
                    {(Object.keys(KIND_LABELS) as ProviderKind[]).map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[12px] text-muted">当前适配层能力（如实标记）</span>
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-panel px-2.5 py-2 text-[10.5px]">
                    {(['chat', 'stream', 'usage', 'tools', 'structured_output'] as const).map((ck) => (
                      <span key={ck} className="rounded-full px-1.5 py-0.5" style={{ background: 'var(--panel-strong)', color: 'var(--faint)' }}>
                        {{ chat: '对话', stream: '流式', usage: 'Token 统计', tools: '工具调用', structured_output: '结构化输出' }[ck]}
                        {ck === 'tools' || ck === 'structured_output' ? ' · 不支持' : ''}
                      </span>
                    ))}
                  </div>
                </label>
              </div>

              <label className="block">
                <span className="mb-1.5 block text-[12px] text-muted">
                  Base URL
                  {form.kind === 'openai_compatible' && form.vendor === 'custom' ? <span style={{ color: 'var(--warn)' }}>（必填）</span> : <span className="text-faint">（留空使用默认地址）</span>}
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
                    placeholder={form.kind === 'ollama' ? '例如 qwen3.8' : form.kind === 'anthropic' ? '例如 claude-sonnet-5-5' : form.kind === 'gemini' ? '例如 gemini-3.8-flash' : '例如 deepseek-flash'}
                    spellCheck={false}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[12px] text-muted">备用模型<span className="text-faint">（可选，逗号分隔）</span></span>
                  <input
                    className="field mono"
                    value={form.fallback}
                    onChange={(e) => patchForm({ fallback: e.target.value })}
                    placeholder="例如 deepseek-v4-pro"
                    spellCheck={false}
                  />
                </label>
              </div>

              <div className="rounded-2xl border border-line bg-panel px-3.5 py-3">
                <div className="mb-2 text-[12px] text-muted">
                  费用单价<span className="text-faint">（每百万 tokens，用于多模型讨论的独立费用统计；留空按 0 计）</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-faint">输入单价</span>
                    <input
                      className="field mono"
                      type="number"
                      min={0}
                      step={0.01}
                      value={form.input_price}
                      onChange={(e) => patchForm({ input_price: e.target.value })}
                      placeholder="0"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-faint">输出单价</span>
                    <input
                      className="field mono"
                      type="number"
                      min={0}
                      step={0.01}
                      value={form.output_price}
                      onChange={(e) => patchForm({ output_price: e.target.value })}
                      placeholder="0"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-faint">币种</span>
                    <select className="field" value={form.currency} onChange={(e) => patchForm({ currency: e.target.value })}>
                      <option value="CNY">CNY</option>
                      <option value="USD">USD</option>
                      <option value="EUR">EUR</option>
                    </select>
                  </label>
                </div>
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

            <div className="model-buttons flex flex-wrap items-center gap-2 border-t border-line">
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

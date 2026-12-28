import { useEffect, useRef, useState } from 'react';
import { Route, Gauge, Sparkles, Wallet, ShieldCheck, ArrowRight, X, Check } from 'lucide-react';
import type { ModelOption, Provider } from '../lib/types';
import { apiPost } from '../lib/api';
import { studio, keyOf, type Option } from '../lib/studio';
import { ProviderMark } from './ModuleArt';
import '../studio.css';

const policies = [
  ['quality', '质量优先', Sparkles, '结合任务类型、模型能力、历史成功率和个人评分综合排序。'],
  ['speed', '极速响应', Gauge, '按最近 30 次调用的成功首字平均耗时排序。没有记录时参考质量。'],
  [
    'cost',
    '节省费用',
    Wallet,
    '按输入字符数的一半估算输入 Token，按 512 输出 Token 比价，仅比较同币种完整单价。',
  ],
  [
    'private',
    '仅限本机',
    ShieldCheck,
    '严格限制为 127.0.0.1 或 ::1，无匹配时不会转发云端。请确认本机服务自身的数据策略。',
  ],
] as const;

export default function SmartRoute({
  text,
  providers,
  send,
  busy,
}: {
  text: string;
  providers: Provider[];
  busy: boolean;
  send: (text: string, model: ModelOption) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, show] = useState(false);
  const [policy, select] = useState('quality');
  const [currency, setCurrency] = useState('CNY');
  const [scope, restrict] = useState('');
  const [data, set] = useState<{ category: string; choices: Option[] }>();
  const [error, fail] = useState('');
  const [selection, choose] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true;
    set(undefined);
    fail('');
    choose('');
    apiPost<{ category: string; choices: Option[] }>(studio + '/route', {
      prompt: text,
      policy,
      currency,
      providers: scope ? [scope] : [],
    })
      .then((r) => {
        if (live) set(r);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [policy, currency, scope, open, text]);
  const picked = data?.choices.find((m) => keyOf(m) === selection) ?? data?.choices[0];
  return (
    <>
      <button
        type="button"
        className="route-open"
        title={text.trim() ? '智能路由 · 本地分析并选择模型' : '先输入要发送的问题'}
        aria-label="智能路由"
        disabled={!text.trim() || text.trim().length > 32000 || busy}
        onClick={() => {
          show(true);
          ref.current?.showModal();
        }}
      >
        <Route size={15} />
        <span>智能路由</span>
      </button>
      <dialog
        className="st-dialog st"
        ref={ref}
        onClose={() => {
          show(false);
          set(undefined);
        }}
        onClick={(e) => {
          if (e.target === ref.current) ref.current.close();
        }}
      >
        <section>
          <header>
            <h2>
              <Route />
              智能模型路由
            </h2>
            <button
              type="button"
              aria-label="关闭路由"
              className="icon-btn"
              onClick={() => ref.current?.close()}
            >
              <X size={17} />
            </button>
          </header>
          <p className="st-note">仅在本机分析本次问题，确认后发送给一个模型。对话过程中保持选择。</p>
          <div className="st-row st-policy">
            {policies.map(([id, name, Icon]) => (
              <button key={id} type="button" aria-pressed={id === policy} onClick={() => select(id)}>
                <Icon size={15} />
                {name}
              </button>
            ))}
          </div>
          <p className="st-note">{policies.find((p) => p[0] === policy)?.[3]}</p>
          <div className="st-row">
            <select
              className="field"
              aria-label="允许的供应商"
              value={scope}
              onChange={(e) => restrict(e.target.value)}
            >
              <option value="">全部已启用服务</option>
              {providers
                .filter((p) => p.enabled)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            {policy === 'cost' && (
              <select
                className="field"
                value={currency}
                aria-label="比价币种"
                onChange={(e) => setCurrency(e.target.value)}
              >
                <option>CNY</option>
                <option>USD</option>
              </select>
            )}
            {data && (
              <span className="st-tag">
                {data.category} · {data.choices.length} 个候选
              </span>
            )}
          </div>
          <div className="st-scroll">
            {error ||
              (!data
                ? '正在检查配置与预算…'
                : !picked
                  ? '没有可用候选。请检查地址、模型单价、预算与启用状态。'
                  : null)}
            {data?.choices.map((m, i) => (
              <button
                type="button"
                key={keyOf(m)}
                aria-pressed={picked === m}
                className="st-candidate"
                onClick={() => choose(keyOf(m))}
              >
                <ProviderMark vendor={providers.find((p) => p.id === m.provider)?.vendor || ''} />
                <span>
                  <b>
                    {m.model} {i === 0 && <em>推荐</em>}
                  </b>
                  <small>
                    {m.name} · {m.host}
                  </small>
                  <small>{m.reasons?.join(' · ')}</small>
                </span>
                {picked === m && <Check size={18} />}
              </button>
            ))}
          </div>
          <footer>
            <span className="st-note">{picked ? '发送至 ' + picked.host : '未选择模型'}</span>
            <button
              className="primary-btn"
              disabled={!picked || busy}
              type="button"
              onClick={() => {
                if (!picked) return;
                ref.current?.close();
                send(text, {
                  providerId: picked.provider,
                  providerName: picked.name,
                  model: picked.model,
                  isDefaultProvider: false,
                  enabled: true,
                  routeLock: picked.endpoint,
                });
              }}
            >
              确认并发送
              <ArrowRight size={15} />
            </button>
          </footer>
        </section>
      </dialog>
    </>
  );
}

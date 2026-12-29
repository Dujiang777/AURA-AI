import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  ClipboardList,
  FilePenLine,
  Globe2,
  Monitor,
  ScanSearch,
  Send,
  X,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { studio, keyOf, type Dashboard, type Visit, type Source } from '../lib/studio';
import '../studio.css';

const presets = [
  [
    '拆解行动项',
    '将参考资料整理为按优先级排序的行动清单。每项写明交付物、依赖和验收条件，缺失的信息标为待确认。',
    ClipboardList,
  ],
  [
    '独立复核',
    '独立复核资料中的关键判断，按影响列出证据不足、矛盾和遗漏，给出验证方法及建议修正。',
    ScanSearch,
  ],
  [
    '整理成稿',
    '面向首次阅读的人写一份可直接交付的文稿。先给结论，再说明依据，保留约束与未解决的分歧。',
    FilePenLine,
  ],
] as const;
export function sourceName(source: Pick<Source, 'kind' | 'seat'>) {
  return source.kind === 'debate'
    ? '讨论室结论'
    : source.kind === 'arena'
      ? '竞技场回答 ' + 'ABCD'[source.seat]
      : '员工交付稿';
}
type Props = { source: Source; visit: Visit };
export default function RelayButton({ source, visit }: Props) {
  const [open, set] = useState(false);
  return (
    <>
      <button className="ghost-btn st-relay-trigger" onClick={() => set(true)}>
        <BriefcaseBusiness size={14} />
        {source.kind === 'employee' ? '继续转交' : '交给数字员工'}
      </button>
      {open &&
        createPortal(<RelayDialog source={source} visit={visit} close={() => set(false)} />, document.body)}
    </>
  );
}

function RelayDialog({ source, visit, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, load] = useState<Dashboard>();
  const [id, select] = useState('');
  const [prompt, write] = useState<string>(presets[0][1]);
  const [excerpt, edit] = useState(source.excerpt);
  const [error, fail] = useState('');
  const [busy, lock] = useState(false);
  const [receipt] = useState(() => crypto.randomUUID().replaceAll('-', ''));
  const mounted = useRef(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    mounted.current = true;
    let live = true;
    apiGet<Dashboard>(studio)
      .then((r) => {
        if (live) load(r);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
      mounted.current = false;
      el.close();
    };
  }, []);
  const roster =
    data?.employees.map((s) => {
      const target = data.models.find((m) => keyOf(m) === keyOf(s.profile.target));
      const reason = !s.profile.enabled
        ? '已停用'
        : s.used >= s.profile.daily
          ? '今日已满'
          : !target
            ? '模型不可用'
            : s.profile.skills.some((name) => !data.skills.some((k) => k.name === name))
              ? '请检查技能'
              : '';
      return { ...s, target, reason };
    }) ?? [];
  const available = roster.filter((s) => !s.reason);
  const chosen =
    available.find((s) => s.id === id) ?? available.find((s) => s.id !== source.staff) ?? available[0];
  const profile = chosen?.profile;
  const total = prompt.trim().length + excerpt.trim().length;
  const over = excerpt.trim().length > 10000 || total > 12000;
  async function submit() {
    if (!chosen || !data || busy || over || !prompt.trim() || !excerpt.trim()) return;
    fail('');
    lock(true);
    try {
      const result = await apiPost<{ id: string }>(studio + '/jobs', {
        staff: chosen.id,
        updated: chosen.updated,
        scope: data.scope,
        prompt,
        relay: { kind: source.kind, id: source.id, seat: source.seat, excerpt, receipt },
      });
      if (mounted.current) {
        close();
        visit({ kind: 'employee', id: result.id, staff: chosen.id });
      }
    } catch (e) {
      if (mounted.current) {
        fail(e instanceof Error ? e.message : '派单失败');
        lock(false);
      }
    }
  }
  return (
    <dialog
      className="st st-dialog st-relay"
      aria-label="交给数字员工"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <section>
        <header>
          <div>
            <div className="st-path">
              {sourceName(source)}
              <ArrowRight size={13} /> 数字员工
            </div>
            <h2>交给谁继续处理？</h2>
          </div>
          <button aria-label="关闭派单窗口" className="icon-btn" disabled={busy} onClick={close}>
            <X size={17} />
          </button>
        </header>
        {!data && !error && <p role="status">正在读取员工与模型…</p>}
        {data && !chosen && (
          <div className="st-unavailable">
            <strong>{roster.length ? '暂无可接单的员工' : '先创建一位数字员工'}</strong>
            <p>
              {roster.map((s) => s.profile.name + ' · ' + s.reason).join('，') ||
                '选择岗位和模型后，回到这份结果即可继续派单。'}
            </p>
            <button
              className="primary-btn"
              onClick={() => {
                close();
                visit({ id: '', kind: 'employee' });
              }}
            >
              前往员工名册
              <ArrowUpRight size={15} />
            </button>
          </div>
        )}
        {chosen && profile && chosen.target && (
          <fieldset disabled={busy}>
            <div className="st-recipient">
              <div className="st-avatar" data-tone="1">
                {Array.from(profile.name)[0]}
              </div>
              <div>
                <select aria-label="接单员工" value={chosen.id} onChange={(e) => select(e.target.value)}>
                  {roster.map((s) => (
                    <option key={s.id} value={s.id} disabled={!!s.reason}>
                      {s.profile.name} · {s.profile.role}
                      {s.reason ? ' · ' + s.reason : ''}
                    </option>
                  ))}
                </select>
                <div>
                  {chosen.target.local ? <Monitor size={14} /> : <Globe2 size={14} />}
                  {profile.target.model} · {chosen.target.host}
                </div>
              </div>
              <div>
                今日可接<b>{profile.daily - chosen.used} 单</b>
              </div>
            </div>
            <div className="st-row">
              {presets.map(([label, text, Icon]) => (
                <button key={label} aria-pressed={prompt === text} onClick={() => write(text)}>
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </div>
            <label>
              工作要求
              <textarea
                className="field"
                rows={2}
                value={prompt}
                onChange={(e) => write(e.target.value)}
                maxLength={12000}
              />
            </label>
            <label>
              <span>
                随单资料 · 可编辑 <small>{excerpt.trim().length.toLocaleString()} / 10,000</small>
              </span>
              <textarea className="field" rows={4} value={excerpt} onChange={(e) => edit(e.target.value)} />
            </label>
            {over && <p role="alert">请精简资料至 10,000 字以内，工作要求与资料合计最多 12,000 字。</p>}
            <details>
              <summary>
                发送范围 · {chosen.target.local ? '本机模型' : '外部模型'} · 岗位要求
                {profile.memory ? '与备忘' : ''} · {profile.skills.length} 项技能
              </summary>
              <p>{profile.instructions}</p>
              {profile.memory && <p>备忘 · {profile.memory}</p>}
              {!!profile.skills.length && <p>技能 · {profile.skills.join('、')}</p>}
            </details>
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
        {chosen && (
          <footer>
            <span className="st-note">
              {data?.scope === 'shared' ? '本机共享区' : '个人空间'}保存副本，确认后调用模型
            </span>
            <button
              className="primary-btn"
              disabled={busy || over || !prompt.trim() || !excerpt.trim()}
              onClick={() => void submit()}
            >
              <Send size={15} />
              {busy ? '派单中…' : '确认派单'}
            </button>
          </footer>
        )}
      </section>
    </dialog>
  );
}

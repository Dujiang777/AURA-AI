import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BriefcaseBusiness,
  Check,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  History,
  Medal,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Trophy,
  UserRoundPlus,
} from 'lucide-react';
import ModuleHeader from '../components/ModuleHeader';
import { ProviderMark } from '../components/ModuleArt';
import { apiGet, apiPost, apiDelete, ApiError } from '../lib/api';
import { useDraft } from '../lib/useDraft';
import type { Provider } from '../lib/types';
import {
  pending,
  studio,
  target,
  keyOf,
  time,
  statusText,
  type Dashboard,
  type Entry,
  type Profile,
  type Job,
  type Visit,
} from '../lib/studio';
import EmployeeEditor from './EmployeeEditor';
import StudioResult from './StudioResult';
import '../studio.css';

const samples = [
  [
    '逻辑推理',
    '甲乙丙各选一种不同的饮料，分别是水、茶、咖啡。甲不喝水，乙喝茶。请判断每个人的选择，并说明信息是否充分。',
  ],
  ['代码能力', '写一个 Python 函数，合并多个已排序的时间区间，说明时间复杂度并给出 3 个边界测试。'],
  ['内容创作', '为一款本地优先的桌面 AI 助手写一段 80 字以内的产品介绍，面向第一次接触 AI 的人。'],
  ['事实核对', '评估「用户留存率提升了 20%，说明新设计有效」这句话。列出至少三个还需核对的数据及理由。'],
];
type Props = {
  employee: boolean;
  providers: Provider[];
  manage: () => void;
  handoff: (s: string) => void;
  visit: Visit;
};
type HistoryPage = { items: Entry[]; more: boolean };

export default function StudioView({ employee, providers, manage, handoff, visit }: Props) {
  const kind = employee ? 'employee' : 'arena';
  const [data, setData] = useState<Dashboard>();
  const [members, choose] = useState<string[]>([]);
  const [blind, hide] = useState(true);
  const [suite, batch] = useState(false);
  const [staffId, select] = useDraft('studio-staff');
  const [editing, edit] = useState<'new' | 'edit'>();
  const [draft, setDraft] = useDraft('studio-' + kind + '-draft');
  const [selected, open] = useDraft('studio-' + kind + '-job');
  const [result, show] = useState<Job>();
  const [error, fail] = useState('');
  const [history, list] = useState<HistoryPage>();
  const [page, turn] = useState(0);
  const [revision, bump] = useState(0);
  const [busy, lock] = useState(false);
  const [filter, search] = useState('');
  const [keyword, find] = useState('');
  const [state, filterBy] = useState('');
  const [category, rankBy] = useState('');
  const ranking = data?.categories[category] ?? data?.ranking ?? [];
  const top = useRef<HTMLDivElement>(null);
  const staff = data?.employees.find((s) => s.id === staffId) ?? data?.employees[0];
  const profile = staff?.profile;
  const models = data?.models ?? [];
  const active = models.filter((m) => members.includes(keyOf(m)));
  const questions = suite
    ? draft
        .split(/\n\s*---\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [draft.trim()];
  const invalid = suite && (questions.length < 2 || questions.length > 5);
  const current = profile && models.find((m) => keyOf(m) === keyOf(profile.target));
  const job = result?.id === selected ? result : undefined;
  const focus = () => top.current?.scrollIntoView({ block: 'start' });
  const refresh = () => {
    fail('');
    bump((r) => r + 1);
  };
  const reset = () => {
    open('');
    edit(undefined);
    show(undefined);
    fail('');
    focus();
  };
  const follow: Visit = (to) => {
    if (to.kind !== kind) {
      visit(to);
      return;
    }
    if (to.staff) select(to.staff);
    edit(undefined);
    show(undefined);
    open(to.id);
    turn(0);
    find('');
    filterBy('');
    refresh();
    focus();
  };
  const vendor = (id: string) => {
    const p = providers.find((p) => p.id === id);
    return p?.vendor || p?.kind || '';
  };
  useEffect(() => {
    let alive = true;
    apiGet<Dashboard>(studio)
      .then((r) => {
        if (alive) setData(r);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [revision]);
  useEffect(() => {
    if (employee && !staff) {
      list(undefined);
      return;
    }
    let live = true,
      timer = 0;
    const fetchPage = async () => {
      try {
        const r = await apiGet<HistoryPage>(
          studio +
            '/jobs?' +
            new URLSearchParams({
              kind,
              page: String(page),
              staff: employee ? (staff?.id ?? '') : '',
              q: keyword.trim(),
              state,
            }),
        );
        if (!live) return;
        list(r);
        if (!r.items.length && page > 0) turn(page - 1);
        if (r.items.some((i) => pending(i.status)) || pending(result?.status))
          timer = window.setTimeout(fetchPage, 1800);
      } catch (e) {
        if (live && e instanceof Error) fail(e.message);
      }
    };
    timer = window.setTimeout(fetchPage, keyword ? 220 : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [revision, page, kind, staff?.id, employee, keyword, state, result?.status]);
  useEffect(() => {
    if (!selected) return;
    let live = true,
      timer = 0;
    const load = async () => {
      try {
        const r = await apiGet<Job>(studio + '/jobs/' + selected);
        if (!live) return;
        show(r);
        if (pending(r.status) || r.children.some((c) => pending(c.status)))
          timer = window.setTimeout(load, pending(r.status) ? 600 : 1800);
      } catch (e) {
        if (live && e instanceof Error) {
          fail(e.message);
          if (e instanceof ApiError && e.status === 404) open('');
        }
      }
    };
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [selected, revision, open]);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    lock(true);
    fail('');
    try {
      await action();
      refresh();
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作失败');
      focus();
    } finally {
      lock(false);
    }
  };
  const start = () =>
    run(async () => {
      const body = employee
        ? { staff: staff?.id, updated: staff?.updated }
        : { targets: active.map(target), blind };
      const r = await apiPost<{ id: string }>(studio + '/jobs', {
        ...body,
        prompt: questions[0],
        extra: questions.slice(1),
        scope: data?.scope,
      });
      setDraft('');
      find('');
      filterBy('');
      batch(false);
      open(r.id);
      turn(0);
      focus();
    });
  const save = (p: Profile) =>
    run(async () => {
      const r = await apiPost<{ id: string }>(studio + '/staff', {
        id: editing === 'edit' ? staff?.id : '',
        profile: p,
        scope: data?.scope,
      });
      select(r.id);
      turn(0);
      reset();
    });
  const remove = () => {
    if (confirm('确定删除这位员工及其全部派单记录？无法撤销。'))
      void run(async () => {
        await apiDelete(studio + '/staff/' + staff?.id);
        select('');
        turn(0);
        reset();
      });
  };
  const act = (action: 'cancel' | 'score' | 'erase', scores?: number[]) => {
    if (action === 'cancel' && !confirm('确认中断本次运行？已产生的用量仍会计入控制塔。')) return;
    if (action === 'score' && !scores?.length && !confirm('跳过后无法再评分，继续吗？')) return;
    if (action === 'erase' && !confirm('删除这条记录和评分？已产生的用量仍会保留。')) return;
    void run(async () => {
      const path = studio + '/jobs/' + selected;
      if (action === 'erase') {
        await apiDelete(path);
        reset();
      } else await apiPost(path + '/' + action, scores ? { scores } : {});
    });
  };
  const create = () => {
    reset();
    edit('new');
  };
  const again = () => {
    if (!job || (draft && !confirm('使用这次的题目替换草稿？'))) return;
    batch(false);
    setDraft(job.prompt);
    if (!employee && !job.hidden) {
      choose(
        models
          .filter((m) => job.items.some((o) => o.provider === m.provider && o.model === m.model))
          .map(keyOf),
      );
      hide(!!job.blind);
    }
    reset();
  };
  const roleCard = profile && staff && (
    <div className="st-person">
      <div className="st-avatar">{profile.name.slice(0, 1)}</div>
      <div>
        <h2>
          {profile.name}
          <span className="st-tag">{profile.enabled ? '已启用' : '已停用'}</span>
        </h2>
        <p>{profile.role}</p>
      </div>
      <button
        className="ghost-btn"
        onClick={() => {
          reset();
          edit('edit');
        }}
      >
        <Settings2 size={15} />
        员工设置
      </button>
      <div className="st-about">{profile.instructions}</div>
      <div className="st-row">
        <span className="st-tag">{profile.target.model}</span>
        <span className="st-tag">
          今日 {staff.used} / {profile.daily} 单
        </span>
        {profile.skills.map((name) => (
          <span className="st-tag" key={name}>
            {data?.skills.find((s) => s.name === name)?.title || name}
          </span>
        ))}
      </div>
    </div>
  );
  return (
    <div ref={top} className="st st-main mx-auto w-full max-w-[1350px] px-7 pb-16 pt-3" data-kind={kind}>
      <section className="glass rounded-[28px] p-7">
        <ModuleHeader
          title={employee ? 'AI 数字员工' : 'AI 模型竞技场'}
          icon={employee ? BriefcaseBusiness : Trophy}
          description={
            employee
              ? '配置专属岗位、技能与备忘，按顺序交付每一份文字工作。'
              : '同一道题，独立作答。先读答案，再看模型、速度和费用。'
          }
          badge={
            data ? (
              <>{employee ? data.employees.length + ' 位员工' : models.length + ' 个可选模型'}</>
            ) : undefined
          }
        >
          <button className="icon-btn" title="刷新" aria-label="刷新数据" onClick={refresh}>
            <RefreshCw size={16} />
          </button>
          {employee ? (
            <button className="primary-btn" onClick={create}>
              <UserRoundPlus size={15} />
              新建员工
            </button>
          ) : selected ? (
            <button className="primary-btn" onClick={reset}>
              <Plus size={15} />
              新对局
            </button>
          ) : (
            <button className="ghost-btn" onClick={manage}>
              模型中心
              <ArrowRight size={14} />
            </button>
          )}
        </ModuleHeader>
      </section>
      {error && (
        <p className="st-card" role="alert">
          {error}{' '}
          <button className="ghost-btn" onClick={refresh}>
            刷新
          </button>
        </p>
      )}
      {!data && !error && <p className="st-note">读取本地记录…</p>}
      {data && (
        <div
          className={
            'st-layout ' + (employee ? 'st-invert' : '') + (selected && !employee ? ' st-wide' : '')
          }
        >
          <main>
            {editing ? (
              <EmployeeEditor
                key={editing + (staff?.id || '')}
                current={editing === 'edit' ? staff : undefined}
                data={data}
                busy={busy}
                save={save}
                cancel={reset}
                remove={remove}
                manage={manage}
              />
            ) : selected ? (
              <>
                {employee && (
                  <button className="ghost-btn" onClick={reset}>
                    <ChevronLeft size={15} />
                    返回员工 · 继续派单
                  </button>
                )}
                {job ? (
                  <StudioResult
                    key={job.id}
                    job={job}
                    busy={busy}
                    providers={providers}
                    act={act}
                    again={again}
                    handoff={handoff}
                    employees={data.employees}
                    visit={follow}
                  />
                ) : (
                  <div className="st-card">正在读取记录…</div>
                )}
              </>
            ) : employee && !staff ? (
              <div className="st-card st-welcome">
                <div className="st-portraits">
                  {['研', '创', '测'].map((c, i) => (
                    <span className="st-avatar" key={c} data-tone={i}>
                      {c}
                    </span>
                  ))}
                </div>
                <h2>创建第一位数字员工</h2>
                <p className="st-note">
                  从 8 个岗位模板开始。每位员工都有独立模型、工作要求和每日派单上限。
                </p>
                <button className="primary-btn" onClick={create}>
                  <Plus size={15} />
                  选择岗位模板
                </button>
              </div>
            ) : (
              <>
                <div className="st-card st-compose">
                  {employee ? (
                    roleCard
                  ) : (
                    <>
                      <header>
                        <h2>
                          参赛模型 <span className="st-tag">{active.length} / 4</span>
                        </h2>
                        <button className="st-blind" aria-pressed={blind} onClick={() => hide(!blind)}>
                          <EyeOff size={14} />
                          {blind ? '匿名盲评' : '公开对比'}
                          <i />
                        </button>
                      </header>
                      {models.length > 6 && (
                        <input
                          type="search"
                          className="field"
                          placeholder="按服务或模型名搜索"
                          value={filter}
                          onChange={(e) => search(e.target.value)}
                        />
                      )}
                      <div className="st-picks">
                        {models
                          .filter((m) =>
                            (m.name + ' ' + m.model).toLowerCase().includes(filter.trim().toLowerCase()),
                          )
                          .map((m) => {
                            const key = keyOf(m),
                              on = members.includes(key);
                            return (
                              <button
                                className="st-candidate"
                                key={key}
                                aria-pressed={on}
                                disabled={!on && active.length >= 4}
                                onClick={() =>
                                  choose(on ? members.filter((k) => k !== key) : [...members, key])
                                }
                              >
                                <ProviderMark vendor={vendor(m.provider)} />
                                <span>
                                  <b>{m.model}</b>
                                  <small>
                                    {m.name} · {m.host}
                                  </small>
                                </span>
                                {on ? <Check size={16} /> : <Plus size={15} />}
                              </button>
                            );
                          })}
                      </div>
                      {models.length < 2 && (
                        <p className="st-note">
                          至少需要两个可用模型，可在同一服务中添加不同模型。
                          <button className="ghost-btn" onClick={manage}>
                            去配置
                          </button>
                        </p>
                      )}
                      <header>
                        <h2>测试题目</h2>
                        <div className="st-row">
                          <button aria-pressed={!suite} onClick={() => batch(false)}>
                            单题
                          </button>
                          <button aria-pressed={suite} onClick={() => batch(true)}>
                            批量测试
                          </button>
                        </div>
                      </header>
                      {suite && (
                        <p className="st-note">
                          每行单独写 --- 分隔题目，支持 2 至 5 题。依次执行，每题在历史中单独评分和取消。
                        </p>
                      )}
                      <div className="st-row">
                        {samples.map(([name, s]) => (
                          <button
                            key={name}
                            onClick={() =>
                              setDraft(suite && draft.trim() ? draft.trim() + '\n---\n' + s : s)
                            }
                          >
                            {name}
                          </button>
                        ))}
                        {suite && (
                          <button onClick={() => setDraft(samples.map(([, s]) => s).join('\n---\n'))}>
                            填入全部示例
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  <textarea
                    className="field"
                    aria-label={employee ? '工作要求' : '测试题目'}
                    placeholder={
                      employee
                        ? '写下目标、输入资料与交付要求…'
                        : '写一个真实问题，让不同模型在相同条件下独立作答…'
                    }
                    maxLength={12000}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={6}
                  />
                  <p className="st-note">
                    {employee
                      ? current
                        ? '发送至 ' +
                          current.name +
                          ' · ' +
                          current.host +
                          '，包含职责、岗位备忘及技能指导。'
                        : '绑定模型暂不可用，请检查地址、预算与配置。'
                      : invalid
                        ? '请填写 2 至 5 道有效题目。'
                        : active.length
                          ? questions.length +
                            ' 题 × ' +
                            active.length +
                            ' 个模型，共 ' +
                            questions.length * active.length +
                            ' 次请求，每次最多输出 2,048 Token。可能产生费用。'
                          : '请选择 2 至 4 个模型。每个服务只收到本次题目和统一作答要求。'}
                  </p>
                  <footer>
                    <span className="st-note">{draft.length.toLocaleString()} / 12,000</span>
                    <button
                      className="primary-btn"
                      disabled={
                        !draft.trim() ||
                        busy ||
                        invalid ||
                        draft.length > 12000 ||
                        (employee
                          ? !profile?.enabled || !current || !staff || staff.used >= profile.daily
                          : active.length < 2)
                      }
                      onClick={start}
                    >
                      {employee ? <Send size={15} /> : <Trophy size={15} />}
                      {employee ? '派发任务' : '开始对比'}
                    </button>
                  </footer>
                </div>
                <p className="st-note st-privacy">
                  <ShieldCheck size={15} />
                  {data.scope === 'shared'
                    ? '未登录，记录保存在本机共享区。'
                    : '记录保存在当前账户的本机空间。'}
                  {employee ? '仅生成文本，执行操作需转交任务审批。' : '用量与预算由控制塔记录。'}
                </p>
              </>
            )}
          </main>
          <aside>
            {employee ? (
              <section className="st-card">
                <header>
                  <h2>
                    <BriefcaseBusiness />
                    员工名册
                  </h2>
                </header>
                {data.employees.map((s, i) => (
                  <button
                    key={s.id}
                    className="st-line"
                    aria-pressed={s === staff}
                    onClick={() => {
                      select(s.id);
                      turn(0);
                      reset();
                    }}
                  >
                    <span className="st-avatar" data-tone={i % 3}>
                      {s.profile.name[0]}
                    </span>
                    <span>
                      <b>{s.profile.name}</b>
                      <small>
                        {s.profile.role} · {s.profile.enabled ? s.used + ' 单' : '停用'}
                      </small>
                    </span>
                    <ChevronRight size={14} />
                  </button>
                ))}
                {!staff && <p className="st-note">还没有员工。</p>}
              </section>
            ) : (
              <section className="st-card">
                <header>
                  <h2>
                    <Medal />
                    个人排行榜
                  </h2>
                  {!!data.ranking.length && (
                    <select
                      className="st-choice"
                      value={data.categories[category] ? category : ''}
                      aria-label="排行分类"
                      onChange={(e) => rankBy(e.target.value)}
                    >
                      <option value="">综合</option>
                      {Object.keys(data.categories).map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  )}
                </header>
                {!data.ranking.length && (
                  <p className="st-note">完成评分后可查看分类排名，智能路由只参考同类任务评分。</p>
                )}
                {ranking.map((r, i) => (
                  <div className="st-line" key={r.provider + r.model}>
                    <em>{(i + 1).toString().padStart(2, '0')}</em>
                    <span>
                      <b>{r.model}</b>
                      <small>
                        {providers.find((p) => p.id === r.provider)?.name || '已移除'} · {r.votes} 次
                      </small>
                    </span>
                    <strong>{r.score.toFixed(1)} ★</strong>
                  </div>
                ))}
              </section>
            )}
            <section className="st-card st-log">
              <header>
                <h2>
                  <History />
                  {employee ? '工作队列' : '历史对局'}
                </h2>
              </header>
              <div className="st-query">
                <input
                  type="search"
                  aria-label="搜索题目或回答"
                  maxLength={120}
                  value={keyword}
                  placeholder="搜索题目或回答"
                  onChange={(e) => {
                    find(e.target.value);
                    turn(0);
                  }}
                />
                <select
                  className="st-choice"
                  aria-label="按状态筛选"
                  value={state}
                  onChange={(e) => {
                    filterBy(e.target.value);
                    turn(0);
                  }}
                >
                  <option value="">全部</option>
                  <option value="active">进行中</option>
                  {(employee
                    ? ['completed', 'failed', 'cancelled']
                    : ['completed', 'partial', 'failed', 'cancelled']
                  ).map((k) => (
                    <option key={k} value={k}>
                      {statusText[k]}
                    </option>
                  ))}
                </select>
              </div>
              {!history?.items.length && (
                <p className="st-note">{keyword || state ? '没有匹配的记录' : '暂无记录'}</p>
              )}
              {history?.items.map((r) => (
                <button
                  key={r.id}
                  className="st-line"
                  aria-pressed={r.id === selected}
                  onClick={() => {
                    edit(undefined);
                    open(r.id);
                    fail('');
                    focus();
                  }}
                >
                  <span>
                    <b>{r.title}</b>
                    <small>
                      {time(r.created)} · {statusText[r.status]}
                      {!employee && !r.rated && ['completed', 'partial'].includes(r.status)
                        ? ' · 待评分'
                        : ''}
                    </small>
                  </span>
                  <ChevronRight size={14} />
                </button>
              ))}
              {(page > 0 || history?.more) && (
                <footer>
                  <button className="ghost-btn" disabled={!page} onClick={() => turn(page - 1)}>
                    上一页
                  </button>
                  <button className="ghost-btn" disabled={!history?.more} onClick={() => turn(page + 1)}>
                    下一页
                  </button>
                </footer>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}

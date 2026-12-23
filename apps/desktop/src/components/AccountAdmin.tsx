import { useState } from 'react';
import {
  ArrowRight, Check, ChevronDown, Clock3, History, LogOut, Mail, Monitor, RefreshCw,
  Search, Settings2, ShieldCheck, UserCheck, UserRound, UserX, UsersRound,
} from 'lucide-react';
import { Password } from './AuthDialog';
import { fields } from './AccountSettings';
import type { AccountState, Administration, ManagedUser, RegistrationMode, Run } from '../lib/accounts';

type Props = { admin: Administration; registration: RegistrationMode; self: string; run: Run };
type Action = 'active' | 'disabled' | 'suspended' | 'signOut';
const labels = { active: '正常', disabled: '已停用', suspended: '限时停用', pending: '待审核' };
const actions = { active: '恢复使用', disabled: '停用账户', suspended: '限时停用', signOut: '强制下线' };
const modes = { open: '开放注册', review: '审核后登录', closed: '关闭自主注册' };
const filters = ['all', 'pending', 'active', 'suspended', 'disabled'] as const;
const tabs = [
  ['people', '用户状态', UsersRound], ['policy', '注册与邮件', Settings2], ['log', '操作记录', History],
] as const;
const stamp = (value: number) => value ? new Date(value * 1000).toLocaleString('zh-CN',
  { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', year: 'numeric', hour12: false }) : '暂无';

function Registration({ admin, registration, run }: Props) {
  const [choice, setChoice] = useState<RegistrationMode>(registration);
  const [editing, setEditing] = useState<'edit' | 'remove' | null>(null);
  const current = admin.mail;
  return (
    <>
      <section className="id-policy">
        <h3><UserCheck size={17}/>注册方式</h3>
        <div className="id-choices">
          {(Object.keys(modes) as RegistrationMode[]).map(k => <button type="button" key={k}
            aria-pressed={k === choice} onClick={() => setChoice(k)}>{modes[k]}</button>)}
        </div>
        <p>{choice === 'open' ? '新用户在本机注册后即可登录，默认角色为 Member。' :
          choice === 'review' ? '新申请将出现在「待审核」，需要超级管理员批准后才能登录。' :
          '仅允许管理员创建新用户，现有账户仍可登录。'}</p>
        {choice !== registration && <form onSubmit={async e => {
          const input = fields(e);
          await run('registrationPolicy', { ...input, mode: choice });
        }}>
          <small>更改只影响今后的注册。已有待审核申请仍需单独处理。</small>
          <Password name="current" label="当前管理员密码" />
          <button className="primary-btn">保存注册方式</button>
        </form>}
      </section>
      <section className="id-policy">
        <h3><Mail size={17}/>发件邮箱<span className="id-tag" data-state={current.address ? 'active' : 'none'}>
          {current.external ? '环境配置' : current.address ? '已配置' : '未配置'}</span></h3>
        <p>用于验证邮箱、找回密码和接收已开启的安全通知。未配置时可继续使用本地恢复码。</p>
        {current.address && <strong>{current.provider} {current.address}</strong>}
        {current.external ? <small>当前由本机环境变量管理，如需变更请联系部署人员。</small> :
          !editing ? <div className="id-actions">
            <button className="ghost-btn" onClick={() => setEditing('edit')}>{current.address ? '更换发件邮箱' : '配置发件邮箱'}</button>
            {current.address && <button className="ghost-btn" onClick={() => setEditing('remove')}>移除配置</button>}
          </div> :
          <form onSubmit={async e => {
            const result = await run(editing === 'edit' ? 'mailConfigure' : 'mailRemove', fields(e));
            if (!result.error) setEditing(null);
          }}>
            {editing === 'edit' ? <>
              <div className="acct-columns">
                <label>邮件服务
                  <select className="field" name="provider" defaultValue={current.provider || admin.providers[0]}>
                    {admin.providers.map(p => <option key={p}>{p}</option>)}
                  </select>
                </label>
                <label>发件邮箱
                  <input required className="field" type="email" name="email" autoComplete="off" defaultValue={current.address || ''} placeholder="name@example.com"/>
                </label>
              </div>
              <label>SMTP 授权码
                <input required type="password" name="authorization" autoComplete="off" className="field"
                  placeholder="请填写新生成的专用授权码" maxLength={256} />
              </label>
              <small>通过 SSL 465 验证邮箱连接。授权码仅保存到本机系统凭据库，验证时不会发送邮件。</small>
            </> : <small>移除后将停止发信，并从本机凭据库删除该授权码。</small>}
            <Password name="current" label="当前管理员密码" />
            <div className="id-actions" ref={node => { if (node && !node.dataset.revealed) {
              node.dataset.revealed = '1';
              node.scrollIntoView({block: 'nearest'});
            } }}>
              <button className="primary-btn">{editing === 'edit' ? '验证连接并保存' : '确认移除'}</button>
              <button type="button" className="ghost-btn" onClick={() => setEditing(null)}>取消</button>
            </div>
          </form>}
      </section>
    </>
  );
}

function PersonDetail({ person: p, run }: { person: ManagedUser; run: Run }) {
  const [intent, setIntent] = useState<Action>();
  const waiting = p.state === 'pending';
  const title = (action: Action) => waiting && action === 'active' ? '批准注册' :
    waiting && action === 'disabled' ? '拒绝注册' : actions[action];
  const choices: Action[] = waiting ? ['active', 'disabled'] :
    p.state === 'active' ? (p.sessions ? ['signOut', 'suspended', 'disabled'] : ['suspended', 'disabled']) :
    p.state === 'disabled' ? ['active'] : ['active', 'disabled'];
  return (
    <div className="id-detail">
      <div className="id-facts">
        <div><small>注册时间</small>{stamp(p.created)}</div>
        <div><small>上次登录</small>{stamp(p.last_login)}</div>
        <div><small>最近会话活动</small>{stamp(p.last_active)}</div>
      </div>
      <p><ShieldCheck size={14}/>邮箱{p.verified ? '已验证' : '未验证'} · MFA {p.mfa ? '已开启' : '未开启'}
        {!!p.until_at && ' · 恢复时间 ' + stamp(p.until_at)}</p>
      {intent ? (
        <form className="id-confirm" onSubmit={async e => {
          const body = fields(e);
          const result = await run(intent === 'signOut' ? 'userSignOut' : 'userStatus', {
            ...body, id: p.id, state: intent, hours: Number(body.hours || 0), version: p.version,
          });
          if (!result.error) setIntent(undefined);
        }}>
          <strong>{title(intent)} · @{p.username}</strong>
          <p>{intent === 'signOut' ? '所有登录会话将立即失效。用户可以重新登录。' :
            intent === 'active' ? '此用户将可以使用原有凭据重新登录。' :
            '此用户将无法登录，现有会话与待验证请求会失效。保留账户和工作区数据。'}</p>
          {intent === 'suspended' && <label>停用时长<select className="field" name="hours" defaultValue="24">
            <option value="1">1 小时</option><option value="24">24 小时</option><option value="168">7 天</option>
          </select></label>}
          <Password name="current" label="当前管理员密码" />
          <div className="id-actions">
            <button className="primary-btn" data-danger={intent !== 'active'}>确认{title(intent)}</button>
            <button className="ghost-btn" type="button" onClick={() => setIntent(undefined)}>取消</button>
          </div>
        </form>
      ) : <div className="id-actions">
        {choices.map(a => {
          const Icon = { active: Check, disabled: UserX, signOut: LogOut, suspended: Clock3 }[a];
          return <button type="button" key={a} className="ghost-btn" data-danger={a === 'disabled'}
            onClick={() => setIntent(a)}><Icon size={13}/>{title(a)}</button>;
        })}
      </div>}
    </div>
  );
}

export default function AccountAdmin(props: Props) {
  const { admin, registration, self, run } = props;
  const [section, setSection] = useState<typeof tabs[number][0]>('people');
  const [query, search] = useState('');
  const [filter, setFilter] = useState<'all' | AccountState>('all');
  const [selected, pick] = useState('');
  const [page, setPage] = useState(0);
  const list = admin.people.filter(p => (filter === 'all' || p.state === filter) &&
    (p.username + ' ' + p.nickname + ' ' + p.role).toLowerCase().includes(query.trim().toLowerCase()));
  const pending = admin.people.filter(p => p.state === 'pending').length;
  const sessions = admin.people.reduce((n, p) => n + p.sessions, 0);
  const current = Math.min(page, Math.max(0, Math.ceil(list.length / 10) - 1));
  const change = (next: typeof filter) => { setFilter(next); setPage(0); pick(''); };
  return (
    <div className="id-admin">
      <div className="id-tabs">
        {tabs.map(([key, text, Icon]) => <button key={key} aria-pressed={section === key}
          onClick={() => { setSection(key); pick(''); }}>
          <Icon size={15}/>{text}
        </button>)}
        <button className="icon-btn" title="刷新账户状态" aria-label="刷新账户状态" onClick={() => void run('refreshAccount')}><RefreshCw size={14}/></button>
      </div>
      {section === 'people' ? <>
        <div className="id-totals">
          <button onClick={() => { search(''); change('all'); }}><UserRound size={16}/>本机账户<b>{admin.people.length}</b></button>
          <button onClick={() => { search(''); change('pending'); }}><Clock3 size={16}/>待审核<b>{pending}</b></button>
          <div title="有效会话数量，同一用户可有多个会话"><Monitor size={16}/>有效会话<b>{sessions}</b></div>
        </div>
        <div className="id-tools">
          <label><Search size={15}/><input type="search" aria-label="搜索用户" placeholder="搜索用户名、昵称或角色" value={query}
            onChange={e => { search(e.target.value); setPage(0); pick(''); }} /></label>
          <select className="field" aria-label="按账户状态筛选" value={filter} onChange={e => change(e.target.value as typeof filter)}>
            {filters.map(key => <option key={key} value={key}>{key === 'all' ? '全部状态' : labels[key]}</option>)}
          </select>
        </div>
        <div className="id-list">
          {list.slice(current * 10, current * 10 + 10).map(p => (
            <div key={p.id} className="id-person">
              <button type="button" className="id-row" disabled={p.id === self} aria-expanded={selected === p.id}
                onClick={() => pick(selected === p.id ? '' : p.id)}>
                <span className="id-initial">{Array.from(p.nickname)[0]?.toUpperCase()}</span>
                <span className="id-name"><strong>{p.nickname}{p.id === self && '（我）'}</strong><small>@{p.username} · {p.role}</small></span>
                <small className="id-session">{p.sessions} 个会话</small>
                <span className="id-tag" data-state={p.state}>{labels[p.state]}</span>
                {p.id === self ? <ShieldCheck size={14}/> : <ChevronDown size={15}/>}
              </button>
              {selected === p.id && p.id !== self && <PersonDetail key={p.version} person={p} run={run}/>}
            </div>
          ))}
          {!list.length && <p className="id-empty">{filter === 'pending' && !query ? '暂无待审核的注册申请' : '没有符合条件的账户'}</p>}
        </div>
        {list.length > 10 && <div className="id-actions">
          <button className="ghost-btn" disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
          <small>{current + 1} / {Math.ceil(list.length / 10)}</small>
          <button className="ghost-btn" disabled={(current + 1) * 10 >= list.length} onClick={() => setPage(current + 1)}>下一页</button>
        </div>}
        <button className="id-policy-link" onClick={() => setSection('policy')}>
          注册方式 · {modes[registration]}<ArrowRight size={13}/>
        </button>
      </> : section === 'policy' ? <Registration key={registration} {...props}/> :
        <div className="id-events">
          <small>最近 50 条本机管理记录</small>
          {admin.events.map(e => <div key={e.id}>
            <i/><span><strong>{e.event}</strong><small>{e.actor} → {e.subject}</small></span><time>{stamp(e.at)}</time>
          </div>)}
          {!admin.events.length && <p className="id-empty">暂无管理记录</p>}
        </div>}
    </div>
  );
}

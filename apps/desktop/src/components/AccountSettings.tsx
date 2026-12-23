import { useState, useSyncExternalStore, type ReactNode, type FormEvent } from 'react';
import {
  UserRound,
  ShieldCheck,
  ShieldEllipsis,
  Users,
  KeyRound,
  Network,
  MonitorSmartphone,
  Bell,
  Palette,
  Info,
  IdCard,
  Monitor,
  Sun,
  Moon,
  ChevronRight,
  Check,
  Camera,
  LoaderCircle,
} from 'lucide-react';
import { MIN_PASSWORD_LENGTH, type Account, type Run, type Profile, type Result } from '../lib/accounts';
import { label as tr } from '../lib/accountLocale';
import { exportData } from '../lib/api';
import { Avatar, type AppearanceProps } from './AccountEntry';
import { Password, terms } from './AuthDialog';
import { LogoMark } from './Logo';
import AccountAdmin from './AccountAdmin';
import Management from './AccountManagement';

const sections = {
  个人资料: UserRound,
  账户设置: IdCard,
  安全与隐私: ShieldCheck,
  用户状态管理: ShieldEllipsis,
  用户与角色管理: Users,
  角色与权限: KeyRound,
  组织与团队: Network,
  设备与会话: MonitorSmartphone,
  通知设置: Bell,
  外观与偏好: Palette,
  关于: Info,
};
export type Tab = keyof typeof sections;
interface Props extends AppearanceProps {
  data?: Account;
  tab: Tab;
  select: (tab: Tab) => void;
  run: Run;
  login: () => void;
  version?: string;
}
const time = (n: number) =>
  new Date(n * 1000).toLocaleString(localStorage.getItem('aura.locale') || 'zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
function device(s: string) {
  return /Android|iPhone|iPad/.test(s)
    ? '移动设备'
    : /Windows/.test(s)
      ? 'Windows 桌面'
      : /Mac/.test(s)
        ? 'macOS 桌面'
        : '桌面设备';
}
export function fields(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
}
export function Text({
  name,
  label,
  type = 'text',
  value = '',
  required = true,
  max = 120,
}: {
  name: string;
  label: string;
  type?: string;
  value?: string;
  required?: boolean;
  max?: number;
}) {
  return (
    <label>
      {tr(label)}
      <input
        className="field"
        name={name}
        defaultValue={value}
        required={required}
        type={type}
        maxLength={max}
      />
    </label>
  );
}
export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="acct-card">
      <h3>{tr(title)}</h3>
      {children}
    </section>
  );
}
const accents = { iris: '鸢尾紫', ocean: '海洋蓝', jade: '松石绿', graphite: '石墨灰' };
const densities = { normal: '舒适', compact: '紧凑' };

function subscribeDisplay(update: () => void) {
  window.addEventListener('aura-display', update);
  return () => window.removeEventListener('aura-display', update);
}

function DisplayChoice({ setting, label, options }: {
  setting: 'accent' | 'density';
  label: string;
  options: Record<string, string>;
}) {
  const value = useSyncExternalStore(subscribeDisplay, () => document.documentElement.dataset[setting]);
  return (
    <div className="display-choice" data-setting={setting} role="group" aria-label={tr(label)}>
      <span>{tr(label)}</span>
      {Object.entries(options).map(([id, name]) => (
        <button type="button" key={id} aria-pressed={id === value} onClick={() => {
          localStorage.setItem('aura.' + setting, id);
          applyDisplay();
        }}>
          {setting === 'accent'
            ? <i data-accent={id} aria-hidden="true">{id === value && <Check size={13} strokeWidth={3} />}</i>
            : <i data-spacing={id} aria-hidden="true" />}
          {tr(name)}
        </button>
      ))}
    </div>
  );
}

function Preferences({ appearance, onAppearance }: AppearanceProps) {
  const [locale, language] = useState(localStorage.getItem('aura.locale') || 'zh-CN');
  const [size, scale] = useState(localStorage.getItem('aura.scale') || '1');
  const [font, change] = useState(localStorage.getItem('aura.font') || 'inherit');
  return (
    <>
      <Card title="外观">
        <div className="acct-themes">
          {(
            [
              ['light', '浅色', Sun],
              ['dark', '深色', Moon],
              ['system', '跟随系统', Monitor],
            ] as const
          ).map(([v, name, Icon]) => (
            <button
              type="button"
              data-scheme={v}
              aria-pressed={appearance === v}
              className={appearance === v ? 'chosen' : ''}
              key={v}
              onClick={() => onAppearance(v)}
            >
              <span className="scheme-window" aria-hidden="true">
                <span />
                <span />
              </span>
              <span className="scheme-caption">
                <Icon size={14} />
                {tr(name)}
                {appearance === v && <Check size={14} />}
              </span>
            </button>
          ))}
        </div>
        <DisplayChoice setting="accent" label="强调色" options={accents} />
        <DisplayChoice setting="density" label="界面间距" options={densities} />
      </Card>
      <Card title="显示偏好">
        <label>
          账户导航与日期语言 / Language
          <select
            className="field"
            value={locale}
            onChange={(e) => {
              language(e.target.value);
              localStorage.setItem('aura.locale', e.target.value);
              window.dispatchEvent(new Event('aura-language'));
            }}
          >
            <option value="zh-CN">简体中文</option>
            <option value="en-US">English (US)</option>
          </select>
        </label>
        <label>
          字体
          <select
            className="field"
            value={font}
            onChange={(e) => {
              change(e.target.value);
              localStorage.setItem('aura.font', e.target.value);
              applyDisplay();
            }}
          >
            <option value="inherit">AURA 默认</option>
            <option value="system-ui">系统字体</option>
            <option value="Microsoft YaHei">微软雅黑</option>
          </select>
        </label>
        <label>
          界面缩放
          <select
            className="field"
            value={size}
            onChange={(e) => {
              scale(e.target.value);
              localStorage.setItem('aura.scale', e.target.value);
              applyDisplay();
            }}
          >
            {['0.9', '1', '1.05', '1.1'].map((s) => (
              <option value={s} key={s}>
                {Math.round(+s * 100)}%
              </option>
            ))}
          </select>
        </label>
      </Card>
    </>
  );
}
export function applyDisplay() {
  const root = document.documentElement;
  const accent = localStorage.getItem('aura.accent') || '';
  root.dataset.accent = Object.hasOwn(accents, accent) ? accent : 'iris';
  root.dataset.density = localStorage.getItem('aura.density') === 'compact' ? 'compact' : 'normal';
  const scale = localStorage.getItem('aura.scale') || '1';
  root.style.zoom = scale;
  root.style.setProperty('--ui-scale', scale);
  window.dispatchEvent(new Event('aura-display'));
  const font = localStorage.getItem('aura.font');
  if (font && font !== 'inherit') root.style.setProperty('--font-sans', font);
  else root.style.removeProperty('--font-sans');
}
function ProfileCard({ u, run }: { u: Profile; run: Run }) {
  const [avatar, set] = useState(u.avatar);
  const [error, fail] = useState('');
  async function choose(file?: File) {
    if (!file) return;
    try {
      if (file.size > 5e6) throw Error();
      const image = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 144;
      const edge = Math.min(image.width, image.height);
      canvas
        .getContext('2d')!
        .drawImage(image, (image.width - edge) / 2, (image.height - edge) / 2, edge, edge, 0, 0, 144, 144);
      image.close();
      set(canvas.toDataURL('image/jpeg', 0.88));
      fail('');
    } catch {
      fail('请选择 5 MB 内的有效图片');
    }
  }
  return (
    <form onSubmit={(e) => void run('profile', { ...fields(e), avatar })}>
      <div className="acct-summary">
        <Avatar user={{ ...u, avatar }} />
        <div>
          <strong>{u.nickname}</strong>
          <small>
            {u.role} · 创建于 {time(u.created)}
          </small>
        </div>
        <label className="ghost-btn">
          <Camera size={15} />
          {tr('更换头像')}
          <input
            hidden
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void choose(e.target.files?.[0])}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="acct-columns">
        <Text name="nickname" label="昵称" value={u.nickname} max={40} />
        <Text name="username" label="用户名" value={u.username} max={40} />
      </div>
      <label>
        {tr('邮箱')}
        <input disabled className="field" value={u.email || '尚未绑定，可在账户设置中添加'} />
      </label>
      <label>
        {tr('个人简介')}
        <textarea
          className="field"
          rows={3}
          maxLength={300}
          name="bio"
          defaultValue={u.bio}
          placeholder="介绍一下自己…"
        />
      </label>
      <button className="primary-btn">{tr('保存更改')}</button>
    </form>
  );
}
function Sessions({ data, run }: { data: Account; run: Run }) {
  return (
    <Card title="活跃会话">
      {data.devices.map((s) => (
        <div className="acct-row" key={s.id}>
          <MonitorSmartphone size={20} />
          <div>
            <b>{device(s.device)}</b>
            <p>
              {s.ip} · 登录于 {time(s.created)}
              <br />
              最近活动 {time(s.active)}
            </p>
          </div>
          {s.id === data.session ? (
            <span className="chip">当前设备</span>
          ) : (
            <button className="ghost-btn" onClick={() => void run('revoke', { id: s.id })}>
              退出
            </button>
          )}
        </div>
      ))}
      <button
        className="ghost-btn"
        disabled={data.devices.length < 2}
        onClick={() => void run('revoke', { id: 'others' })}
      >
        退出全部其他设备
      </button>
    </Card>
  );
}
function Security({ data, u, run }: { data: Account; u: Profile; run: Run }) {
  const [setup, set] = useState<Result>();
  return (
    <>
      <Card title="登录验证策略">
        <Switch u={u} name="short" label="新会话仅保留 1 小时（覆盖记住登录状态）" run={run} />
        <Switch u={u} name="alerts" label="异常登录提醒" run={run} />
        <p>
          {tr('密码需 {min}–128 个字符。启用 MFA 后，密码和 Passkey 登录均需动态验证码。').replace(
            '{min}',
            String(MIN_PASSWORD_LENGTH),
          )}
        </p>
      </Card>
      <Card title={'MFA 双重验证 · ' + (u.mfa ? '已开启' : '未开启')}>
        {setup?.seed ? (
          <form
            onSubmit={async (e) => {
              const r = await run('mfaEnable', { ...fields(e), ticket: setup.ticket });
              if (!r.error) set(undefined);
            }}
          >
            <p>把以下密钥手动添加至验证器，选择基于时间的动态码。</p>
            <code>{setup.seed}</code>
            <Text name="code" label="6 位动态码" />
            <button className="primary-btn">确认绑定</button>
          </form>
        ) : (
          <form
            key={String(u.mfa)}
            onSubmit={async (e) => {
              const r = await run(u.mfa ? 'mfaDisable' : 'mfaStart', fields(e));
              if (r.seed) set(r);
            }}
          >
            <Password name="current" label="当前密码" />
            {u.mfa && <Text name="code" label="6 位动态码" />}
            <button className="ghost-btn">{u.mfa ? '关闭 MFA' : '绑定验证器'}</button>
          </form>
        )}
      </Card>
      <Card title="Passkey">
        <p>使用当前设备的指纹、面容或安全密钥。密钥仅适用于注册时的本机域名。</p>
        {data.keys.map((k) => (
          <form key={k.id} onSubmit={(e) => void run('removeKey', { ...fields(e), id: k.id })}>
            <Password label={k.rp + ' · ' + k.id.slice(0, 8) + ' · 输入密码移除'} name="current" />
            <button className="ghost-btn">移除密钥</button>
          </form>
        ))}
        <form onSubmit={(e) => void run('enroll', fields(e))}>
          <Password name="current" label="当前密码" />
          <button className="ghost-btn">添加 Passkey</button>
        </form>
      </Card>
      <Card title="恢复码">
        <form onSubmit={(e) => void run('recovery', fields(e))}>
          <Password name="current" label="当前密码" />
          <button className="ghost-btn">重新生成恢复码并作废旧码</button>
        </form>
      </Card>
      <Sessions data={data} run={run} />
      <Card title="登录历史">
        {data.history.map((h, i) => (
          <div className="acct-row" key={i}>
            <b>{h.event}</b>
            <p>
              {device(h.device)} · {h.ip} · {time(h.at)}
            </p>
          </div>
        ))}
      </Card>
    </>
  );
}
function Switch({
  u,
  name,
  label,
  run,
  disabled = false,
}: {
  u: Profile;
  name: string;
  label: string;
  run: Run;
  disabled?: boolean;
}) {
  return (
    <label className="acct-row">
      {tr(label)}
      <input
        type="checkbox"
        role="switch"
        checked={u.prefs[name] ?? (name !== 'short' && name !== 'mail')}
        disabled={disabled}
        onChange={(e) => void run('prefs', { [name]: e.target.checked })}
      />
    </label>
  );
}
function Personal({ data, u, run }: { data: Account; u: Profile; run: Run }) {
  return (
    <>
      <Card title="账户信息">
        <div className="acct-row">
          {u.role} · {data.groups.length && u.role === 'Member' ? '团队账户' : '本地账户'}
          <span className="chip">正常</span>
        </div>
        <form onSubmit={(e) => void run('email', fields(e))}>
          <Text
            type="email"
            label={'邮箱 · ' + (u.verified ? '已验证' : '未验证')}
            value={u.email || ''}
            name="email"
            required={false}
          />
          <Password name="current" label="当前密码" />
          <div className="flex flex-wrap gap-2">
            <button className="ghost-btn">修改邮箱</button>
            {!!u.email && !u.verified && (
              <button
                type="button"
                className="ghost-btn"
                disabled={!data.mail}
                onClick={() => void run('emailStart')}
              >
                发送验证码
              </button>
            )}
          </div>
          {!data.mail && <p>本机未配置 SMTP，暂用用户名登录。</p>}
        </form>
      </Card>
      <Card title="修改密码">
        <form onSubmit={(e) => void run('password', fields(e))}>
          <Password name="current" label="当前密码" />
          <Password fresh label="新密码" />
          <Password fresh name="confirm" label="确认新密码" />
          <p>修改后将退出所有设备并作废旧恢复码。重新登录后，请到安全与隐私生成新码。</p>
          <button className="ghost-btn">更新密码</button>
        </form>
      </Card>
      <Card title="数据导出">
        <p>将本机共享工作区的业务数据导出为 JSON，不含账户凭据。</p>
        <button className="ghost-btn" onClick={() => void run('export')}>
          导出工作区数据
        </button>
      </Card>
      <Card title="删除账户">
        <form
          onSubmit={(e) => {
            const b = fields(e);
            if (confirm('永久删除本地账户和登录凭据？共享工作区资料将保留。')) void run('delete', b);
          }}
        >
          <Password name="current" label="输入当前密码确认" />
          <button className="ghost-btn text-danger">删除账户</button>
        </form>
      </Card>
    </>
  );
}
export default function AccountSettings({ data, tab, select, run, login, version, ...appearance }: Props) {
  const u = data?.user;
  const [pending, wait] = useState(false),
    [error, fail] = useState(''),
    [note, info] = useState('');
  const caps = data?.permissions || [];
  const tabs = Object.keys(sections).filter((t) =>
    t === '用户状态管理' ? !!data?.admin : t === '用户与角色管理'
      ? caps.includes('users') || caps.includes('security')
      : t === '角色与权限'
        ? caps.includes('roles')
        : true,
  ) as Tab[];
  const perform: Run = async (a, b) => {
    wait(true);
    fail('');
    info('');
    try {
      if (b?.confirm !== undefined && b.password !== b.confirm) throw new Error('两次密码不一致');
      if (a === 'export') {
        info('已导出至 ' + (await exportData()).path);
        return {};
      }
      const result = await run(a, b);
      info(
        result.invite
          ? '一次性邀请码（24 小时有效） ' + result.invite
          : result.recovery
            ? '请立即保存新恢复码 ' + result.recovery
            : a === 'mailConfigure' ? '邮件服务已验证，授权码已保存到系统凭据库'
            : a === 'refreshAccount' ? '已刷新' : '已更新',
      );
      return result;
    } catch (e) {
      fail((e as Error).message);
      return { error: true };
    } finally {
      wait(false);
    }
  };
  return (
    <div className="acct-center">
      <nav aria-label="设置导航">
        <h2>{tr('设置')}</h2>
        {tabs.map((t) => {
          const Icon = sections[t];
          return (
            <button
              key={t}
              aria-current={tab === t ? 'page' : undefined}
              onClick={() => {
                select(t);
                fail('');
                info('');
              }}
            >
              <Icon size={16} />
              {tr(t)}
            </button>
          );
        })}
      </nav>
      <div className="acct-page">
        <div className="acct-title">
          <h2>{tr(tab)}</h2>
          {pending && <LoaderCircle className="animate-spin" size={15} />}
        </div>
        {error && <p role="alert">{error}</p>}
        {note && <p role="status">{note}</p>}
        <fieldset disabled={pending} key={tab} className="acct-content">
          {tab === '外观与偏好' ? (
            <Preferences {...appearance} />
          ) : tab === '关于' ? (
            <>
              <div className="acct-summary">
                <LogoMark size={42} />
                <div>
                  <strong>AURA AI</strong>
                  <small>
                    v{version || '0.8.1'} · {navigator.platform}
                  </small>
                </div>
              </div>
              <Card title="版本更新">
                <p>0.8.1 · 优化账户验证、找回密码与用户状态管理。可通过新版安装包手动更新。</p>
                <p>{navigator.userAgent}</p>
              </Card>
              <Card title="开源许可">
                <p>React、Vite、FastAPI · MIT　/　Lucide · ISC　/　Tauri · MIT 或 Apache-2.0</p>
              </Card>
              <Card title="服务协议">
                <p>{terms}</p>
              </Card>
              <Card title="隐私政策">
                <p>
                  本地身份不会自动绑定云端。只有使用已配置的模型、网络工具或邮件服务时，相关请求才会发送至相应服务。请勿在不受信任的操作系统账户下共享工作区。
                </p>
              </Card>
            </>
          ) : !u || !data ? (
            <Card title="本地个人用户">
              <p>无需登录即可继续使用本地工作台。登录后可管理个人资料与设备。</p>
              <button className="primary-btn" onClick={login}>
                登录账号
                <ChevronRight size={15} />
              </button>
            </Card>
          ) : tab === '个人资料' ? (
            <ProfileCard u={u} run={perform} />
          ) : tab === '账户设置' ? (
            <Personal data={data} u={u} run={perform} />
          ) : tab === '安全与隐私' ? (
            <Security data={data} u={u} run={perform} />
          ) : tab === '设备与会话' ? (
            <Sessions data={data} run={perform} />
          ) : tab === '通知设置' ? (
            <Card title="消息提醒">
              {Object.entries({
                security: '安全通知',
                login: '登录通知',
                tasks: '任务通知',
                system: '系统通知',
                mail: '邮件通知',
              }).map(([k, v]) => (
                <Switch
                  key={k}
                  u={u}
                  name={k}
                  label={v}
                  disabled={k === 'mail' && (!data.mail || !u.verified)}
                  run={perform}
                />
              ))}
              <p>邮件通知需要本机 SMTP 服务和已验证邮箱。</p>
            </Card>
          ) : tab === '用户状态管理' && data.admin ? (
            <AccountAdmin admin={data.admin} registration={data.registration} self={u.id} run={perform} />
          ) : tabs.includes(tab) ? (
            <Management data={data} tab={tab} run={perform} />
          ) : (
            <p>当前账户没有管理权限。</p>
          )}
        </fieldset>
      </div>
    </div>
  );
}

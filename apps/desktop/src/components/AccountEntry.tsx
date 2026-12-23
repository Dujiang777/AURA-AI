import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react';
import { label as t, useAccountLanguage } from '../lib/accountLocale';
import { createPortal } from 'react-dom';
import {
  ChevronsUpDown,
  UserRound,
  UserRoundPlus,
  UsersRound,
  ShieldEllipsis,
  LogIn,
  Settings2,
  Info,
  MonitorSmartphone,
  ShieldCheck,
  LogOut,
  X,
  type LucideIcon,
} from 'lucide-react';
import { act, snapshot, type Account, type Profile, type Run } from '../lib/accounts';
import AuthDialog, { type Mode } from './AuthDialog';
import AccountSettings, { type Tab } from './AccountSettings';
import './accounts.css';

export interface AppearanceProps {
  appearance: 'light' | 'dark' | 'system';
  onAppearance: (v: AppearanceProps['appearance']) => void;
}
interface Props extends AppearanceProps {
  collapsed: boolean;
  online: boolean;
  version?: string;
}
export function Avatar({ user }: { user?: Profile | null }) {
  return (
    <span className="acct-avatar">
      {user?.avatar ? (
        <img src={user.avatar} alt="" />
      ) : user ? (
        Array.from(user.nickname)[0]?.toUpperCase()
      ) : (
        <UserRound size={18} />
      )}
    </span>
  );
}
function Modal({ close, children, label }: { close: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const dismiss = () => {
    if (ref.current?.querySelector('.acct-auth[aria-busy="true"],.acct-auth[data-mode="saved"]')) return;
    close();
  };
  return createPortal(
    <dialog
      ref={ref}
      aria-label={label}
      className="acct-dialog"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === ref.current) dismiss();
      }}
    >
      <div className="acct-body">
        <button className="icon-btn acct-close" aria-label="关闭" onClick={dismiss}>
          <X size={17} />
        </button>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}
export default function AccountEntry({ collapsed, online, version, ...appearance }: Props) {
  useAccountLanguage();
  const [data, set] = useState<Account>();
  const [menu, open] = useState(false);
  const [auth, show] = useState<Mode>();
  const [tab, select] = useState<Tab>();
  const [message, notify] = useState('');
  const [ticket, setTicket] = useState('');
  const wrap = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const user = data?.user;
  const previousOnline = useRef(online);
  const lastEvent = useRef('');
  useEffect(() => {
    if (user && previousOnline.current !== online && user.prefs.system !== false)
      notify(online ? '本地服务已连接' : '本地服务已离线');
    previousOnline.current = online;
    const onTask = (event: Event) => {
      if (user && user.prefs.tasks !== false)
        notify(
          (
            {
              'execution.completed': '任务已完成',
              'task.failed': '任务失败',
              'task.cancelled': '任务已取消',
            } as Record<string, string>
          )[(event as CustomEvent).detail],
        );
    };
    window.addEventListener('aura-task-result', onTask);
    return () => window.removeEventListener('aura-task-result', onTask);
  }, [user, online]);
  useEffect(() => {
    const item = data?.history?.[0];
    const key = item ? item.event + item.at : '';
    if (
      user &&
      item &&
      lastEvent.current !== key &&
      user.prefs.security !== false &&
      user.prefs.alerts !== false
    ) {
      const warning = item.event === '登录失败' ? item : data?.history?.[1];
      if (warning?.event === '登录失败' && warning.at > Date.now() / 1000 - 3600)
        notify('近期有未成功的登录，请检查登录历史');
    }
    lastEvent.current = key;
  }, [data, user]);
  const refresh = useCallback(async () => {
    const id = ++generation.current;
    const state = await snapshot();
    if (id === generation.current) set(state);
  }, []);
  useEffect(() => {
    const requestLogin = () => {
      if (auth || tab || !online) return;
      open(false);
      void refresh().then(() => show('login')).catch(() => notify('无法连接本地账户服务'));
    };
    window.addEventListener('aura-open-login', requestLogin);
    return () => window.removeEventListener('aura-open-login', requestLogin);
  }, [auth, tab, online, refresh]);
  useEffect(() => {
    if (!online) return;
    const sync = () => void refresh().catch(() => {});
    sync();
    const timer = setInterval(sync, 45000);
    window.addEventListener('focus', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, [online, refresh]);
  useEffect(() => {
    if (!menu) return;
    const list = () => Array.from(wrap.current!.querySelectorAll<HTMLButtonElement>('[role=menuitem]'));
    list()[0]?.focus();
    function outside(e: Event) {
      if (!wrap.current?.contains(e.target as Node)) open(false);
    }
    function keys(e: KeyboardEvent) {
      const items = list(),
        i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') {
        open(false);
        trigger.current?.focus();
        return;
      }
      const next: Record<string, number> = {
        ArrowDown: i + 1,
        ArrowUp: i - 1,
        Home: 0,
        End: items.length - 1,
      };
      if (e.key in next) {
        e.preventDefault();
        items[(next[e.key] + items.length) % items.length]?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', keys);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', keys);
    };
  }, [menu]);
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => notify(''), 4500);
      return () => clearTimeout(t);
    }
  }, [message]);
  const close = () => {
    show(undefined);
    select(undefined);
    setTicket('');
    trigger.current?.focus();
  };
  const run: Run = async (a, b) => {
    generation.current++;
    let r;
    try {
      r = await act(a, b);
    } catch (e) {
      if (e instanceof Error && 'status' in e && [401, 409].includes(Number(e.status)))
        await refresh().catch(() => {});
      if (e instanceof Error && 'status' in e && e.status === 404)
        throw new Error('当前后端尚未加载账户模块，请重启 AURA 本地服务。');
      throw e;
    }
    if (!r.next) {
      if (r.token && r.user) {
        // Never lose the one-time recovery code to a failed follow-up read.
        await refresh().catch(() => notify('账户已登录，暂时无法刷新资料'));
      } else if (['logout', 'password', 'delete'].includes(a)) {
        set(undefined);
        await refresh().catch(() => {});
      } else if (!['resetEmailStart', 'emailStart', 'mfaStart', 'reset', 'resetEmail'].includes(a)) {
        await refresh().catch(() => notify('操作已提交，暂时无法刷新资料'));
      }
    }
    if (a === 'logout' || a === 'delete' || a === 'password') {
      close();
      notify(a === 'password' ? '密码已更新，请重新登录' : '已退出账户');
    }
    if (r.sessionOnly) notify('已登录，此窗口无法保存登录状态');
    else if (r.token && r.user?.prefs.login !== false) notify('登录成功');
    if (
      ['email', 'mfaEnable', 'mfaDisable', 'enroll', 'removeKey', 'revoke'].includes(a) &&
      user?.prefs.security !== false
    )
      notify('账户安全设置已更新');
    if (a === 'emailStart' && !auth) {
      setTicket(r.ticket!);
      show('verify');
    }
    return r;
  };
  const item = (Icon: LucideIcon, label: string, handler: () => void) => (
    <button
      role="menuitem"
      onClick={() => {
        open(false);
        trigger.current?.focus();
        handler();
      }}
    >
      <Icon size={16} />
      {t(label)}
    </button>
  );
  const about = () => select('关于');
  return (
    <div className="acct-wrap" ref={wrap}>
      {menu && (
        <div className="acct-menu" role="menu" aria-label="账户菜单">
          {user ? (
            <>
              <div className="acct-summary">
                <Avatar user={user} />
                <div>
                  <strong>{user.nickname}</strong>
                  <small>{user.email || '@' + user.username}</small>
                </div>
              </div>
              <hr />
              {item(UserRound, '我的账户', () => select('账户设置'))}
              {item(Settings2, '设置', () => select('个人资料'))}
              {item(ShieldCheck, '安全与隐私', () => select('安全与隐私'))}
              {item(MonitorSmartphone, '设备与登录会话', () => select('设备与会话'))}
              {data.admin && item(ShieldEllipsis, '用户状态管理', () => select('用户状态管理'))}
              {data.permissions.some((p) => ['users', 'roles', 'security'].includes(p)) &&
                item(UsersRound, '用户与权限管理', () =>
                  select(
                    data.permissions.some((p) => ['users', 'security'].includes(p))
                      ? '用户与角色管理'
                      : '角色与权限',
                  ),
                )}
              <hr />
              {item(LogOut, '退出登录', () => void run('logout').catch((e) => notify(e.message)))}
            </>
          ) : (
            <>
              {item(LogIn, '登录账号', () => show('login'))}
              {(data?.first || data?.registration !== 'closed') && item(UserRoundPlus, '创建账号', () => show('register'))}
              <hr />
              {item(Settings2, '设置', () => select('外观与偏好'))}
              {item(Info, '关于 AURA AI', about)}
            </>
          )}
        </div>
      )}
      <button
        ref={trigger}
        type="button"
        title={user?.nickname || t('未登录用户')}
        aria-haspopup="menu"
        aria-expanded={menu}
        className="acct-trigger"
        onClick={() => open(!menu)}
        onKeyDown={(e) => {
          if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
            e.preventDefault();
            open(true);
          }
        }}
      >
        <Avatar user={user} />
        {!collapsed && (
          <>
            <div>
              <strong>{user?.nickname || t('未登录用户')}</strong>
              <small>{user?.role || t('登录账户')}</small>
            </div>
            <ChevronsUpDown size={15} className="text-muted" />
          </>
        )}
      </button>
      {(auth || tab) && (
        <Modal close={close} label={auth ? 'AURA AI 账户验证' : '设置'}>
          {auth ? (
            <AuthDialog
              key={auth}
              initial={auth}
              first={data?.first}
              mail={!!data?.mail}
              registration={data?.registration ?? 'open'}
              run={run}
              ticket={ticket}
              close={() => {
                if (auth === 'verify') {
                  show(undefined);
                  setTicket('');
                } else close();
              }}
            />
          ) : (
            <AccountSettings
              {...appearance}
              data={data}
              tab={tab!}
              select={select}
              run={run}
              login={() => show('login')}
              version={version}
            />
          )}
        </Modal>
      )}
      {message && (
        <div className="acct-toast" role="status">
          {message}
        </div>
      )}
    </div>
  );
}

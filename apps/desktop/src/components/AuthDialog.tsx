import { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
  ArrowRight,
  Check,
  LockKeyhole,
  UserRound,
  Fingerprint,
  Mail,
} from 'lucide-react';
import { label as t } from '../lib/accountLocale';
import { LogoMark } from './Logo';
import { MIN_PASSWORD_LENGTH, type Run } from '../lib/accounts';

const titles = {
  login: '欢迎回来',
  register: '创建本地账户',
  reset: '忘记密码',
  mfa: '双重验证',
  passkey: 'Passkey 验证',
  verify: '验证邮箱',
  saved: '保存账户恢复码',
};
export type Mode = keyof typeof titles;
export const terms =
  '本地账号只在此 AURA 工作区有效。请妥善保管密码和恢复码，仅处理你有权访问的内容。工作台资料由本机用户共享，退出登录不会删除对话和任务。';
export function Password({
  label = '密码',
  name = 'password',
  fresh = false,
  onChange,
}: {
  label?: string;
  name?: string;
  fresh?: boolean;
  onChange?: (v: string) => void;
}) {
  const [visible, toggle] = useState(false);
  return (
    <label>
      {t(label)}
      <span className="acct-input">
        <LockKeyhole size={15} />
        <input
          name={name}
          autoComplete={fresh ? 'new-password' : 'current-password'}
          className="field"
          maxLength={128}
          minLength={fresh ? MIN_PASSWORD_LENGTH : 1}
          required
          type={visible ? 'text' : 'password'}
          placeholder={
            fresh ? t('至少 {min} 个字符').replace('{min}', String(MIN_PASSWORD_LENGTH)) : t('输入密码')
          }
          onChange={(e) => onChange?.(e.target.value)}
        />
        <button
          type="button"
          aria-label={visible ? '隐藏密码' : '显示密码'}
          className="icon-btn"
          onClick={() => toggle(!visible)}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </span>
    </label>
  );
}
interface Props {
  initial: Mode;
  first?: boolean;
  ticket: string;
  close: () => void;
  run: Run;
}
export default function AuthDialog({ initial, first, ticket, close, run }: Props) {
  const [mode, set] = useState(initial),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [hint, info] = useState('');
  const [name, identify] = useState(''),
    [remember, save] = useState(false),
    [challenge, hold] = useState(ticket),
    [recovery, keep] = useState(''),
    [strength, score] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const login = mode === 'login',
    reg = mode === 'register',
    reset = mode === 'reset',
    otp = mode === 'mfa' || mode === 'verify',
    saved = mode === 'saved';
  const go = (m: Mode) => {
    fail('');
    info('');
    set(m);
    score(0);
  };
  useEffect(() => {
    form.current?.querySelector('input')?.focus();
  }, [mode]);
  async function submit(passkey = false) {
    fail('');
    info('');
    wait(true);
    const fields = Object.fromEntries(new FormData(form.current!));
    try {
      if (saved) {
        close();
        return;
      }
      if ((reg || reset) && fields.password !== fields.confirm) throw new Error('两次输入的密码不一致');
      if (passkey) go('passkey');
      const useKey = passkey || mode === 'passkey';
      const result = await run(
        useKey ? 'passkey' : mode === 'verify' ? 'verifyEmail' : mode,
        useKey ? { remember } : { ...fields, agree: !!fields.agree, ticket: challenge, remember },
      );
      if (result.next === 'mfa') {
        hold(result.ticket!);
        go('mfa');
      } else if (result.recovery) {
        keep(result.recovery);
        go('saved');
      } else if (reset) {
        go('login');
        info('密码已重置，请登录后重新生成恢复码。');
      } else close();
    } catch (e) {
      fail(e instanceof Error ? e.message : '验证未完成');
    } finally {
      wait(false);
    }
  }
  return (
    <div className="acct-auth">
      <header>
        <div className="acct-brand">
          <LogoMark size={29} />
          AURA <span>AI</span>
        </div>
        <h2>{t(titles[mode])}</h2>
        <p>
          {login
            ? t('登录以管理你的本地身份与设备')
            : reg
              ? first
                ? '首个账户将成为本机的 Super Admin'
                : '无需云端账号，数据保留在本机'
              : reset
                ? '输入创建账户时保存的恢复码，重设本机密码。'
                : mode === 'mfa'
                  ? '请输入身份验证器中的 6 位动态码。'
                  : mode === 'verify'
                    ? '请输入邮件中的 6 位验证码，10 分钟内有效。'
                    : saved
                      ? '恢复码只显示一次。请保存在安全的位置，以便重置密码。'
                      : '请通过设备指纹、面容或安全密钥完成验证。'}
        </p>
      </header>
      <form
        key={mode}
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {(login || reg || reset) && (
          <label>
            {t(reg ? '用户名' : '账号或邮箱')}
            <span className="acct-input">
              <UserRound size={15} />
              <input
                required
                autoComplete="username"
                className="field"
                name="username"
                value={name}
                maxLength={reg ? 40 : 254}
                onChange={(e) => identify(e.target.value)}
                placeholder={reg ? '为自己取一个名字' : t('输入用户名或已验证邮箱')}
              />
            </span>
          </label>
        )}
        {reg && (
          <label>
            邮箱 <small>选填</small>
            <span className="acct-input">
              <Mail size={15} />
              <input
                className="field"
                type="email"
                name="email"
                placeholder="name@example.com"
                autoComplete="email"
              />
            </span>
          </label>
        )}
        {(reset || otp) && (
          <label>
            {otp ? '验证码' : '恢复码'}
            <input
              required
              className="field"
              name="code"
              autoComplete="one-time-code"
              inputMode={otp ? 'numeric' : 'text'}
              pattern={otp ? '[0-9]{6}' : undefined}
              placeholder={otp ? '000000' : '输入一次性恢复码'}
            />
          </label>
        )}
        {(login || reg || reset) && (
          <Password
            label={reset ? '新密码' : '密码'}
            fresh={!login}
            onChange={(v) => {
              const length = Array.from(v).length;
              score(
                !length
                  ? 0
                  : length < MIN_PASSWORD_LENGTH
                    ? 1
                    : length >= 16 && /\D/.test(v) && /\d/.test(v)
                      ? 3
                      : 2,
              );
            }}
          />
        )}
        {(reg || reset) && (
          <>
            <div className="acct-strength">
              {[1, 2, 3].map((i) => (
                <i
                  key={i}
                  style={{
                    background:
                      strength >= i
                        ? ['', 'var(--warn)', 'var(--accent)', 'var(--ok)'][strength]
                        : 'var(--line)',
                  }}
                />
              ))}
              {t(['密码强度', '长度不足', '一般', '较强'][strength])}
            </div>
            <Password name="confirm" label="确认密码" fresh />
          </>
        )}
        {reg && (
          <div>
            <label className="acct-check">
              <input type="checkbox" name="agree" required />
              我已阅读并同意用户协议
            </label>
            <details>
              <summary>查看用户协议</summary>
              <p>{terms}</p>
            </details>
          </div>
        )}
        {login && (
          <div className="acct-row">
            <label className="acct-check">
              <input type="checkbox" checked={remember} onChange={(e) => save(e.target.checked)} />
              {t('记住登录状态')}
            </label>
            <button type="button" className="acct-link" onClick={() => go('reset')}>
              {t('忘记密码？')}
            </button>
          </div>
        )}
        {saved && <code>{recovery}</code>}
        {error && <p role="alert">{error}</p>}
        {hint && <p role="status">{hint}</p>}
        <button disabled={busy} className="primary-btn">
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : saved ? <Check size={16} /> : null}
          {busy
            ? '正在验证…'
            : login
              ? t('登录')
              : reg
                ? t('创建账户')
                : reset
                  ? t('重置密码')
                  : saved
                    ? '已安全保存'
                    : mode === 'passkey'
                      ? '重新验证'
                      : '确认验证'}
          {!busy && !saved && <ArrowRight size={15} />}
        </button>
        {login && (
          <>
            <div className="acct-or">{t('或')}</div>
            <button type="button" disabled={busy} className="ghost-btn" onClick={() => void submit(true)}>
              <Fingerprint size={17} />
              {t('Passkey 登录')}
            </button>
          </>
        )}
        {!saved && mode !== 'verify' && (
          <div className="acct-switch">
            {t(login ? '没有账号？' : reg ? '已有账号？' : '')}
            <button
              type="button"
              disabled={busy}
              className="acct-link"
              onClick={() => go(login ? 'register' : 'login')}
            >
              {t(login ? '立即注册' : '返回登录')}
            </button>
          </div>
        )}
      </form>
      <footer>
        {saved ? <KeyRound size={13} /> : <ShieldCheck size={13} />}
        {t('本地身份 · 不会自动同步工作区数据')}
      </footer>
    </div>
  );
}

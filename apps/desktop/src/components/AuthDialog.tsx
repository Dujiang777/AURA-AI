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
  Copy,
  AlertCircle,
  ArrowLeft,
  CircleCheck,
} from 'lucide-react';
import { label as t } from '../lib/accountLocale';
import { LogoMark } from './Logo';
import { MIN_PASSWORD_LENGTH, type RegistrationMode, type Run } from '../lib/accounts';

const titles = {
  login: '欢迎回来',
  register: '创建本地账户',
  reset: '忘记密码',
  emailReset: '邮件找回密码',
  resetCode: '设置新密码',
  confirmMail: '验证你的邮箱',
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
  const [caps, setCaps] = useState(false);
  return (
    <label>
      {t(label)}
      <span className="acct-input">
        <LockKeyhole size={15} />
        <input
          name={name}
          onKeyUp={e => setCaps(e.getModifierState('CapsLock'))}
          onBlur={() => setCaps(false)}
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
          aria-pressed={visible}
          className="icon-btn"
          onClick={() => toggle(!visible)}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </span>
      {caps && <small className="id-caps">大写锁定已开启</small>}
    </label>
  );
}
interface Props {
  initial: Mode;
  first?: boolean;
  mail: boolean;
  registration: RegistrationMode;
  ticket: string;
  close: () => void;
  run: Run;
}

export default function AuthDialog({ initial, first, mail, registration, ticket, close, run }: Props) {
  const [mode, set] = useState(initial);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [hint, info] = useState('');
  const [name, identify] = useState('');
  const [address, setAddress] = useState('');
  const [remember, save] = useState(false);
  const [challenge, hold] = useState(ticket);
  const [recovery, keep] = useState('');
  const [pending, setPending] = useState(false);
  const [strength, score] = useState(0);
  const [mismatch, setMismatch] = useState(false);
  const [countdown, count] = useState(initial === 'verify' ? 60 : 0);
  const form = useRef<HTMLFormElement>(null);
  const login = mode === 'login', reg = mode === 'register';
  const reset = mode === 'reset', emailReset = mode === 'emailReset', resetCode = mode === 'resetCode';
  const saved = mode === 'saved', offer = mode === 'confirmMail';
  const otp = mode === 'mfa' || mode === 'verify' || resetCode;
  const fresh = reg || reset || resetCode;
  const closed = !first && registration === 'closed';
  const review = !first && registration === 'review';

  const go = (m: Mode) => {
    fail('');
    info('');
    set(m);
    score(0);
    setMismatch(false);
  };
  useEffect(() => {
    const node = form.current;
    node?.closest('dialog')?.scrollTo(0, 0);
    node?.querySelector<HTMLInputElement>('input:not([type=checkbox])')?.focus({preventScroll: true});
  }, [mode]);
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => count(v => v - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  function validateConfirmation() {
    const group = form.current?.elements;
    const a = group?.namedItem('password') as HTMLInputElement | null;
    const b = group?.namedItem('confirm') as HTMLInputElement | null;
    setMismatch(!!b?.value && a?.value !== b.value);
  }

  async function sendCode() {
    if (busy) return;
    wait(true);
    fail('');
    info('');
    try {
      const recover = emailReset || resetCode;
      const res = await run(recover ? 'resetEmailStart' : 'emailStart', recover ? { email: address.trim() } : {});
      hold(res.ticket!);
      go(recover ? 'resetCode' : 'verify');
      count(60);
      const input = form.current?.elements.namedItem('code') as HTMLInputElement | null;
      if (input) { input.value = ''; input.focus(); }
    } catch (e) {
      fail(e instanceof Error ? e.message : '暂时无法发送验证码');
    } finally {
      wait(false);
    }
  }

  async function submit(passkey = false) {
    if (busy) return;
    if (offer || emailReset) return sendCode();
    if (saved) {
      keep('');
      if (!pending && address.trim() && mail) go('confirmMail');
      else close();
      return;
    }
    fail('');
    info('');
    wait(true);
    const fields = Object.fromEntries(new FormData(form.current!));
    try {
      if (fresh && fields.password !== fields.confirm) throw new Error('两次输入的密码不一致');
      if (passkey) go('passkey');
      const useKey = passkey || mode === 'passkey';
      const action = useKey ? 'passkey' : mode === 'verify' ? 'verifyEmail' : resetCode ? 'resetEmail' : mode;
      const body: Record<string, unknown> = { ...fields, ticket: challenge, remember };
      delete body.confirm;
      if (reg) body.agree = !!fields.agree;
      const result = await run(action, useKey ? { remember } : body);
      if (result.next === 'mfa') {
        hold(result.ticket!);
        go('mfa');
      } else if (result.recovery) {
        setPending(result.next === 'pending');
        keep(result.recovery);
        go('saved');
      } else if (reset || resetCode) {
        if (resetCode) identify(address);
        hold('');
        go('login');
        info('密码已重置，旧会话和旧恢复码已失效。请登录后重新生成恢复码。');
      } else close();
    } catch (e) {
      fail(e instanceof Error ? e.message : '验证未完成');
    } finally {
      wait(false);
    }
  }

  const description: Record<Mode, string> = {
    login: t('登录以管理你的本地身份与设备'),
    register: first ? '首个账户将成为本机的超级管理员' : review ? '注册后由超级管理员审核，通过后即可登录。' : '仅在本机创建，工作区数据保留在本地',
    reset: '使用注册时保存的一次性恢复码重设密码。',
    emailReset: '请输入已在这台设备上验证的邮箱。',
    resetCode: '若该邮箱已验证并可用，请在 10 分钟内输入收到的验证码。',
    mfa: '输入身份验证器当前显示的 6 位动态码。',
    verify: '输入邮件中的 6 位验证码，10 分钟内有效。',
    confirmMail: '验证 ' + address + ' 后，即可用此邮箱登录和找回密码。',
    saved: pending ? '申请已提交，审核通过后即可登录。请先妥善保存恢复码。' : '仅展示一次。请保存到密码管理器，以便在本机找回密码。',
    passkey: '请使用设备指纹、面容或安全密钥完成验证。',
  };
  const submitText = {
    login: '登录', register: '创建账户', reset: '重置密码', resetCode: '重置密码',
    emailReset: '发送验证码', confirmMail: '发送验证码', verify: '确认验证', mfa: '确认验证',
    passkey: '重新验证', saved: '已安全保存',
  }[mode];
  return (
    <div className="acct-auth" data-mode={mode} aria-busy={busy}>
      <header>
        <div className="id-orbit" aria-hidden="true">
          <svg viewBox="0 0 440 104" preserveAspectRatio="none">
            {Array.from({length: 15}, (_, i) => (
              <path key={i} d={`M-20 ${i * 4} C82 ${110 - i * 5} 116 ${-25 + i * 6} 221 39 S370 ${132 - i * 6} 465 ${7 + 2 * i}`} />
            ))}
          </svg>
        </div>
        <div className="acct-brand"><LogoMark size={28} />AURA <span>AI</span></div>
        <h2>{t(titles[mode])}</h2>
        <p>{description[mode]}</p>
      </header>
      <form key={mode} ref={form} onSubmit={e => { e.preventDefault(); void submit(); }}>
        {(reset || emailReset) && (
          <div className="id-method" role="group" aria-label="找回方式">
            <button type="button" disabled={busy} aria-pressed={reset} onClick={() => go('reset')}><KeyRound size={14}/>恢复码</button>
            <button type="button" disabled={!mail || busy} title={mail ? '使用已验证邮箱' : '本机尚未配置邮件服务'}
              aria-pressed={emailReset} onClick={() => { if (name.includes('@')) setAddress(name); go('emailReset'); }}><Mail size={14}/>邮箱验证码</button>
          </div>
        )}
        {reset && !mail && <small className="id-hint">邮件找回未启用。若恢复码丢失，可联系本机管理员重置密码。</small>}
        {(login || reg || reset) && (
          <label>
            {t(reg ? '用户名' : '账号或邮箱')}
            <span className="acct-input">
              <UserRound size={15} />
              <input required autoComplete="username" autoCapitalize="none" spellCheck={false}
                className="field" name="username" value={name} maxLength={reg ? 40 : 254}
                onChange={e => identify(e.target.value)}
                placeholder={reg ? '2–40 个字符，支持中文' : t('输入用户名或已验证邮箱')} />
            </span>
          </label>
        )}
        {(reg || emailReset) && (
          <label>
            邮箱 {reg && <small>选填</small>}
            <span className="acct-input">
              <Mail size={15} />
              <input className="field" type="email" name="email" value={address} onChange={e => setAddress(e.target.value)}
                placeholder="name@example.com" maxLength={254} required={emailReset} autoComplete="email"/>
            </span>
            {reg && address && !mail && <small>需先配置邮件服务并完成验证，才能用邮箱登录。</small>}
          </label>
        )}
        {(reset || otp) && (
          <label>
            {otp ? '验证码' : '恢复码'}
            <input required className={otp ? 'field id-otp' : 'field'} name="code" autoComplete="one-time-code"
              inputMode={otp ? 'numeric' : 'text'} pattern={otp ? '[0-9]{6}' : undefined}
              maxLength={otp ? 6 : 120} type={reset ? 'password' : 'text'}
              placeholder={otp ? '000000' : '输入一次性恢复码'} />
          </label>
        )}
        {(resetCode || mode === 'verify') && (
          <div className="acct-row id-resend">
            {resetCode && <button type="button" className="acct-link" disabled={busy} onClick={() => go('emailReset')}>修改邮箱</button>}
            <button className="acct-link" type="button" disabled={busy || countdown > 0} onClick={() => void sendCode()}>
              {countdown > 0 ? countdown + ' 秒后可重新发送' : '重新发送验证码'}
            </button>
          </div>
        )}
        {(login || fresh) && (
          <Password label={reset || resetCode ? '新密码' : '密码'} fresh={fresh}
            onChange={v => {
              const length = Array.from(v).length;
              score(!length ? 0 : length < MIN_PASSWORD_LENGTH || !v.trim() ? 1 :
                length >= 14 && /\D/.test(v) && /\d/.test(v) ? 3 : 2);
              validateConfirmation();
            }}/>
        )}
        {fresh && <>
          <div className="acct-strength">
            {[1, 2, 3].map(i => <i key={i} style={{ background: strength >= i
              ? ['', 'var(--amber)', 'var(--accent)', 'var(--ok)'][strength] : 'var(--line)' }}/>)}
            {t(['密码强度', '长度不足', '一般', '较强'][strength])}
          </div>
          <Password name="confirm" label="确认密码" fresh onChange={validateConfirmation} />
          {mismatch && <small className="id-mismatch">两次输入的密码不一致</small>}
        </>}
        {reg && (
          <div className="id-terms">
            <label className="acct-check"><input type="checkbox" name="agree" required />我已阅读并同意用户协议</label>
            <details><summary>查看用户协议</summary><p>{terms}</p></details>
          </div>
        )}
        {login && <div className="acct-row">
          <label className="acct-check">
            <input type="checkbox" checked={remember} onChange={e => save(e.target.checked)} />
            {t('记住登录状态')}
          </label>
          <button type="button" disabled={busy} className="acct-link" onClick={() => go('reset')}>{t('忘记密码？')}</button>
        </div>}
        {saved && <div className="id-backup">
          <code>{recovery}</code>
          <button type="button" className="ghost-btn" onClick={async () => {
            try { await navigator.clipboard.writeText(recovery); info('已复制，请保存后清理剪贴板。'); }
            catch { fail('无法使用剪贴板，请选择恢复码手动复制。'); }
          }}><Copy size={14}/>复制恢复码</button>
        </div>}
        {error && <p role="alert"><AlertCircle size={15}/>{error}</p>}
        {hint && <p role="status"><CircleCheck size={15}/>{hint}</p>}
        <button disabled={busy || (reg && closed) || mismatch || (fresh && strength === 1)} className="primary-btn">
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : saved ? <Check size={16} /> : null}
          {busy ? '正在处理…' : t(submitText)}
          {!busy && !saved && <ArrowRight size={15} />}
        </button>
        {login && <>
          <div className="acct-or">{t('或')}</div>
          <button type="button" disabled={busy} className="ghost-btn" onClick={() => void submit(true)}>
            <Fingerprint size={17}/>{t('Passkey 登录')}
          </button>
        </>}
        {offer && <button type="button" disabled={busy} className="acct-link" onClick={close}>稍后在账户设置中验证</button>}
        {!saved && !offer && mode !== 'verify' && (
          <div className="acct-switch">
            {login && closed ? <small>自主注册已关闭，请联系本机管理员。</small> : <>
              {t(login ? '没有账号？' : reg ? '已有账号？' : '')}
              <button type="button" disabled={busy} className="acct-link" onClick={() => go(login ? 'register' : 'login')}>
                {!reg && !login && <ArrowLeft size={12}/>}{t(login ? '立即注册' : '返回登录')}
              </button>
            </>}
          </div>
        )}
      </form>
      <footer><ShieldCheck size={13}/>{t('本地身份 · 不会自动同步工作区数据')}</footer>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { LockKeyhole, LogIn, RefreshCw, ShieldCheck } from 'lucide-react';
import { snapshot } from '../lib/accounts';

export default function WorkspaceAccess({ tower = false, retry }: { tower?: boolean; retry: () => void }) {
  const [loggedIn, set] = useState<boolean>();
  useEffect(() => {
    let active = true;
    snapshot().then(result => { if (active) set(!!result.user); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const name = tower ? 'AI 控制塔' : 'AI 技能中心';
  const capability = tower ? '运行监控或运行控制' : '运行控制';
  return <section className="workspace-access" aria-label={name + '访问权限'}>
    <div className="access-art" aria-hidden="true">
      <i/><i/><i/><span>{loggedIn ? <ShieldCheck size={26}/> : <LockKeyhole size={24}/>}</span>
    </div>
    <h2>{loggedIn === false ? '登录后访问' + name : '需要' + name + '的访问权限'}</h2>
    <p>{loggedIn ? '当前账户权限不足。请联系本机管理员，确认你拥有' + capability + '权限和相关项目的访问权。' :
      '请使用拥有' + capability + '权限的本机账户登录。登录后将自动回到这里。'}</p>
    <div>
      {loggedIn === false && <button type="button" className="primary-btn"
        onClick={() => window.dispatchEvent(new Event('aura-open-login'))}><LogIn size={15}/>登录账号</button>}
      <button type="button" className="ghost-btn" onClick={retry}><RefreshCw size={14}/>重新检查</button>
    </div>
  </section>;
}

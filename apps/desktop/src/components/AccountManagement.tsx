import { useState } from 'react';
import { Card, Text, fields, type Tab } from './AccountSettings';
import { Password } from './AuthDialog';
import type { Account, Run } from '../lib/accounts';

const rights = {
  users: '用户与角色分配',
  roles: '角色定义',
  security: '启用及禁用账户',
  monitor: '查看全局控制塔',
  control: '控制全局运行与预算',
  teams: '组织与团队',
  projects: '项目访问控制',
};
export default function Management({ data: d, tab, run }: { data: Account; tab: Tab; run: Run }) {
  const has = (cap: string) => d.permissions.includes(cap);
  const [group, choose] = useState('');
  const gid = group || d.groups[0]?.id;
  const current = d.groups.find((g) => g.id === gid);
  const roles = d.roles?.filter(
    (r) =>
      d.user?.role === 'Super Admin' ||
      (r.name !== 'Super Admin' && r.permissions.split(' ').filter(Boolean).every(has)),
  );
  const options = (name: string) => (
    <label>
      角色
      <select className="field" name="role" defaultValue={name}>
        {roles.map((r) => (
          <option key={r.name}>{r.name}</option>
        ))}
      </select>
    </label>
  );
  const groups = d.groups.map((g) => (
    <option key={g.id} value={g.id}>
      {g.kind} · {g.name}
    </option>
  ));
  function roleForm(old = '', permissions = '') {
    return (
      <form
        onSubmit={(e) => {
          const b = fields(e);
          void run('saveRole', {
            old,
            name: b.name,
            permissions: Object.keys(rights)
              .filter((k) => b[k])
              .join(' '),
          });
        }}
      >
        <Text label="角色名称" name="name" value={old} max={50} />
        {Object.entries(rights)
          .filter(([k]) => has(k))
          .map(([key, label]) => (
            <label className="acct-check" key={key}>
              <input type="checkbox" name={key} defaultChecked={permissions.split(' ').includes(key)} />
              {label}
            </label>
          ))}
        <div className="flex gap-2">
          <button className="ghost-btn">{old ? '保存权限' : '创建角色'}</button>
          {old && (
            <button
              className="ghost-btn"
              type="button"
              onClick={() => confirm('确认删除此角色？') && void run('deleteRole', { old })}
            >
              删除角色
            </button>
          )}
        </div>
      </form>
    );
  }
  if (tab === '角色与权限')
    return (
      <>
        <Card title="角色与授权范围">
          <p>所有角色均可使用本机共享工作台。下列权限额外授予管理能力。</p>
          {d.roles.map((r) => (
            <details key={r.name}>
              <summary>
                {r.name} · {r.builtin ? '内置' : '自定义'}
              </summary>
              {r.builtin ? (
                <p>
                  {Object.entries(rights)
                    .filter(([k]) => r.permissions.split(' ').includes(k))
                    .map(([, label]) => label)
                    .join('、') || '无管理权限'}
                </p>
              ) : (
                roleForm(r.name, r.permissions)
              )}
            </details>
          ))}
        </Card>
        <Card title="新建自定义角色">{roleForm()}</Card>
      </>
    );
  if (tab === '用户与角色管理')
    return (
      <>
        {has('users') && (
          <Card title="创建用户">
            <form onSubmit={(e) => void run('createUser', fields(e))}>
              <Text name="username" label="用户名" />
              <Password fresh label="初始密码" />
              {options('Member')}
              <button className="ghost-btn">创建用户</button>
            </form>
          </Card>
        )}
        <Card title={'本机用户 · ' + d.users.length}>
          {d.admin && <p>注册审核、停用与强制下线请前往「用户状态管理」。</p>}
          {d.users.map((u) => (
            <details key={u.id}>
              <summary>
                {u.nickname} (@{u.username}) · {u.role}
                {u.disabled ? ' · 已停用' : ''}
              </summary>
              {u.id === d.user?.id ? (
                <p>当前账户，请在个人资料中编辑。</p>
              ) : !roles.some((r) => r.name === u.role) ? (
                <p>权限不足</p>
              ) : (
                <>
                  {has('users') && (
                    <>
                      <form onSubmit={(e) => void run('editUser', { ...fields(e), id: u.id })}>
                        <Text name="nickname" label="昵称" value={u.nickname} />
                        {options(u.role)}
                        <button className="ghost-btn">保存并退出该用户的会话</button>
                      </form>
                      <form
                        onSubmit={(e) => {
                          const b = fields(e);
                          if (confirm('重置后该用户的全部会话和旧恢复码将失效。'))
                            void run('resetUser', { ...b, id: u.id });
                        }}
                      >
                        <Password label="新密码" fresh />
                        <button className="ghost-btn">重置密码</button>
                      </form>
                    </>
                  )}
                  <div className="flex gap-2">
                    {has('security') && !d.admin && !u.managed && (
                      <button className="ghost-btn" onClick={() => {
                        if (confirm(`确认${u.disabled ? '启用' : '停用'} @${u.username}？该账户的现有会话将失效。`))
                          void run('disableUser', { id: u.id });
                      }}>
                        {u.disabled ? '启用' : '禁用'}用户
                      </button>
                    )}
                    {has('users') && (
                      <button
                        className="ghost-btn"
                        onClick={() =>
                          confirm('永久删除 ' + u.username + ' 的本机账户？') &&
                          void run('deleteUser', { id: u.id })
                        }
                      >
                        删除用户
                      </button>
                    )}
                  </div>
                </>
              )}
            </details>
          ))}
        </Card>
      </>
    );
  return (
    <>
      <Card title="加入团队">
        <form onSubmit={(e) => void run('join', fields(e))}>
          <Text name="code" label="本机邀请码" />
          <button className="ghost-btn">接受邀请</button>
        </form>
        {!has('teams') &&
          d.groups.map((g) => (
            <p key={g.id}>
              {g.kind} · {g.name}
            </p>
          ))}
      </Card>
      {has('teams') && (
        <>
          <Card title="组织结构">
            <form onSubmit={(e) => void run('group', fields(e))}>
              <div className="acct-columns">
                <label>
                  类型
                  <select name="kind" className="field">
                    {['组织', '部门', '团队', '分组'].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  上级
                  <select name="parent" className="field">
                    <option value="">无</option>
                    {groups}
                  </select>
                </label>
              </div>
              <Text label="名称" name="name" />
              <button className="ghost-btn">创建</button>
            </form>
          </Card>
          {!!d.groups.length && (
            <Card title="成员管理">
              <select
                className="field"
                aria-label="选择团队"
                value={gid}
                onChange={(e) => choose(e.target.value)}
              >
                {groups}
              </select>
              {current && (
                <>
                  <form key={gid} onSubmit={(e) => void run('renameGroup', { ...fields(e), gid })}>
                    <Text
                      label={'上级 · ' + (d.groups.find((g) => g.id === current.parent)?.name || '无')}
                      name="name"
                      value={current.name}
                    />
                    <div className="flex gap-2">
                      <button className="ghost-btn">重命名</button>
                      <button
                        className="ghost-btn"
                        type="button"
                        onClick={async () => {
                          if (confirm('确认删除该组及成员关系？')) {
                            await run('deleteGroup', { gid });
                            choose('');
                          }
                        }}
                      >
                        删除组
                      </button>
                    </div>
                  </form>
                  <button className="ghost-btn" onClick={() => void run('invite', { gid })}>
                    生成邀请
                  </button>
                  {d.users.map((u) => {
                    const joined = d.members.some((m) => m.gid === gid && m.uid === u.id);
                    return (
                      <div key={u.id} className="acct-row">
                        {u.username}
                        <button
                          className="ghost-btn"
                          onClick={() => void run('member', { gid, id: u.id, remove: joined })}
                        >
                          {joined ? '移出' : '加入'}
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </Card>
          )}
        </>
      )}
      {has('projects') && (
        <Card title="项目访问权限">
          <p>限定后仅指定组的直接成员和项目管理员可访问该项目。全量数据管理也会受限。</p>
          {d.projects.length === 0 && <p>暂无项目。</p>}
          {d.projects.map((p) => (
            <label key={p.id}>
              {p.name}
              <select
                className="field"
                value={p.gid || ''}
                onChange={(e) => void run('project', { id: p.id, gid: e.target.value })}
              >
                <option value="">本机共享</option>
                {groups}
              </select>
            </label>
          ))}
        </Card>
      )}
    </>
  );
}

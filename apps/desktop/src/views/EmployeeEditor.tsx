import { useState } from 'react';
import { Check, UserRoundPlus, Trash2 } from 'lucide-react';
import { keyOf, target, type Dashboard, type Employee, type Profile } from '../lib/studio';

const roles = [
  [
    '产品经理',
    '将模糊需求整理成产品简报。先写目标用户、现状与成功指标，再按优先级拆解范围，逐条给出验收标准和待确认问题。',
  ],
  [
    '设计师',
    '从信息层级、布局、可读性、空状态、响应式交互五个角度交付具体的界面说明，给出可复用设计变量。',
  ],
  ['前端工程师', '根据现有技术栈编写前端实现方案，提供可运行的最小代码、无障碍交互说明和回归测试步骤。'],
  ['后端工程师', '设计可维护的接口和数据结构，明确权限、迁移、幂等和失败处理，附测试示例。'],
  [
    '测试工程师',
    '把需求转成测试清单。每项写明优先级、前置条件、操作和可观察的预期结果，重点覆盖异常与权限边界。',
  ],
  ['数据分析师', '核实字段和样本范围，明确统计口径与局限，按证据给出结论、可复核的计算方法和下一步。'],
  ['运营经理', '根据受众、目标和渠道制定运营日历，交付可发布的文案以及可量化的效果指标。'],
  [
    '私人秘书',
    '整理输入材料，提取行动项、负责人、时间与依赖。未明确的内容标待确认，不虚构日程或已执行事项。',
  ],
];
export default function EmployeeEditor({
  current,
  data,
  busy,
  save,
  cancel,
  remove,
  manage,
}: {
  current?: Employee;
  data: Dashboard;
  busy: boolean;
  save: (p: Profile) => void;
  cancel: () => void;
  remove: () => void;
  manage: () => void;
}) {
  const [p, set] = useState<Profile>(
    () =>
      current?.profile ?? {
        name: '',
        role: roles[0][0],
        instructions: roles[0][1],
        target: data.models[0] ? target(data.models[0]) : { provider: '', model: '', endpoint: '' },
        enabled: true,
        memory: '',
        daily: 10,
        max_tokens: 2048,
        skills: [],
      },
  );
  const active = data.models.find((m) => keyOf(m) === keyOf(p.target));
  return (
    <form
      className="st-card st-form"
      onSubmit={(e) => {
        e.preventDefault();
        save(p);
      }}
    >
      <header>
        <h2>
          <UserRoundPlus />
          {current ? '员工设置' : '创建数字员工'}
        </h2>
        <button type="button" className="ghost-btn" onClick={cancel}>
          取消
        </button>
      </header>
      {!current && (
        <div className="st-row">
          {roles.map(([role, instructions]) => (
            <button
              type="button"
              key={role}
              aria-pressed={p.role === role}
              onClick={() => set({ ...p, role, instructions })}
            >
              {role}
            </button>
          ))}
        </div>
      )}
      <div className="st-pair">
        <label>
          员工姓名
          <input
            className="field"
            required
            value={p.name}
            maxLength={40}
            placeholder="为这位员工取名"
            onChange={(e) => set({ ...p, name: e.target.value })}
          />
        </label>
        <label>
          岗位
          <input
            className="field"
            required
            value={p.role}
            maxLength={80}
            onChange={(e) => set({ ...p, role: e.target.value })}
          />
        </label>
      </div>
      <label>
        职责与交付标准
        <textarea
          className="field"
          required
          minLength={5}
          rows={4}
          maxLength={4000}
          value={p.instructions}
          onChange={(e) => set({ ...p, instructions: e.target.value })}
        />
      </label>
      <label>
        岗位备忘 · 随每次派单发送
        <textarea
          className="field"
          rows={2}
          placeholder="手动记录工作偏好与项目约定，避免填写密钥"
          maxLength={2400}
          value={p.memory}
          onChange={(e) => set({ ...p, memory: e.target.value })}
        />
      </label>
      <label>
        绑定模型
        <select
          className="field"
          aria-label="绑定模型"
          value={active ? keyOf(active) : ''}
          onChange={(e) => {
            const m = data.models.find((v) => keyOf(v) === e.target.value);
            if (m) set({ ...p, target: target(m) });
          }}
        >
          <option disabled value="">
            请选择可用模型
          </option>
          {data.models.map((m) => (
            <option key={keyOf(m)} value={keyOf(m)}>
              {m.model} · {m.name} · {m.host}
            </option>
          ))}
        </select>
      </label>
      <div className="st-pair">
        <label>
          每日派单上限
          <input
            className="field"
            type="number"
            min="1"
            max="200"
            required
            value={p.daily || ''}
            onChange={(e) => set({ ...p, daily: Number(e.target.value) })}
          />
        </label>
        <label>
          每次最大输出 Token
          <input
            className="field"
            type="number"
            min="256"
            max="8192"
            value={p.max_tokens || ''}
            required
            onChange={(e) => set({ ...p, max_tokens: Number(e.target.value) })}
          />
        </label>
      </div>
      <h3>技能指导 · 最多 4 项</h3>
      <div className="st-row">
        {Array.from(new Set([...data.skills.map((s) => s.name), ...p.skills])).map((name) => {
          const skill = data.skills.find((s) => s.name === name);
          return (
            <button
              key={name}
              type="button"
              aria-pressed={p.skills.includes(name)}
              disabled={!p.skills.includes(name) && p.skills.length >= 4}
              onClick={() =>
                set({
                  ...p,
                  skills: p.skills.includes(name)
                    ? p.skills.filter((s) => s !== name)
                    : [...p.skills, name],
                })
              }
            >
              {p.skills.includes(name) && <Check size={14} />}
              {skill?.title ?? name + ' · 不可用'}
            </button>
          );
        })}
      </div>
      <p className="st-note">
        只使用已安装、已授权且无需工具的技能指引。员工无法操作文件或命令行。删除员工会同时删除其派单记录。
      </p>
      <footer>
        {current && (
          <button type="button" className="ghost-btn text-danger" onClick={remove} disabled={busy}>
            <Trash2 size={14} />
            删除
          </button>
        )}
        <label className="st-check">
          <input
            type="checkbox"
            checked={p.enabled}
            onChange={(e) => set({ ...p, enabled: e.target.checked })}
          />
          启用员工
        </label>
        {!active && (
          <button className="ghost-btn" type="button" onClick={manage}>
            去模型中心
          </button>
        )}
        <button
          className="primary-btn"
          type="submit"
          disabled={busy || (p.enabled && !active) || !p.name.trim() || p.instructions.trim().length < 5}
        >
          {current ? '保存设置' : '创建员工'}
        </button>
      </footer>
    </form>
  );
}

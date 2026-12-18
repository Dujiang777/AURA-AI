import { ArrowLeft, Check, CircleDot } from 'lucide-react';
import { PHASES, type ModuleInfo } from '../lib/nav';

export default function PlannedView({ module, onBack }: { module: ModuleInfo; onBack: () => void }) {
  const Icon = module.icon;
  return (
    <div className="mx-auto w-full max-w-[860px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-8">
        <div className="flex items-start gap-4">
          <div
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Icon size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[24px] font-semibold tracking-tight text-ink">{module.title}</h1>
              <span
                className="mono rounded-full px-2.5 py-1 text-[10px] tracking-[0.06em]"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                规划中 · 未实现
              </span>
            </div>
            <div className="mt-1.5 text-[12.5px] text-muted">{module.tagline}</div>
            <p className="mt-4 max-w-[620px] text-[13.5px] leading-[1.85] text-muted">{module.intro}</p>
          </div>
        </div>

        <div className="mt-7 border-t border-line pt-6">
          <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">PLANNED CAPABILITIES</div>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {module.capabilities.map((c) => (
              <li key={c} className="flex items-start gap-2.5 rounded-xl border border-line bg-panel px-3.5 py-3 text-[12.5px] leading-relaxed text-ink">
                <CircleDot size={13} className="mt-[3px] shrink-0" style={{ color: 'var(--accent)' }} />
                <span>{c}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-7 border-t border-line pt-6">
          <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">DELIVERY RAIL</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {PHASES.map((p) => {
              const done = p.status === 'done';
              const current = p.name === module.phase;
              return (
                <div
                  key={p.code}
                  className="rounded-xl border px-3 py-2.5"
                  style={{
                    borderColor: current
                      ? 'color-mix(in srgb, var(--accent) 52%, var(--line))'
                      : done
                        ? 'color-mix(in srgb, var(--ok) 34%, var(--line))'
                        : 'var(--line)',
                    background: current ? 'var(--accent-soft)' : 'var(--panel)',
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="mono text-[10px] font-semibold tracking-[0.06em]"
                      style={{ color: current ? 'var(--accent)' : done ? 'var(--ok)' : 'var(--faint)' }}
                    >
                      {p.code}
                    </span>
                    {done && <Check size={11} strokeWidth={2.6} style={{ color: 'var(--ok)' }} />}
                    {current && <span className="ml-auto h-1.5 w-1.5 rounded-full grad-bar" aria-hidden="true" />}
                  </div>
                  <div className="mt-1 truncate text-[12px] font-medium text-ink" title={p.title}>
                    {p.title}
                  </div>
                  <div className="mono mt-0.5 text-[9px] tracking-[0.06em]" style={{ color: current ? 'var(--accent)' : 'var(--faint)' }}>
                    {done ? '已交付' : current ? '本模块' : '待开始'}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
            本模块建立在阶段一已交付的本地服务、令牌鉴权、SQLite 数据模型与路径沙箱之上；权限校验与审批拦截全部在后端强制执行，前端只负责呈现与发起请求。
          </p>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-line pt-6">
          <button type="button" className="ghost-btn" onClick={onBack}>
            <ArrowLeft size={13} />
            返回启动台
          </button>
          <span className="text-[11.5px] leading-relaxed text-faint">
            本模块尚未实现，不在已交付的阶段一～六范围内（阶段六已完成 sidecar / 启动向导 / CI / 安装包编排脚本）。
            当前版本不会展示任何伪造的数据或按钮。
          </span>
        </div>
      </div>
    </div>
  );
}

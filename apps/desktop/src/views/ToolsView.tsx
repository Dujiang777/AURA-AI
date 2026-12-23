/**
 * 工具中心（阶段四）：工具目录、风险策略、待审批单、调用审计。
 * 所有执行仍经后端 Tool Gateway；本页只做展示与审批决策。
 */
import { FilterBox, SectionTabs } from '../components/SectionTabs';
import ModuleHeader from '../components/ModuleHeader';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  SearchX,
  ArrowLeft,
  Check,
  Clock,
  FileText,
  FolderOpen,
  FolderPlus,
  FilePenLine,
  FileX2,
  Terminal,
  Globe2,
  Plug,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  Shield,
  Wrench,
  X,
} from 'lucide-react';
import { decideToolApproval, fetchToolApprovals, fetchToolCatalog, fetchToolCalls } from '../lib/api';
import type { ToolApprovalRecord, ToolCallRecord, ToolCatalog } from '../lib/types';
import { RISK_LABELS } from '../lib/types';

const TOOL_ICONS: Record<string, typeof Wrench> = {
  list_dir: FolderOpen,
  read_file: FileText,
  write_file: FilePenLine,
  make_dir: FolderPlus,
  delete_file: FileX2,
  run_command: Terminal,
  http_fetch: Globe2,
  mcp_call: Plug,
};
const RISK_TONE: Record<string, string> = {
  low: 'var(--ok)',
  medium: 'var(--warn)',
  high: 'var(--danger)',
};

function riskBg(risk: string) {
  if (risk === 'high') return 'var(--danger-soft)';
  if (risk === 'medium') return 'color-mix(in srgb, var(--warn) 16%, transparent)';
  return 'var(--ok-soft)';
}

function fmtClock(ts: number) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function statusTone(status: string): string {
  if (status === 'done' || status === 'approved') return 'var(--ok)';
  if (status === 'failed' || status === 'rejected' || status === 'denied') return 'var(--danger)';
  if (status === 'pending' || status === 'running') return 'var(--warn)';
  return 'var(--muted)';
}

export default function ToolsView({ onBack, approvalTask }: { onBack: () => void; approvalTask:string }) {
  const [catalog, setCatalog] = useState<ToolCatalog | null>(null);
  const [calls, setCalls] = useState<ToolCallRecord[]>([]);
  const [approvals, setApprovals] = useState<ToolApprovalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('');
  const [risk, setRisk] = useState('');
  const visibleTools =
    catalog?.tools.filter(
      (t) =>
        (!risk || t.risk === risk) &&
        [t.name, t.permission, t.description, ...t.parameters]
          .join(' ')
          .toLowerCase()
          .includes(filter.trim().toLowerCase()),
    ) ?? [];
  const [scope,setScope] = useState(approvalTask);
  const [tab, setTab] = useState<'catalog' | 'approvals' | 'calls'>(scope ? 'approvals' : 'catalog');

  const refresh = useCallback(async () => {
    setError('');
    try {
      const [cat, callRes, appRes] = await Promise.all([
        fetchToolCatalog(),
        fetchToolCalls(40),
        fetchToolApprovals(undefined,scope),
      ]);
      setCatalog(cat);
      setCalls(callRes.items);
      setApprovals(appRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载工具中心失败');
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const pending = useMemo(() => approvals.filter((a) => a.status === 'pending'), [approvals]);

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    if (busyId) return;
    setBusyId(id);
    setNotice('');
    try {
      const res = await decideToolApproval(id, decision);
      setNotice(
        decision === 'approve'
          ? res.resumed_execution
            ? '已批准，执行已从断点继续'
            : '已批准'
          : '已拒绝该工具调用',
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '决策失败');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1080px] px-7 pb-14 pt-3">
      <div className="fade-up flex flex-col gap-4">
        {/* 头部 */}
        <div className="glass rounded-[24px] p-6">
          <ModuleHeader
            icon={Wrench}
            title="工具中心"
            badge={pending.length > 0 ? `${pending.length} 个待审批` : undefined}
            description="管理工具、审批和调用记录。高风险操作须由你批准。"
          >
            <button type="button" className="ghost-btn h-8 shrink-0" onClick={onBack}>
              <ArrowLeft size={13} />
              返回
            </button>
            <button type="button" className="ghost-btn h-8" onClick={() => void refresh()} disabled={loading}>
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              刷新
            </button>
          </ModuleHeader>

          {error && (
            <div
              className="mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-[12px]"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}
          {notice && (
            <div
              className="mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-[12px]"
              style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
            >
              <Check size={13} className="mt-0.5 shrink-0" />
              {notice}
            </div>
          )}

          {/* 护栏摘要 */}
          {catalog && (
            <div className="tool-policy">
              <div className="risk-overview" role="group" aria-label="按风险筛选工具">
                {Object.entries(RISK_LABELS).map(([level, label]) => {
                  const count = catalog.tools.filter((t) => t.risk === level).length;
                  const active = tab === 'catalog' && risk === level;
                  const Icon = level === 'low' ? ShieldCheck : level === 'medium' ? Shield : ShieldAlert;
                  return (
                    <button
                      type="button"
                      key={level}
                      aria-pressed={active}
                      style={{ '--risk': RISK_TONE[level] } as React.CSSProperties}
                      onClick={() => {
                        setRisk(active ? '' : level);
                        setTab('catalog');
                      }}
                    >
                      <span>
                        <Icon size={16} />
                        {label}
                      </span>
                      <strong>{count}</strong>
                      <i aria-hidden="true">
                        <i style={{ width: (count * 100) / (catalog.tools.length || 1) + '%' }} />
                      </i>
                    </button>
                  );
                })}
              </div>
              <details>
                <summary>
                  <Shield size={14} /> 高风险操作需审批 · {catalog.approval_ttl_minutes} 分钟过期
                  <span>沙箱与策略</span>
                  <ChevronRight size={14} />
                </summary>
                <div>
                  工作区沙箱 <code>{catalog.workspace_root}</code>
                </div>
                <div>
                  单文件上限 {catalog.max_file_size_mb} MB · 写前自动备份 · 无 shell · 默认拒绝未知命令
                </div>
              </details>
            </div>
          )}

          <SectionTabs
            label="工具视图"
            value={tab}
            onChange={setTab}
            options={
              [
                ['catalog', '工具目录', catalog?.tools.length],
                ['approvals', '审批单', pending.length],
                ['calls', '调用审计'],
              ] as const
            }
          />
        </div>
        {tab === 'catalog' && catalog && (
          <div className="tool-list">
            <div className="table-tools">
              <FilterBox label="搜索工具、说明或参数" value={filter} onChange={setFilter} />
              <select
                className="field"
                aria-label="筛选风险级别"
                value={risk}
                onChange={(e) => setRisk(e.target.value)}
              >
                <option value="">全部风险级别</option>
                {Object.entries(RISK_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="tool-table">
              <div className="tool-row table-columns">
                <span>已注册工具</span>
                <span>用途</span>
                <span>所需权限</span>
                <span>风险级别</span>
              </div>
              {visibleTools.map((t) => {
                const Icon = TOOL_ICONS[t.name] ?? Wrench;
                return (
                  <details key={t.name}>
                    <summary className="tool-row">
                      <strong>
                        <ChevronRight size={14} />
                        <Icon size={15} />
                        {t.name}
                      </strong>
                      <span>{t.description}</span>
                      <code>{t.permission}</code>
                      <span>
                        <b style={{ background: riskBg(t.risk), color: RISK_TONE[t.risk] || 'var(--muted)' }}>
                          {RISK_LABELS[t.risk] ?? t.risk}
                        </b>
                      </span>
                    </summary>
                    <div className="tool-parameters">
                      <span>参数</span>
                      {t.parameters.length
                        ? t.parameters.map((p, i) => (
                            <code key={i} className="chip">
                              {p}
                            </code>
                          ))
                        : '无需参数'}
                    </div>
                  </details>
                );
              })}
              {!visibleTools.length && (
                <p className="no-results">
                  <SearchX size={17} />
                  没有匹配的工具
                </p>
              )}
            </div>
            <div className="mono mt-6 mb-3 text-[9.5px] tracking-[0.2em] text-faint">权限类别</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {catalog.permissions.map((p, i) => {
                const ready = p.status === 'ready';
                return (
                  <div
                    key={p.key || `perm-${i}`}
                    className="rounded-xl border border-line bg-panel px-3 py-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <Shield size={12} style={{ color: ready ? 'var(--ok)' : 'var(--muted)' }} />
                      <span className="text-[12px] text-ink">{p.title}</span>
                      <span
                        className="mono ml-auto rounded-full px-1.5 py-0.5 text-[9px]"
                        style={{
                          background: ready ? 'var(--ok-soft)' : 'var(--panel-strong)',
                          color: ready ? 'var(--ok)' : 'var(--faint)',
                        }}
                      >
                        {ready ? '可用' : '规划中'}
                      </span>
                    </div>
                    <div className="mt-1 text-[10.5px] text-muted">
                      {ready ? p.tools.join(' · ') : p.note}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mono mt-6 mb-3 text-[9.5px] tracking-[0.2em] text-faint">命令策略摘要</div>
            <div className="overflow-hidden rounded-xl border border-line">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-line bg-panel-strong text-left text-faint">
                    <th className="px-3 py-2 font-medium">命令</th>
                    <th className="px-3 py-2 font-medium">决策</th>
                    <th className="px-3 py-2 font-medium">风险</th>
                    <th className="px-3 py-2 font-medium">说明</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.command_policy.slice(0, 18).map((row) => (
                    <tr
                      key={`${row.executable}-${row.decision}`}
                      className="border-b border-line last:border-0"
                    >
                      <td className="mono px-3 py-1.5 text-ink">{row.executable}</td>
                      <td
                        className="px-3 py-1.5"
                        style={{ color: row.decision === 'deny' ? 'var(--danger)' : 'var(--ok)' }}
                      >
                        {row.decision === 'deny' ? '拒绝' : '允许'}
                      </td>
                      <td className="px-3 py-1.5 text-muted">{RISK_LABELS[row.risk] ?? row.risk}</td>
                      <td className="px-3 py-1.5 text-muted">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[10.5px] text-faint">
              未列出的命令默认拒绝。管道 / 重定向 /
              命令替换等元字符在解析阶段直接拒绝；子进程环境变量白名单透传。
            </p>
          </div>
        )}

        {/* 审批单 */}
        {tab === 'approvals' && (
          <div className="glass rounded-[22px] p-5">
            <div className="mono mb-3 text-[9.5px] tracking-[0.2em] text-faint">工具级审批</div>
            {scope && <div className="mb-3 flex items-center justify-between text-xs text-muted">
              仅显示所选任务<button className="ghost-btn" onClick={() => setScope('')}>查看全部审批单</button>
            </div>}
            {approvals.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-[12px] text-faint">
                暂无审批单。高风险工具（如删除文件、危险命令）触发时会出现在这里。
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {approvals.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-2xl border px-3.5 py-3"
                    style={{
                      borderColor:
                        a.status === 'pending'
                          ? 'color-mix(in srgb, var(--warn) 36%, var(--line))'
                          : 'var(--line)',
                      background: 'var(--panel)',
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                        style={{
                          background: riskBg(a.risk_level),
                          color: RISK_TONE[a.risk_level] || 'var(--muted)',
                        }}
                      >
                        {RISK_LABELS[a.risk_level] ?? a.risk_level}
                      </span>
                      <span className="mono text-[11px] text-ink">{a.action}</span>
                      <span className="truncate text-[11.5px] text-muted" title={a.target}>
                        {a.target}
                      </span>
                      <span
                        className="mono ml-auto rounded-full px-2 py-0.5 text-[9.5px]"
                        style={{ background: 'var(--panel-strong)', color: statusTone(a.status) }}
                      >
                        {a.status === 'pending'
                          ? '待审批'
                          : a.status === 'approved'
                            ? '已批准'
                            : a.status === 'rejected'
                              ? '已拒绝'
                              : '已过期'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-muted">{a.reason}</p>
                    {a.status === 'pending' ? (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="mono flex items-center gap-1 text-[10px] text-faint">
                          <Clock size={11} />
                          {Math.max(0, Math.ceil((a.expires_at - Date.now()) / 60000))} 分钟后过期
                        </span>
                        <div className="ml-auto flex gap-1.5">
                          <button
                            type="button"
                            className="primary-btn h-8 px-3 text-[11.5px]"
                            disabled={busyId === a.id}
                            onClick={() => void decide(a.id, 'approve')}
                          >
                            <Check size={12} />
                            批准执行
                          </button>
                          <button
                            type="button"
                            className="ghost-btn h-8 px-3 text-[11.5px]"
                            style={{
                              color: 'var(--danger)',
                              borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
                            }}
                            disabled={busyId === a.id}
                            onClick={() => void decide(a.id, 'reject')}
                          >
                            <X size={12} />
                            拒绝
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mono mt-1.5 text-[10px] text-faint">
                        {a.decided_by ? `决策人 ${a.decided_by}` : ''}
                        {a.decision_note ? ` · ${a.decision_note}` : ''}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 调用审计 */}
        {tab === 'calls' && (
          <div className="glass rounded-[22px] p-5">
            <div className="mono mb-3 text-[9.5px] tracking-[0.2em] text-faint">调用审计</div>
            {calls.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-[12px] text-faint">
                暂无工具调用记录。
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {calls.map((c) => (
                  <div key={c.id} className="rounded-xl border border-line bg-panel px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mono text-[11px] text-ink">{c.tool_name}</span>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[9.5px]"
                        style={{
                          background: riskBg(c.risk_level),
                          color: RISK_TONE[c.risk_level] || 'var(--muted)',
                        }}
                      >
                        {RISK_LABELS[c.risk_level] ?? c.risk_level}
                      </span>
                      <span className="mono text-[9.5px]" style={{ color: statusTone(c.status) }}>
                        {c.status}
                      </span>
                      <span className="mono ml-auto text-[9.5px] text-faint">
                        {fmtClock(c.created_at)}
                        {c.duration_ms ? ` · ${c.duration_ms}ms` : ''}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[10.5px] text-muted" title={JSON.stringify(c.args)}>
                      {JSON.stringify(c.args)}
                    </div>
                    {c.error && (
                      <div className="mt-1 text-[10.5px]" style={{ color: 'var(--danger)' }}>
                        {c.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 诚实标注 */}
        <div className="glass rounded-[18px] px-5 py-4">
          <div className="flex items-start gap-2.5">
            <FileText size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--muted)' }} />
            <div className="text-[11.5px] leading-relaxed text-muted">
              <span className="text-ink">当前已落地：</span>
              文件读写（路径沙箱 / 写前备份 / 删除需审批）、白名单终端命令（无 shell）、受限网络读取（
              <span className="mono text-[10.5px]">http_fetch</span>
              ：仅公网 80/443 只读，拒绝内网 / 回环 / 保留地址，逐跳校验跳转，返回内容标记为不可信外部数据）。
              MCP 外部工具已接入（在「MCP 管理」添加并测试连接后，经 mcp_call
              调用：高风险、每次审批、结果标记为不可信外部数据）；浏览器操作仍为规划中，网关会明确拒绝而不是假装可用。
              <span className="text-ink"> 方案批准后</span>
              的步骤会经执行器翻译为工具调用；高风险步骤再次进入本页审批。
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

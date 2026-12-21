import { useState } from 'react';
import { ArrowLeft, Database, Gauge, HardDrive, KeyRound, Lock, MonitorSmartphone, Rocket, ServerCog, ShieldCheck, Timer, Users } from 'lucide-react';
import FirstRunWizard from '../components/FirstRunWizard';
import type { SystemStatus } from '../lib/types';

interface Props {
  status: SystemStatus | null;
  onBack: () => void;
  onGoModels?: () => void;
}

export default function SettingsView({ status, onBack, onGoModels }: Props) {
  const [wizardOpen, setWizardOpen] = useState(false);
  return (
    <div className="mx-auto w-full max-w-[860px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-8">
        <div className="flex items-start gap-4">
          <div
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <ServerCog size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[24px] font-semibold tracking-tight text-ink">系统设置</h1>
              <span
                className="mono rounded-full px-2.5 py-1 text-[10px] tracking-[0.06em]"
                style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
              >
                双模式 + 工具网关 + 任务执行中心 · 护栏生效中
              </span>
            </div>
            <div className="mt-1.5 text-[12.5px] text-muted">本地服务边界 · 凭据库 · 讨论室护栏 · 数据目录</div>
            <p className="mt-4 max-w-[620px] text-[13.5px] leading-[1.85] text-muted">
              以下配置由后端在启动时校验并强制执行，前端只能读取结果，不能修改或绕过。模型服务与 API Key 在「模型中心」管理；讨论室的轮数、席位、Token 预算与超时上限在任务发起时按此护栏校验，其余偏好设置将在后续阶段随对应模块开放。
            </p>
          </div>
        </div>

        <div className="mt-7 border-t border-line pt-6">
          <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">SECURITY BASELINE</div>
          {status ? (
            <div className="grid gap-2.5 sm:grid-cols-2">
              <SettingRow icon={Lock} label="访问鉴权" value={`${status.security.auth === 'bearer' ? 'Bearer 令牌（32 字节随机）' : status.security.auth}`} />
              <SettingRow icon={ShieldCheck} label="监听地址" value={`${status.security.bind}:${status.security.port}（仅回环）`} mono />
              <SettingRow icon={ServerCog} label="CORS 白名单" value={status.security.cors_origins.join('  ·  ')} mono />
              <SettingRow icon={ShieldCheck} label="请求体限制" value={`仅接受 application/json · 文件上限 ${status.security.max_file_size_mb} MB`} />
              <SettingRow
                icon={KeyRound}
                label="系统凭据库"
                value={
                  status.credentials
                    ? `${status.credentials.backend} · ${status.credentials.available ? '可用' : '不可用'}（服务名 ${status.credentials.service}）`
                    : '未知'
                }
                mono
              />
              <SettingRow icon={HardDrive} label="数据目录" value={status.paths.data_dir} mono />
              <SettingRow icon={Database} label="SQLite 数据库" value={`${status.paths.db} · ${status.database.ok ? `完整性校验通过 · ${Object.keys(status.database.tables).length} 张表` : '校验失败'}`} mono />
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">
              本地服务未连接，暂时无法读取安全配置。
            </div>
          )}
        </div>

        {status?.discussion && (
          <div className="mt-7 border-t border-line pt-6">
            <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">DISCUSSION GUARDRAILS</div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <SettingRow icon={Users} label="讨论轮数" value={`默认 ${status.discussion.default_rounds} 轮 · 硬上限 ${status.discussion.max_rounds} 轮`} />
              <SettingRow icon={Users} label="每轮席位" value={`最多 ${status.discussion.max_seats} 席（候选：研究员 / 策划师 / 分析师 / 审核员）`} />
              <SettingRow icon={Gauge} label="Token 预算" value={`默认 ${status.discussion.token_budget} tokens · 超出即停止模型调用并降级`} />
              <SettingRow icon={Timer} label="讨论超时" value={`默认 ${status.discussion.timeout_seconds} 秒 · 到时强制收敛`} />
              <SettingRow icon={ShieldCheck} label="审批门" value="方案必须由本机用户明确批准；Agent 输出无法自我批准" />
              <SettingRow icon={ShieldCheck} label="注入防护" value="方案 JSON 逐字段清洗，approved / status 等字段一律忽略" />
            </div>
          </div>
        )}

        {status?.debate && (
          <div className="mt-7 border-t border-line pt-6">
            <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">MULTI-MODEL DEBATE · 多模型讨论护栏</div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <SettingRow icon={Users} label="参与模型" value={`最多 ${status.debate.max_participants} 个模型 · 可跨供应商自由组合，至少 1 个即可运行`} />
              <SettingRow icon={Gauge} label="讨论轮数" value={`默认 ${status.debate.default_rounds} 轮 · 硬上限 ${status.debate.max_rounds} 轮`} />
              <SettingRow icon={Gauge} label="Token 预算" value={`默认 ${status.debate.token_budget} tokens · 触发后停止新调用并产出降级结论`} />
              <SettingRow icon={Timer} label="超时 / 费用预算" value={`默认 ${status.debate.timeout_seconds} 秒 · 费用上限 ${status.debate.cost_budget > 0 ? status.debate.cost_budget : '不限制（0）'}`} />
              <SettingRow icon={ShieldCheck} label="模型间共享控制" value="模型只收到目标与公开方案 / 意见；不共享 API Key、系统配置、历史对话与文件" />
              <SettingRow icon={ShieldCheck} label="输出白名单校验" value="意见 / 修改 / 结论逐字段归一化，审批、权限、工具调用等控制字段一律丢弃" />
            </div>
          </div>
        )}

        <div className="mt-7 border-t border-line pt-6">
          <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">TOOL GATEWAY · 工具执行护栏</div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <SettingRow icon={ShieldCheck} label="路径沙箱" value="文件工具只允许工作区相对路径；穿越 / 盘符 / UNC / 符号链接一律拒绝" />
            <SettingRow icon={ShieldCheck} label="终端策略" value="无 shell 解释；默认拒绝未知命令；管道 / 重定向 / 命令替换直接拒绝" />
            <SettingRow icon={ShieldCheck} label="高风险审批" value="删除文件、危险命令等一律挂起审批单，15 分钟过期、一次性消费" />
            <SettingRow icon={ShieldCheck} label="结果脱敏" value="输出截断并抹除密钥样式字符串，全部写入 tool_calls 审计" />
            <SettingRow icon={ShieldCheck} label="环境变量" value="子进程只透传白名单变量，清空 PYTHONPATH / NODE_OPTIONS / 令牌" />
            <SettingRow icon={ShieldCheck} label="诚实标注" value="浏览器操作 / MCP 未实现即拒绝，不伪装成可用能力；受限网络读取仅公网只读" />
          </div>
        </div>

        <div className="mt-7 border-t border-line pt-6">
          <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">首次启动 · 环境检测</div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <SettingRow icon={MonitorSmartphone} label="WebView2 / 环境体检" value="向导内只读检测运行时、数据目录、回环监听与凭据库" />
            <SettingRow icon={Rocket} label="启动向导" value="欢迎 → 环境检查 → 配置模型 → 完成，随时可重跑" />
          </div>
          <button type="button" className="ghost-btn mt-3 inline-flex items-center gap-1.5" onClick={() => setWizardOpen(true)}>
            <Rocket size={13} />
            重新运行启动向导
          </button>
        </div>

        <div className="mt-7 border-t border-line pt-6">
          <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">COMING NEXT</div>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {['浏览器操作：导航 / 截图 / 表单填写（规划中）', 'MCP 外部工具接入（规划中）', '工作流状态图可视化与检查点回放（规划中）', 'NSIS / MSI 安装包编译（需 Rust/MSVC 环境，构建脚本已就绪）'].map((t) => (
              <li key={t} className="rounded-xl border border-line bg-panel px-3.5 py-3 text-[12.5px] text-muted">
                {t}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
            数据备份 / 导出 / 清除与用户偏好记忆已交付，在左侧「知识库」；任务树与执行进度在「任务历史」；PyInstaller sidecar 打包已验证。
          </p>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-line pt-6">
          <button type="button" className="ghost-btn" onClick={onBack}>
            <ArrowLeft size={13} />
            返回启动台
          </button>
          <span className="text-[11.5px] leading-relaxed text-faint">
            主题切换在右上角，立即生效并记住你的选择。
          </span>
        </div>
      </div>
      {wizardOpen && (
        <FirstRunWizard
          onClose={() => setWizardOpen(false)}
          onGoModels={() => {
            setWizardOpen(false);
            onGoModels?.();
          }}
        />
      )}
    </div>
  );
}

function SettingRow({
  icon: Icon,
  label,
  value,
  mono,
}: {
  icon: typeof Lock;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="rounded-xl border border-line bg-panel px-3.5 py-3">
      <div className="flex items-center gap-2 text-[11px] text-faint">
        <Icon size={12} />
        <span>{label}</span>
      </div>
      <div className={`mt-1.5 break-all text-[12.5px] leading-relaxed text-ink ${mono ? 'mono text-[11.5px]' : ''}`}>{value}</div>
    </div>
  );
}

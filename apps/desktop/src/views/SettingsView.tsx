import { SectionTabs } from '../components/SectionTabs';
import { ModuleArt } from '../components/ModuleArt';
import ModuleHeader from '../components/ModuleHeader';
import { useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Database,
  Gauge,
  HardDrive,
  KeyRound,
  Lock,
  MonitorSmartphone,
  Rocket,
  RefreshCw,
  ServerCog,
  ShieldCheck,
  Timer,
  Users,
} from 'lucide-react';
import FirstRunWizard from '../components/FirstRunWizard';
import type { SystemStatus } from '../lib/types';

interface Props {
  status: SystemStatus | null;
  latencyMs: number | null;
  loading: boolean;
  onRefresh: () => void;
  onBack: () => void;
  onGoModels?: () => void;
}

export default function SettingsView({ status, loading, latencyMs, onRefresh, onBack, onGoModels }: Props) {
  const [tab, setTab] = useState<'local' | 'limits' | 'tools' | 'info'>('local');
  const [wizardOpen, setWizardOpen] = useState(false);
  return (
    <div className="mx-auto w-full max-w-[1080px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-8">
        <ModuleHeader
          icon={ServerCog}
          title="系统设置"
          badge="只读"
          description="检查本地服务和运行策略。模型与密钥在模型中心管理。"
        >
          <button type="button" className="ghost-btn" onClick={onBack}>
            <ArrowLeft size={14} />
            返回启动台
          </button>
          <button type="button" className="primary-btn" onClick={() => setWizardOpen(true)}>
            <Rocket size={14} />
            重新运行启动向导
          </button>
        </ModuleHeader>
        <section className="module-scene service-map">
          <div className="scene-label">
            <i data-online={!!status} />
            {status ? '本地服务在线' : loading ? '正在检测本地服务' : '本地服务离线'}
            {status && <span className="scene-chip">v{status.app.version}</span>}
            <button type="button" disabled={loading} onClick={onRefresh}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              重新检测
            </button>
          </div>
          <div className="scene-foot">
            <span>
              <Activity size={14} />
              上次检测耗时 {latencyMs === null ? '—' : latencyMs + ' ms'}
            </span>
            <span>
              <Database size={14} />
              数据库{!status ? '未知' : status.database.ok ? '正常' : '校验失败'}
            </span>
            <span>
              <KeyRound size={14} />
              凭据库{!status?.credentials ? '未知' : status.credentials.available ? '可用' : '不可用'}
            </span>
          </div>
          <ModuleArt scene="service" />
        </section>
        <SectionTabs
          label="系统设置分类"
          options={
            [
              ['local', '本地服务'],
              ['limits', '讨论限制'],
              ['tools', '工具策略'],
              ['info', '环境与版本'],
            ] as const
          }
          value={tab}
          onChange={setTab}
        />

        <div className="config-section" hidden={tab !== 'local'}>
          <h2>本地服务与凭据</h2>
          {status ? (
            <div className="grid gap-2.5 sm:grid-cols-2">
              <SettingRow
                icon={Lock}
                label="访问鉴权"
                value={`${status.security.auth === 'bearer' ? 'Bearer 令牌（32 字节随机）' : status.security.auth}`}
              />
              <SettingRow
                icon={ShieldCheck}
                label="监听地址"
                value={`${status.security.bind}:${status.security.port}（仅回环）`}
                mono
              />
              <SettingRow
                icon={ServerCog}
                label="CORS 白名单"
                value={status.security.cors_origins.join('  ·  ')}
                mono
              />
              <SettingRow
                icon={ShieldCheck}
                label="请求体限制"
                value={`仅接受 application/json · 文件上限 ${status.security.max_file_size_mb} MB`}
              />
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
              <SettingRow
                icon={Database}
                label="SQLite 数据库"
                value={`${status.paths.db} · ${status.database.ok ? `完整性校验通过 · ${Object.keys(status.database.tables).length} 张表` : '校验失败'}`}
                mono
              />
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">
              本地服务未连接，暂时无法读取安全配置。
            </div>
          )}
        </div>

        {status?.discussion && (
          <div className="config-section" hidden={tab !== 'limits'}>
            <h2>智能体讨论限制</h2>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <SettingRow
                icon={Users}
                label="讨论轮数"
                value={`默认 ${status.discussion.default_rounds} 轮 · 硬上限 ${status.discussion.max_rounds} 轮`}
              />
              <SettingRow
                icon={Users}
                label="每轮席位"
                value={`最多 ${status.discussion.max_seats} 席（候选：研究员 / 策划师 / 分析师 / 审核员）`}
              />
              <SettingRow
                icon={Gauge}
                label="Token 预算"
                value={`默认 ${status.discussion.token_budget} tokens · 超出即停止模型调用并降级`}
              />
              <SettingRow
                icon={Timer}
                label="讨论超时"
                value={`默认 ${status.discussion.timeout_seconds} 秒 · 到时强制收敛`}
              />
              <SettingRow
                icon={ShieldCheck}
                label="审批门"
                value="方案必须由本机用户明确批准；Agent 输出无法自我批准"
              />
              <SettingRow
                icon={ShieldCheck}
                label="注入防护"
                value="方案 JSON 逐字段清洗，approved / status 等字段一律忽略"
              />
            </div>
          </div>
        )}

        {status?.debate && (
          <div className="config-section" hidden={tab !== 'limits'}>
            <h2>多模型讨论限制</h2>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <SettingRow
                icon={Users}
                label="参与模型"
                value={`最多 ${status.debate.max_participants} 个模型 · 可跨供应商自由组合，至少 1 个即可运行`}
              />
              <SettingRow
                icon={Gauge}
                label="讨论轮数"
                value={`默认 ${status.debate.default_rounds} 轮 · 硬上限 ${status.debate.max_rounds} 轮`}
              />
              <SettingRow
                icon={Gauge}
                label="Token 预算"
                value={`默认 ${status.debate.token_budget} tokens · 触发后停止新调用并产出降级结论`}
              />
              <SettingRow
                icon={Timer}
                label="超时 / 费用预算"
                value={`默认 ${status.debate.timeout_seconds} 秒 · 费用上限 ${status.debate.cost_budget > 0 ? status.debate.cost_budget : '不限制（0）'}`}
              />
              <SettingRow
                icon={ShieldCheck}
                label="模型间共享控制"
                value="模型只收到目标与公开方案 / 意见；不共享 API Key、系统配置、历史对话与文件"
              />
              <SettingRow
                icon={ShieldCheck}
                label="输出白名单校验"
                value="意见 / 修改 / 结论逐字段归一化，审批、权限、工具调用等控制字段一律丢弃"
              />
            </div>
          </div>
        )}

        <div className="config-section" hidden={tab !== 'tools'}>
          <h2>工具网关与执行策略</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <SettingRow
              icon={ShieldCheck}
              label="路径沙箱"
              value="文件工具只允许工作区相对路径；穿越 / 盘符 / UNC / 符号链接一律拒绝"
            />
            <SettingRow
              icon={ShieldCheck}
              label="终端策略"
              value="无 shell 解释；默认拒绝未知命令；管道 / 重定向 / 命令替换直接拒绝"
            />
            <SettingRow
              icon={ShieldCheck}
              label="高风险审批"
              value="删除文件、危险命令等一律挂起审批单，15 分钟过期、一次性消费"
            />
            <SettingRow
              icon={ShieldCheck}
              label="结果脱敏"
              value="输出截断并抹除密钥样式字符串，全部写入 tool_calls 审计"
            />
            <SettingRow
              icon={ShieldCheck}
              label="环境变量"
              value="子进程只透传白名单变量，清空 PYTHONPATH / NODE_OPTIONS / 令牌"
            />
            <SettingRow
              icon={ShieldCheck}
              label="诚实标注"
              value="浏览器操作未实现即拒绝；MCP 工具经审批调用且结果标为不可信；受限网络读取仅公网只读"
            />
          </div>
        </div>

        <div className="config-section" hidden={tab !== 'info'}>
          <h2>运行环境</h2>
          {status ? (
            <div className="grid">
              <SettingRow icon={ServerCog} label="AURA AI 版本" value={status.app.version} mono />
              <SettingRow
                icon={MonitorSmartphone}
                label="操作系统"
                value={[status.platform.os, status.platform.release].join(' ')}
              />
              <SettingRow icon={Gauge} label="Python 版本" value={status.platform.python} mono />
              <SettingRow icon={HardDrive} label="工作目录" value={status.paths.workspace} mono />
            </div>
          ) : (
            <p className="no-results">连接本地服务后可查看运行环境。</p>
          )}
        </div>

        <div className="config-section" hidden={tab !== 'info'}>
          <h2>首次启动与环境检测</h2>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <SettingRow
              icon={MonitorSmartphone}
              label="WebView2 / 环境体检"
              value="向导内只读检测运行时、数据目录、回环监听与凭据库"
            />
            <SettingRow
              icon={Rocket}
              label="启动向导"
              value="欢迎 → 环境检查 → 配置模型 → 完成，随时可重跑"
            />
          </div>
        </div>

        <div className="config-section" hidden={tab !== 'info'}>
          <details>
            <summary className="cursor-pointer text-[13px] text-muted">开发计划</summary>
            <ul className="grid gap-2.5 sm:grid-cols-2">
              {[
                '浏览器操作：导航 / 截图 / 表单填写（规划中）',
                '工作流状态图可视化与检查点回放（规划中）',
                'NSIS / MSI 安装包编译（需 Rust/MSVC 环境，构建脚本已就绪）',
              ].map((t) => (
                <li
                  key={t}
                  className="rounded-xl border border-line bg-panel px-3.5 py-3 text-[12.5px] text-muted"
                >
                  {t}
                </li>
              ))}
            </ul>
          </details>
          <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
            数据备份、导出和偏好记忆在「知识库」中管理。前往「任务历史」可查看执行进度。
          </p>
        </div>

        {tab === 'limits' && !status?.discussion && !status?.debate && (
          <p className="no-results">连接本地服务后可查看限制。</p>
        )}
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
    <div className="setting-entry">
      <div className="flex items-center gap-2 text-[11px] text-faint">
        <Icon size={16} />
        <span>{label}</span>
      </div>
      <div
        className={`mt-1.5 break-all text-[12.5px] leading-relaxed text-ink ${mono ? 'mono text-[11.5px]' : ''}`}
      >
        {value}
      </div>
    </div>
  );
}

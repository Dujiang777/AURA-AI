/**
 * 首次启动向导（阶段六）：欢迎 → 环境检查 → 模型配置引导 → 完成。
 * 完成标记写 localStorage（aura.wizard.done）；设置页可重新打开。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { LogoMark } from './Logo';
import { ThemeGrid, ThemeMotion } from './Themes';
import { ArrowLeft, ArrowRight, Check, ExternalLink, Loader2, ShieldCheck, X, MessagesSquare, Network, Wrench } from 'lucide-react';
import { fetchSystemEnvironment } from '../lib/api';
import type { EnvironmentInfo } from '../lib/types';

const WIZARD_KEY = 'aura.wizard.done';

export function isWizardDone(): boolean {
  try {
    return window.localStorage.getItem(WIZARD_KEY) === '1';
  } catch {
    return true; // localStorage 不可用时不打扰用户
  }
}

function markWizardDone() {
  try {
    window.localStorage.setItem(WIZARD_KEY, '1');
  } catch {
    /* 忽略 */
  }
}

const STEPS = ['欢迎', '环境检查', '配置模型', '完成'] as const;

function CheckRow({ ok, label, detail }: { ok: boolean | null; label: string; detail: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-panel px-3.5 py-3">
      <div
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] ${
          ok === true
            ? 'bg-emerald-500/15 text-emerald-400'
            : ok === false
              ? 'bg-red-500/15 text-red-400'
              : 'bg-line text-faint'
        }`}
      >
        {ok === true ? <Check size={12} /> : ok === false ? <X size={12} /> : '…'}
      </div>
      <div>
        <div className="text-[13px] text-ink">{label}</div>
        <div className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{detail}</div>
      </div>
    </div>
  );
}

export default function FirstRunWizard({
  onClose,
  onGoModels,
}: {
  onClose: () => void;
  onGoModels?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
    dialog.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [step]);
  const [env, setEnv] = useState<EnvironmentInfo | null>(null);
  const [envError, setEnvError] = useState('');

  const loadEnv = useCallback(async () => {
    const current = ++request.current;
    setEnvError('');
    setEnv(null);
    try {
      const result = await fetchSystemEnvironment();
      if (current === request.current) setEnv(result);
    } catch {
      if (current === request.current) setEnvError('无法获取环境信息，请确认后端已启动');
    }
  }, []);

  useEffect(() => {
    if (step === 1) void loadEnv();
  }, [step, loadEnv]);

  const finish = () => {
    markWizardDone();
    onClose();
  };

  return (
    <dialog ref={dialog} className="wizard-layer" aria-label="首次启动向导" onCancel={finish}>
      <div className="modal-card fade-up">
        {/* 步骤条 */}
        <div className="wizard-steps">
          {STEPS.map((s, i) => (
            <div key={s} aria-current={i === step ? "step" : undefined} className="flex items-center gap-2">
              <div
                className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] ${
                  i < step
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : i === step
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'bg-line text-faint'
                }`}
              >
                {i < step ? <Check size={12} /> : i + 1}
              </div>
              <span className={`text-[11.5px] ${i === step ? 'text-ink' : 'text-faint'}`}>{s}</span>
              {i < STEPS.length - 1 && <div className="mx-1 h-px w-6 bg-line" />}
            </div>
          ))}
          <button type="button" className="icon-btn ml-auto h-8 w-8" onClick={finish} aria-label="关闭向导">
            <X size={15} />
          </button>
        </div>

        {step === 0 && (
          <div>
            <div className="welcome-hero">
              <ThemeMotion preview="classic" />
              <LogoMark size={32} />
              <h2 tabIndex={-1}>
                欢迎使用 <span className="grad-text">AURA AI</span>
              </h2>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              对话和任务保存在本机。使用在线模型时，请求内容会发给你选择的供应商。
            </p>
            <div className="welcome-paths">
              {[
                { icon: Network, t: '智能体协作', d: '拆解目标，审核执行方案' },
                { icon: MessagesSquare, t: '多模型讨论', d: '对比模型观点，交叉评审' },
                { icon: Wrench, t: '工具执行', d: '按权限读写文件和执行命令' },
              ].map((c) => (
                <div key={c.t}>
                  <c.icon size={20} />
                  <strong>{c.t}</strong>
                  <span>{c.d}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 1 && (
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck size={18} className="text-[var(--accent)]" />
              <h2 tabIndex={-1} className="text-[17px] font-medium text-ink">环境检查</h2>
              <button type="button" className="chip ml-auto cursor-pointer" onClick={() => void loadEnv()}>
                重新检测
              </button>
            </div>
            <p className="mt-1.5 text-[12px] text-muted">只读检测，不会修改系统设置。</p>
            {envError && (
              <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-[12.5px] text-red-300">
                {envError}
              </div>
            )}
            {env && (
              <div className="mt-4 grid gap-2.5">
                <CheckRow
                  ok={
                    env.webview2.status === 'installed'
                      ? true
                      : env.webview2.status === 'missing'
                        ? false
                        : null
                  }
                  label={`WebView2 Runtime${env.webview2.version ? `（${env.webview2.version}）` : ''}`}
                  detail={env.webview2.hint}
                />
                <CheckRow
                  ok={env.paths.data_dir_writable}
                  label="数据目录可写"
                  detail={`${env.paths.data_dir}${env.paths.data_dir_writable ? '' : ' — 不可写，请检查权限'}`}
                />
                <CheckRow
                  ok={env.network.loopback_only}
                  label={`后端监听 ${env.network.host}:${env.network.port}`}
                  detail={
                    env.network.loopback_only
                      ? '仅回环地址，外部设备无法访问'
                      : '警告：非回环地址，存在局域网暴露风险'
                  }
                />
                <CheckRow
                  ok={env.credentials.available}
                  label={`系统凭据库（${env.credentials.backend || '不可用'}）`}
                  detail={
                    env.credentials.available
                      ? 'API Key 将加密存入系统凭据库'
                      : '凭据库不可用，Key 无法安全保存'
                  }
                />
                <CheckRow
                  ok={env.runtime.packaged ? true : null}
                  label={`运行形态：${env.runtime.packaged ? '打包 sidecar' : '开发模式'}`}
                  detail={`Python ${env.runtime.python} · ${env.runtime.os}`}
                />
              </div>
            )}
            {!env && !envError && (
              <div className="mt-6 flex items-center gap-2 text-[12.5px] text-muted">
                <Loader2 size={14} className="animate-spin" /> 正在检测…
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div>
            <h2 tabIndex={-1} className="text-[17px] font-medium text-ink">配置一个模型服务</h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
              在「模型中心」连接本地或在线模型。使用在线服务时，API Key 由系统凭据库保管。
            </p>
            <div className="mt-4 rounded-xl border border-line bg-panel px-4 py-3.5 text-[12px] leading-relaxed text-muted">
              <div className="text-[12.5px] text-ink">没有 Key？</div>
              <div className="mt-1">
                如果你已经安装 Ollama 并下载了模型，可以直接连接本机服务。也可以先跳过，稍后再配置。
              </div>
            </div>
            <button
              type="button"
              className="primary-btn mt-5 inline-flex items-center gap-1.5"
              onClick={() => {
                markWizardDone();
                onGoModels?.();
              }}
            >
              去模型中心 <ExternalLink size={13} />
            </button>
          </div>
        )}

        {step === 3 && (
          <div>
            <h2 tabIndex={-1} className="text-[18px] font-semibold">选择工作台主题</h2>
            <p className="mt-2 mb-4 text-[13px] text-muted">从右上角的调色盘随时更换主题或调整动效。</p>
            <ThemeGrid />
          </div>
        )}

        {/* 底部按钮 */}
        <div className="mt-7 flex items-center gap-2 border-t border-line pt-5">
          {step > 0 && (
            <button
              type="button"
              className="ghost-btn inline-flex items-center gap-1"
              onClick={() => setStep((s) => s - 1)}
            >
              <ArrowLeft size={14} /> 上一步
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                className="primary-btn inline-flex items-center gap-1"
                onClick={() => setStep((s) => s + 1)}
              >
                下一步 <ArrowRight size={14} />
              </button>
            ) : (
              <button type="button" className="primary-btn inline-flex items-center gap-1" onClick={finish}>
                开始使用 <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

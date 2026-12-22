import { memo, useId, useEffect, useRef, useState } from 'react';
import { Check, Copy, Server } from 'lucide-react';

// Local brand assets from Lobe Icons 1.107.0. See public/providers/LICENSE.txt.
const logos: Record<string, string> = {
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'gemini-color',
  gemini: 'gemini-color',
  deepseek: 'deepseek-color',
  zhipu: 'zhipu-color',
  qwen: 'qwen-color',
  moonshot: 'moonshot',
  xiaomi: 'xiaomimimo',
  ollama: 'ollama',
};

export const ProviderMark = memo(function ProviderMark({ vendor }: { vendor: string }) {
  const icon = Object.hasOwn(logos, vendor) ? logos[vendor] : '';
  if (!icon) return <Server aria-hidden="true" className="provider-mark" strokeWidth={1.6} />;
  return (
    <img
      className="provider-mark"
      data-mono={!icon.endsWith('-color')}
      src={`/providers/${icon}.svg`}
      alt=""
      draggable={false}
    />
  );
});

type Scene = 'files' | 'library' | 'process' | 'network' | 'service' | 'debate' | 'project' | 'history';
export const ModuleArt = memo(function ModuleArt({ scene }: { scene: Scene }) {
  const id = useId();
  const lines = (count: number, render: (t: number) => React.ReactNode) =>
    Array.from({ length: count }, (_, i) => (
      <g key={i} style={{ animationDelay: i * 17 + 'ms' }}>
        {render(i / (count - 1))}
      </g>
    ));
  return (
    <svg className={'module-art art-' + scene} aria-hidden="true" viewBox="-96 -62 192 124" fill="none">
      <defs>
        <linearGradient id={id} x1="-62" x2="65" y1="36" y2="-34" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--tone,var(--accent))" />
          <stop offset="1" stopColor="var(--glint,#989df7)" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${id})`} strokeWidth="1.15" strokeLinejoin="round" strokeLinecap="round">
        {scene === 'project' &&
          lines(16, (t) => (
            <path
              transform={`matrix(1 -.21 ${0.57 * t - 0.25} ${1 - 0.26 * t} 0 0)`}
              d="M-52 18V-45Q-52-51-46-51H-15L-4-40H46Q52-40 52-34V18Q52 25 46 25H-46Q-52 25-52 18Z"
              style={{ translate: `${t * 18 - 9}px ${21 * t - 3}px` }}
            />
          ))}
        {scene === 'history' &&
          lines(26, (t) => (
            <ellipse
              rx={28 + 18 * t}
              ry={33 + 13 * t}
              transform={`translate(${(t - 0.5) * 48} ${9 - 18 * t}) rotate(${t * 90}) scale(${1 - 0.8 * Math.sin(t * Math.PI)} 1)`}
            />
          ))}
        {scene === 'files' &&
          lines(15, (t) => (
            <path
              transform={`translate(${(t - 0.5) * 13},${(t - 0.5) * 57})`}
              d="m-58 0 55-23a8 8 0 0 1 6 0L58 0 3 23a8 8 0 0 1-6 0Z"
            />
          ))}
        {scene === 'library' &&
          lines(22, (t) => (
            <ellipse
              cy={35 - 70 * t}
              rx={48 + 5 * Math.cos(t * 6.28)}
              ry="16"
              transform={`rotate(${-12 + 24 * t})`}
            />
          ))}
        {scene === 'network' && (
          <g transform="rotate(25)">
            <circle r="49" />
            {lines(8, (t) => (
              <ellipse rx={5 + t * 42} ry="49" />
            ))}
            {lines(5, (t) => (
              <ellipse rx="49" ry={6 + t * 36} />
            ))}
          </g>
        )}
        {scene === 'process' &&
          lines(24, (t) => (
            <rect
              x="-32"
              y="-32"
              width="64"
              height="64"
              rx="11"
              transform={`translate(${t * 48 - 24} ${8 - t * 16}) rotate(${20 + 75 * t})`}
            />
          ))}
        {scene === 'service' &&
          lines(19, (t) => (
            <path
              transform={`translate(0 -4) scale(1 .56) rotate(${t * 18 - 9})`}
              d={`M-80 ${12 * t - 6} C-40 ${t * 28 - 14} -43 ${100 * t - 60} -20 ${50 - 72 * t} S5 ${-94 + t * 97} 26 ${12 - 36 * t} S56 ${40 * t - 11} 80 0`}
            />
          ))}
        {scene === 'debate' &&
          lines(16, (t) => (
            <g transform={`rotate(${t * 34 - 17})`}>
              <ellipse cx="-24" cy="0" rx="38" ry={14 + 23 * t} />
              <ellipse cx="24" cy="0" rx="38" ry={37 - 23 * t} />
            </g>
          ))}
      </g>
    </svg>
  );
});

export function CopyPath({ path }: { path: string }) {
  const [result, setResult] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      setResult('已复制');
    } catch {
      setResult('请手动复制');
    }
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult(''), 2000);
  }
  return (
    <div className="path-copy">
      <code title={path}>{path}</code>
      <button type="button" aria-label="复制路径" title="复制路径" onClick={copy}>
        {result === '已复制' ? <Check size={14} /> : <Copy size={14} />}
      </button>
      <span role="status">{result}</span>
    </div>
  );
}

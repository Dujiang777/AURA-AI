import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Monitor, Moon, Palette, Sun, X } from 'lucide-react';
import { AuraSymbol } from './AuraSymbol';
import { Horizon } from './Horizon';

const themes = {
  classic: { name: '经典', mode: 'light' },
  space: { name: '星空', mode: 'dark' },
  ink: { name: '水墨', mode: 'light' },
  aurora: { name: '极光', mode: 'dark' },
  range: { name: '远山', mode: 'light' },
  plain: { name: '极简', mode: 'light' },
} as const;
export type Scene = keyof typeof themes;
type Mode = 'light' | 'dark' | 'system';
const sceneKey = 'aura.workspaceTheme';
const media = matchMedia('(prefers-color-scheme: dark)');

export const accents = { iris: '鸢尾紫', ocean: '海洋蓝', jade: '松石绿', graphite: '石墨灰' };

// An explicit accent wins over the palette's suggested color.
export function applyAccent() {
  const root = document.documentElement;
  const saved = localStorage.getItem('aura.accent') || '';
  const suggested = root.dataset.scene === 'plain' ? 'graphite'
    : ['ink', 'aurora'].includes(root.dataset.scene ?? '') ? 'jade' : 'iris';
  root.dataset.accent = Object.hasOwn(accents, saved) ? saved : suggested;
  window.dispatchEvent(new Event('aura-display'));
}

function preference(scene: Scene): Mode {
  // Keep the original settings and storage keys for the default desktop.
  if (scene === 'classic' && localStorage.getItem('aura.autoTheme') === '1') return 'system';
  const mode = localStorage.getItem(scene === 'classic' ? 'aura.theme' : sceneKey + '.' + scene);
  return mode === 'light' || mode === 'dark' || mode === 'system' ? mode : themes[scene].mode;
}

function read() {
  const saved = localStorage.getItem(sceneKey);
  const scene: Scene = saved && Object.hasOwn(themes, saved) ? saved as Scene : 'classic';
  return { scene, mode: preference(scene) };
}

export function useWorkspaceTheme() {
  const [{ scene, mode }, update] = useState(read);
  const [night, setNight] = useState(media.matches);
  const theme = mode === 'system' ? (night ? 'dark' : 'light') : mode;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.scene = scene;
    root.style.colorScheme = theme;
    applyAccent();
  }, [theme, scene]);
  useEffect(() => {
    const sync = ({ key }: StorageEvent) => {
      if (!key || key.startsWith(sceneKey) || key === 'aura.theme' || key === 'aura.autoTheme') update(read());
    };
    const system = () => setNight(media.matches);
    media.addEventListener('change', system);
    window.addEventListener('storage', sync);
    return () => {
      media.removeEventListener('change', system);
      window.removeEventListener('storage', sync);
    };
  }, []);
  function choose(next: Scene) {
    localStorage.setItem(sceneKey, next);
    update({ scene: next, mode: preference(next) });
  }
  function appearance(next: Mode) {
    if (scene === 'classic') {
      if (next !== 'system') localStorage.setItem('aura.theme', next);
      localStorage.setItem('aura.autoTheme', next === 'system' ? '1' : '0');
    } else {
      localStorage.setItem(sceneKey + '.' + scene, next);
    }
    update({ scene, mode: next });
  }
  return { theme, scene, mode, choose, appearance };
}

export const ThemeContext = createContext<ReturnType<typeof useWorkspaceTheme> | null>(null);

export function ThemeGrid({ onSelect }: { onSelect?: () => void }) {
  const { scene, choose } = useContext(ThemeContext)!;
  return (
    <div className="theme-grid" role="group" aria-label="工作台主题">
      {(Object.keys(themes) as Scene[]).map(id => (
        <button key={id} type="button" data-preview={id} aria-pressed={scene === id}
          onClick={() => { choose(id); onSelect?.(); }}>
          <span className="theme-thumb" aria-hidden="true">
            {id === 'range' && <Horizon />}
            {id === 'classic' && <AuraSymbol task={false} />}
            {id === 'plain' && <span className="theme-paper" />}
          </span>
          <span className="theme-caption">{themes[id].name}
            {id === 'classic' && <small aria-hidden="true">默认</small>}
            {scene === id && <Check size={15} strokeWidth={2.6} />}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ThemeButton() {
  const { scene, mode, appearance } = useContext(ThemeContext)!;
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  useLayoutEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLButtonElement>('.theme-grid [aria-pressed=true]')?.focus();
  }, [open]);
  return (
    <>
      <button className="icon-btn theme-trigger" type="button" aria-haspopup="dialog"
        title={'工作台主题 · ' + themes[scene].name} aria-label="工作台主题" onClick={() => setOpen(true)}>
        <Palette size={16} /><span>主题</span>
      </button>
      {open && createPortal(
        <dialog className="theme-dialog" ref={dialog} onClose={() => setOpen(false)} aria-labelledby="theme-title" onClick={event => {
          if (event.target === dialog.current) close();
        }}>
          <section>
            <header>
              <h2 id="theme-title">工作台主题</h2>
              <button className="icon-btn" type="button" onClick={close} aria-label="关闭主题选择"><X size={17} /></button>
            </header>
            <ThemeGrid onSelect={close} />
            <footer>
              <span>{themes[scene].name} · 显示模式</span>
              <div role="group" aria-label="显示模式">
                {([['light', '浅色', Sun], ['dark', '深色', Moon], ['system', '跟随系统', Monitor]] as const)
                  .map(([value, name, Icon]) => (
                    <button key={value} type="button" aria-pressed={mode === value} onClick={() => appearance(value)}>
                      <Icon size={14} />{name}
                    </button>
                  ))}
              </div>
            </footer>
          </section>
        </dialog>,
        document.body,
      )}
    </>
  );
}

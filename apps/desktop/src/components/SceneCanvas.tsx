import { observePlayback } from './observePlayback';
import { memo, useEffect, useRef } from 'react';
import type { Scene } from './Themes';
import type { Frame } from './paintScene';

export type Motion = 'still' | 'gentle' | 'vivid';
type Props = {
  scene: Scene;
  surface: 'preview' | 'section' | 'hero';
  motion: Motion;
  task?: boolean;
  section?: string;
  dark: boolean;
};

// Only the visible strip of sky is rasterized. Scrolling it out of view or opening
// a dialog stops the workbench clock without interrupting the small live previews.
export const SceneCanvas = memo(function SceneCanvas({ scene, surface, motion, dark, task, section }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const preview = surface === 'preview';
    const gentle = motion === 'gentle';
    const fps = preview ? 15 : gentle || surface === 'section' ? 20 : 30;
    let visible = false, disposed = false;
    let paint: ((frame: Frame) => void) | undefined;
    let raf = 0, last = 0, targetX = 0, targetY = 0;
    const frame: Frame = { ctx, dark, preview, w: 0, h: 0, time: 0, x: 0, y: 0, task, section };
    const tick = (now: number) => {
      if (motion !== 'still') raf = requestAnimationFrame(tick);
      if (last && now - last < 1000 / fps - 1) return;
      const dt = last ? Math.min(.12, (now - last) / 1000) : 0;
      last = now;
      const follow = 1 - Math.exp(-dt * 4);
      frame.time += dt * (gentle ? .52 : 1);
      frame.x += (targetX - frame.x) * follow;
      frame.y += (targetY - frame.y) * follow;
      ctx.clearRect(0, 0, frame.w, frame.h);
      ctx.save();
      paint?.(frame);
      ctx.restore();
    };
    const update = () => {
      cancelAnimationFrame(raf);
      last = 0;
      if (disposed || !visible || document.hidden || !frame.w || !frame.h || !paint) return;
      raf = requestAnimationFrame(tick);
    };
    const size = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const ratio = Math.min(devicePixelRatio, preview ? 1.25 : 1.75, 2200 / Math.max(1, width));
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
      frame.w = width;
      frame.h = height;
      // Locate the highlight in the 1586 × 992 cover image, even with the rail collapsed.
      if (scene === 'space' && dark && !preview) {
        const shell = el.closest<HTMLElement>('.aura-shell');
        const bar = shell?.querySelector<HTMLElement>('.app-bar');
        if (shell && bar) {
          const scale = Math.max(shell.clientWidth / 1586, shell.clientHeight / 992);
          const left = shell.clientWidth / 2 - (bar.getBoundingClientRect().left / (shell.getBoundingClientRect().width / shell.clientWidth));
          frame.sun = { x: left + 386 * scale, y: 211 * scale - bar.offsetHeight };
        }
      }
      if (width && height) ctx.setTransform(el.width / width, 0, 0, el.height / height, 0, 0);
      update();
    });
    const unobserve = observePlayback(el, active => {
      visible = active;
      update();
    });
    const move = (event: PointerEvent) => {
      if (!visible || event.pointerType === 'touch') return;
      targetX = event.clientX / innerWidth * 2 - 1;
      targetY = event.clientY / innerHeight * 2 - 1;
    };
    const reset = () => { targetX = targetY = 0; };
    size.observe(el);
    if (!preview && motion === 'vivid') {
      window.addEventListener('pointermove', move, { passive: true });
      document.addEventListener('pointerleave', reset);
    }
    void import('./paintScene').then(({ painters }) => {
      if (disposed) return;
      paint = painters[scene];
      update();
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      size.disconnect();
      unobserve();
      window.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', reset);
    };
  }, [scene, motion, dark, surface, task, section]);
  return <canvas className={motion === 'still' ? 'scene-print' : 'scene-canvas'}
    data-surface={surface} data-art={scene} ref={canvas} aria-hidden="true" />;
});

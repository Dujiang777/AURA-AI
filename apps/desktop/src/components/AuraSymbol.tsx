import { memo, useEffect, useRef } from 'react';

// A family of closed curves. Both modes share the same samples, so the ribbon
// stays continuous while the user changes the composition or moves the pointer.
const samples = Array.from({ length: 168 }, (_, i) => {
  const t = (i / 168) * Math.PI * 2;
  return {
    x: Math.cos(t),
    y: Math.sin(t),
    s2: Math.sin(2 * t),
    c2: Math.cos(2 * t),
    s3: Math.sin(3 * t),
    c3: Math.cos(3 * t),
  };
});

function draw(
  ctx: CanvasRenderingContext2D,
  clock: number,
  x: number,
  y: number,
  task: number,
  dark: boolean,
) {
  const phase = 0.5 * Math.sin(clock * 0.56) + x * 1.25;
  const twist = Math.cos(clock * 0.43) * 0.42 + y * 0.9;
  const pigment = ctx.createLinearGradient(-103, -19, 103, 19);
  const colors = dark
    ? ['#81e9ed', '#70aaff', '#9c94ff', '#c29afa']
    : ['#229eae', '#3675f3', '#574ce2', '#9856dd'];
  colors.forEach((color, i) => pigment.addColorStop(i / 3, color));
  ctx.strokeStyle = pigment;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.86;
  const tilt = -0.11 + y * 0.17 + 0.05 * Math.sin(clock * 0.55);
  ctx.scale(1, 0.9);
  ctx.rotate(tilt);
  const a = Math.sin(phase),
    b = Math.cos(phase),
    c = Math.sin(twist),
    d = Math.cos(twist);
  for (let i = 0; i < 46; i++) {
    const u = (i / 45) * 2 - 1;
    const width = u * 26,
      bend = (1 - u * u) * 10;
    ctx.globalAlpha = 0.49 + 0.23 * (u * u);
    ctx.beginPath();
    for (const p of samples) {
      const dx = width * (p.x * b - p.y * a);
      const dy = width * (p.c2 * d - p.s2 * c);
      const singleX = 87 * p.x + dx + 6 * p.s2;
      const singleY = 37 * p.s2 + dy + (10 + 12 * a) * p.y - bend * p.x;
      const multiX = (34 + 12 * u) * p.y + (51 + 9 * u) * p.s2 + width * 0.42 * (p.x * a + p.c3 * b);
      const multiY = (25 + 10 * u) * p.x - (39 + 5 * u) * p.c2 + width * 0.36 * (p.s3 * c + p.y * d) + 6;
      ctx.lineTo(singleX * (1 - task) + multiX * task, singleY * (1 - task) + multiY * task);
    }
    ctx.closePath();
    ctx.stroke();
  }
}

export const AuraSymbol = memo(function AuraSymbol({ task = false }: { task?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(Number(task));
  useEffect(() => {
    target.current = Number(task);
  }, [task]);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let px = 0,
      py = 0,
      x = 0,
      y = 0,
      clock = 0,
      mode = target.current,
      last = 0,
      raf = 0,
      visible = true;
    const paint = () => {
      const w = el.width,
        h = el.height;
      const scale = Math.min(w / 250, h / 181);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(scale, 0, 0, scale, w / 2, h / 2);
      draw(ctx, clock, x, y, mode, document.documentElement.dataset.theme === 'dark');
    };
    const frame = (now: number) => {
      if (!last || now - last >= 1000 / 30 - 1) {
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        clock += dt;
        const smooth = 1 - Math.exp(-dt * 7.3);
        x += (px - x) * smooth;
        y += (py - y) * smooth;
        mode += (target.current - mode) * smooth;
        paint();
      }
      raf = requestAnimationFrame(frame);
    };
    const update = () => {
      cancelAnimationFrame(raf);
      if (!visible || document.hidden) return;
      if (motion.matches) {
        mode = Number(el.dataset.task === 'true');
        x = 0;
        y = 0;
        clock = 0;
        paint();
      } else raf = requestAnimationFrame(frame);
    };
    const sizing = new ResizeObserver(() => {
      const ratio = Math.max(1.5, Math.min(devicePixelRatio, 2.5));
      el.width = Math.round(el.clientWidth * ratio);
      el.height = Math.round(el.clientHeight * ratio);
      update();
    });
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    const changes = new MutationObserver(update);
    changes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    changes.observe(el, { attributes: true, attributeFilter: ['data-task'] });
    observer.observe(el);
    sizing.observe(el);
    motion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    const hero = el.closest<HTMLElement>('.launch-hero,.chat-welcome');
    const track = (e: PointerEvent) => {
      if (!visible || motion.matches || e.pointerType === 'touch') return;
      const box = el.getBoundingClientRect();
      const clamp = (n: number) => Math.max(-1, Math.min(1, n));
      px = clamp((e.clientX - box.left - box.width / 2) / (0.83 * box.width));
      py = clamp((e.clientY - box.top - box.height / 2) / (box.height * 1.1));
    };
    const reset = () => {
      px = py = 0;
    };
    hero?.addEventListener('pointermove', track);
    hero?.addEventListener('pointerleave', reset);
    return () => {
      cancelAnimationFrame(raf);
      sizing.disconnect();
      observer.disconnect();
      changes.disconnect();
      hero?.removeEventListener('pointermove', track);
      hero?.removeEventListener('pointerleave', reset);
      document.removeEventListener('visibilitychange', update);
      motion.removeEventListener('change', update);
    };
  }, []);
  return <canvas ref={canvas} className="aura-symbol" data-task={task} aria-hidden="true" />;
});

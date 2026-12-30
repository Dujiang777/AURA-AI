import type { Scene } from './Themes';
import { silk } from './silk';

type Pen = CanvasRenderingContext2D;
export interface Frame {
  ctx: Pen;
  dark: boolean;
  preview: boolean;
  task?: boolean;
  section?: string;
  sun?: { x: number; y: number };
  w: number;
  h: number;
  time: number;
  x: number;
  y: number;
}

const { sin, cos, PI, pow, min, max } = Math;
const tau = 2 * PI;
const fract = (n: number) => n - Math.floor(n);
// Fixed phases avoid noise or jumps between consecutive frames.
const seeds = Array.from({ length: 200 }, (_, i) => fract(43758.5453 * sin((i + 1) * 37.97)));
const scale = ({ w, h, preview }: Frame) => preview ? w / 540 : min(w / 850, h / 160, 1.55);

function glow(ctx: Pen, x: number, y: number, radius: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color);
  if (radius < 55) g.addColorStop(.5, color.slice(0, 7) + '32');
  g.addColorStop(1, color.slice(0, 7) + '00');
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

function spark(ctx: Pen, x: number, y: number, r: number, tint: string) {
  glow(ctx, x, y, r * 4.5, tint);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(x - r * 2, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.quadraticCurveTo(x, y, x + r * 2, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r * 2, y);
  ctx.fill();
}

function stars(f: Frame, count: number) {
  const { ctx, w, h, time, x, y } = f;
  const k = scale(f);
  for (let i = 0; i < count; i++) {
    const depth = seeds[i + 23];
    const phase = i * 3.9 + time * (1.2 + depth);
    const sx = w * seeds[i] + (x * 14 + sin(phase * .24) * 6) * depth;
    const sy = h * seeds[199 - i] + (y * 11 + cos(phase * .32) * 4) * depth;
    const pulse = pow(.5 + .5 * sin(phase), 4);
    ctx.globalAlpha = .22 + pulse * .78;
    if (i % 10 === 0) spark(ctx, sx, sy, (.68 + pulse * 1.82) * k, '#83bcffac');
    else {
      const size = max(.85, k * (.7 + depth * 1.45));
      ctx.fillStyle = i % 3 === 0 ? '#8ddeff' : '#ffffff';
      ctx.fillRect(sx, sy, size, size);
    }
  }
  ctx.globalAlpha = 1;
}

function orbit(f: Frame) {
  const { ctx, w, h, time, x, y, preview } = f;
  const k = scale(f);
  stars(f, preview ? 63 : 160);
  if (f.sun) {
    const pulse = .5 + .5 * sin(time * 1.32);
    ctx.save();
    ctx.translate(f.sun.x, f.sun.y);
    ctx.globalAlpha = .44 + .24 * pulse;
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, 0, 0, (21 + 18 * pulse) * k, '#518fff9e');
    ctx.scale(1, .025);
    glow(ctx, 0, 0, w * (.11 + .09 * pulse), '#679bffe0');
    ctx.restore();
  }
  // A pair of elliptical tracks and small spacecraft follow the planet's limb.
  for (let i = 0; i < 2; i++) {
    const at = (v: number) => h * ((preview ? .48 : .91) + i * .09 - .66 * v
      + 1.15 * (v - .78) ** 2 + .035 * sin(time * .45 + i) + y * .027);
    const along = fract(.46 + i * .47 + time * (.088 - i * .027) + .018 * x);
    const color = i ? '#a997ff' : '#62c7ff';
    const line = ctx.createLinearGradient(0, 0, w, 0);
    line.addColorStop(0, color + '00');
    line.addColorStop(.5, color + '36');
    line.addColorStop(1, color + '04');
    ctx.beginPath();
    for (let n = 0; n <= 100; n++) ctx.lineTo(w * n / 100, at(n / 100));
    ctx.strokeStyle = line;
    ctx.lineWidth = max(.48, k * .7);
    ctx.stroke();
    const sx = along * w, sy = at(along);
    spark(ctx, sx, sy, k * (2.35 + .7 * sin(time * 4)), color);
    ctx.globalAlpha = .26;
    glow(ctx, sx, sy, k * 40, color);
    ctx.globalAlpha = 1;
  }
  // Stagger the flights. Each trail is made of a white core and a dispersing wake.
  for (let i = 0; i < 3; i++) {
    const t = time + .39 - i * .35;
    const flight = Math.floor(t / 4.6);
    const phase = fract(t / 4.6) * (3.08 + i * .35);
    if (phase >= 1) continue;
    const dx = w * (.9 + .13 * sin(flight * 8.2 + i * 5) - .49 * phase);
    const dy = h * (-.06 + .98 * phase + i * .09);
    const len = (preview ? .38 : .185) * w;
    ctx.save();
    ctx.translate(dx, dy);
    ctx.rotate(-Math.atan2(h * .98, w * .52));
    const a = sin(PI * phase) * (1 - .28 * i);
    const beam = ctx.createLinearGradient(0, 0, len, 0);
    beam.addColorStop(0, '#fff');
    beam.addColorStop(.18, '#a3e5ff');
    beam.addColorStop(.7, '#9eacff7a');
    beam.addColorStop(1, '#718cff00');
    ctx.fillStyle = beam;
    for (const radius of [8, 2, .75]) {
      ctx.globalAlpha = a * min(1, 1.4 / radius);
      ctx.beginPath();
      ctx.moveTo(0, -radius * k);
      ctx.lineTo(len, 0);
      ctx.lineTo(0, radius * k);
      ctx.fill();
    }
    ctx.globalAlpha = a;
    spark(ctx, 0, 0, k * (4.9 - i), '#67befeee');
    for (let j = 0; j < 19; j++) {
      const p = fract(seeds[j] + 1.8 * phase);
      ctx.globalAlpha = a * (1 - p);
      ctx.fillStyle = '#a7d5ff';
      ctx.fillRect(len * .75 * p, (seeds[j + 40] - .5) * p * 20, 1.4 * k, 1.4 * k);
    }
    ctx.restore();
  }
}

// Soft light curtains. Each filament has its own length, base elevation and
// intensity, with several frequencies travelling along the same magnetic arc.
function northernLights(f: Frame) {
  const { ctx, w, h, x, y, time: t, preview } = f;
  stars(f, preview ? 36 : 110);
  ctx.globalCompositeOperation = 'lighter';
  const step = preview ? 2 : max(2, w / 460);
  for (let band = 0; band < 2; band++) {
    ctx.save();
    ctx.transform(1, 0, band ? .12 : -.12, 1, 0, 0);
    const curtain = ctx.createLinearGradient(0, -1, 0, .15);
    const color = band ? '#758aff' : '#36ffc2';
    curtain.addColorStop(0, color + '00');
    curtain.addColorStop(.52, color + '42');
    curtain.addColorStop(.80, color + 'b3');
    curtain.addColorStop(.86, band ? '#beacff' : '#8fffff');
    curtain.addColorStop(.89, color + 'af');
    curtain.addColorStop(1, color + '00');
    ctx.fillStyle = curtain;
    for (let sx = w * .12 + step; sx < w * 1.2; sx += step) {
      const u = sx / w, v = u + x * .036;
      const beat = t * .77 + band * 1.83;
      const bend = sin(v * 8 - beat) * .22 + sin(v * 15 + beat * .7) * .095;
      const fold = sin(v * 37 + beat * 1.4 + 3 * bend);
      const base = h * (.54 + y * .04 + bend + fold * .027 - band * .17);
      const length = h * (.68 + .26 * sin(v * 12 + beat) + .08 * sin(v * 112 + t));
      const strength = (.77 + .17 * cos(v * 250 - beat * 3) + .06 * sin(v * 583 + t)) *
        min(1, (u - .12) * 3) * (.38 + .32 * fold * fold + .30 * sin(v * 24 - beat));
      ctx.globalAlpha = max(0, strength) * (band ? .55 : .7);
      ctx.save();
      ctx.translate(sx, base);
      ctx.scale(1, length);
      ctx.fillRect(0, -1, step + .25, 1.15);
      ctx.restore();
    }
    ctx.restore();
  }
  ctx.globalCompositeOperation = 'source-over';
}

// Braided light trails for Classic and a monochrome interference field for Minimal.
function waves(f: Frame, plain: boolean) {
  const { ctx, w, h, x, y, dark, time: t, preview } = f;
  const n = plain ? 24 : 14;
  const start = plain && !preview ? .26 : 0;
  ctx.lineJoin = 'round';
  const pen = ctx.createLinearGradient(start * w, 0, w, 0);
  const colors = plain ? (dark ? ['#a0aec6', '#dfedff'] : ['#697c91', '#435168'])
    : (dark ? ['#8bdeff', '#bc96ff'] : ['#00a3c7', '#6354ef']);
  pen.addColorStop(0, colors[0] + '00');
  pen.addColorStop(.36, colors[0]);
  pen.addColorStop(.73, colors[1]);
  pen.addColorStop(1, colors[1] + '00');
  ctx.strokeStyle = pen;
  ctx.lineWidth = preview ? .5 : .85;
  for (let i = 0; i < n; i++) {
    const offset = i / (n - 1) - .5;
    const at = (u: number) => {
      const v = u + .055 * x;
      const shift = t * (plain ? .7 : 1.16);
      return h * (.51 + y * .055 + (plain ? .32 : .22) * offset
        + .18 * sin(v * 9 + shift + offset * 1.8)
        + .088 * cos(v * 17 - shift + offset * 2.6));
    };
    ctx.beginPath();
    ctx.globalAlpha = plain ? .29 : .34;
    for (let j = 0; j <= 90; j++) {
      const u = j / 90;
      ctx.lineTo((start + u * (1 - start)) * w, at(u));
    }
    ctx.stroke();
    if (i % (plain ? 8 : 3) !== 1) continue;
    const along = fract(i * .381 + t * (.13 + i * .005));
    const sx = (start + along * (1 - start)) * w;
    const sy = at(along);
    ctx.globalAlpha = sin(PI * along);
    ctx.fillStyle = colors[i % 2];
    const r = (plain ? 2.35 : 3.2) * min(1.3, h / 130);
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, tau);
    ctx.fill();
    if (!plain) spark(ctx, sx, sy, r * 1.28, '#94abffc9');
  }
}

// Birds bank along a shallow arc. Wing tips lag the shoulders on each beat.
function flock(f: Frame, ink: boolean) {
  const { ctx, w, h, time: t, dark, y } = f;
  const unit = scale(f);
  const crossing = fract(t / 27 + .28);
  ctx.fillStyle = dark ? '#ede4cc' : ink ? '#263b37' : '#49467c';
  for (let i = 0; i < 7; i++) {
    const p = crossing + .035 * i;
    const beat = t * (ink ? 3.9 : 5.2) + i * 2.17;
    const flap = sin(beat) * (.71 + .29 * sin(t * 1.4 + i));
    const size = unit * (ink ? 10 : 7) * (1 - i * .066);
    ctx.save();
    ctx.globalAlpha = min(.92, sin(crossing * PI) * 4) * (1 - i * .058);
    ctx.translate(w * (1.09 - .72 * p), h * (.32 + y * .055 + .09 * cos(t * .46 + i * .22)
      + .025 * sin(beat) + (i % 2 ? 1 : -1) * i * .026));
    ctx.scale(size, size);
    ctx.rotate(.16 * cos(t * .33));
    ctx.beginPath();
    ctx.moveTo(-1, flap * .62);
    ctx.quadraticCurveTo(-.28, -.44 + flap * .28, 0, -.1);
    ctx.quadraticCurveTo(.56, -.58 + flap * .28, 1.07, flap * .65);
    ctx.quadraticCurveTo(.59, -.29 + flap * .31, 0, .17);
    ctx.quadraticCurveTo(-.55, -.28 + flap * .23, -1, flap * .62);
    ctx.fill();
    ctx.restore();
  }
}

function haze(f: Frame) {
  const { ctx, w, h, x, time: t, dark } = f;
  for (let i = 0; i < 7; i++) {
    ctx.save();
    ctx.translate((1.4 * fract(i * .39 + t * .025) - .2 + x * .035) * w,
      (.63 + .2 * cos(i * 3.3 + t * .28)) * h);
    ctx.scale(1, h / w * (.39 + .41 * seeds[i]));
    ctx.globalAlpha = .78;
    glow(ctx, 0, 0, w * .26, dark ? '#cbdbff28' : '#fffdf5ce');
    ctx.restore();
  }
}

function mountains(f: Frame) {
  const { ctx, w, h, x, y, time: t, preview } = f;
  haze(f);
  flock(f, false);
  for (let i = 1; i >= 0; i--) {
    const unit = scale(f) * (i ? .54 : 1);
    const cx = w * ((i ? .86 : .56) + .062 * sin(t * .21 + i * 3.1) + x * .028);
    const cy = h * ((i ? .29 : .54) + .078 * sin(t * .8 + i * 3.92) + y * .048);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(.065 * sin(t * .9 + i * 2));
    ctx.scale(unit, unit);
    ctx.globalAlpha = i ? .83 : .96;
    const silk = ctx.createLinearGradient(-19, 0, 19, 0);
    silk.addColorStop(0, i ? '#8278df' : '#e08360');
    silk.addColorStop(.31, i ? '#b5a2ff' : '#ffad77');
    silk.addColorStop(.86, i ? '#6256b3' : '#d05757');
    silk.addColorStop(1, i ? '#504596' : '#b74250');
    ctx.strokeStyle = '#79647c';
    ctx.lineWidth = .8;
    ctx.beginPath();
    ctx.moveTo(-5, 21); ctx.lineTo(-3, 29); ctx.lineTo(3, 29); ctx.lineTo(5, 21);
    ctx.stroke();
    ctx.fillStyle = '#804b44';
    ctx.fillRect(-3.5, 28, 7, 5);
    // Converging fabric gores model the round envelope and the narrow throat.
    for (const radius of [19, 13, 6]) {
      ctx.fillStyle = radius === 13 ? '#fff1d1' : silk;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      for (const side of [-1, 1]) {
        const r = side * radius;
        if (side === -1) {
          ctx.bezierCurveTo(r * 1.16, -24, r * 1.34, -4, r * .61, 11);
          ctx.lineTo(r * .25, 22);
        } else {
          ctx.lineTo(r * .25, 22);
          ctx.lineTo(r * .61, 11);
          ctx.bezierCurveTo(r * 1.34, -4, r * 1.16, -24, 0, -24);
        }
      }
      ctx.fill();
    }
    glow(ctx, -8, -14, 14, '#fff4c390');
    ctx.restore();
  }
  if (!preview) {
    ctx.globalAlpha = .28 + .14 * sin(t * 1.2);
    glow(ctx, .69 * w, .52 * h, h * .46, '#fff3b9');
  }
}

function petals(f: Frame) {
  const { ctx, time: t, x, y, w, h, dark, preview } = f;
  haze(f);
  flock(f, true);
  const unit = scale(f);
  for (let i = 0; i < (preview ? 13 : 26); i++) {
    const near = seeds[i + 11];
    const fall = fract(seeds[i + 52] + t * (.081 + .071 * near));
    const turn = t * (1.8 + near) + i * 5.5;
    const drift = (x * .045 + .032 * sin(turn * .67)) * near;
    const px = w * (.14 + .98 * seeds[i] - .28 * fall + drift);
    const py = h * (1.18 * fall - .09 + sin(turn) * .04 + y * near * .07);
    const r = (2.8 + near * 5) * unit;
    ctx.save();
    ctx.globalAlpha = (.48 + near * .43) * min(1, sin(PI * fall) * 4);
    ctx.translate(px, py);
    ctx.rotate(turn * .46 + sin(turn) * .59);
    ctx.scale(r, r * (.22 + .78 * Math.abs(cos(turn))));
    ctx.fillStyle = dark ? '#ffbb9c' : (i % 3 ? '#da836d' : '#ad503a');
    ctx.beginPath();
    ctx.moveTo(-1, 0);
    ctx.bezierCurveTo(-.36, -.74, .8, -.86, 1, -.23);
    ctx.lineTo(.76, -.02);
    ctx.quadraticCurveTo(1.26, .07, .66, .44);
    ctx.quadraticCurveTo(-.16, .64, -1, 0);
    ctx.fill();
    ctx.fillStyle = '#ffe2b88f';
    ctx.beginPath();
    ctx.moveTo(-.9, -.02);
    ctx.quadraticCurveTo(.61, -.85, .92, -.28);
    ctx.lineTo(.66, -.1);
    ctx.fill();
    ctx.restore();
  }
}

export const painters: Record<Scene, (frame: Frame) => void> = {
  space: orbit,
  aurora: northernLights,
  ink: petals,
  range: mountains,
  plain: f => waves(f, true),
  classic: (frame) => {
    if (frame.section) return silk(frame);
    const { ctx, w, h, time, x, y, task } = frame;
    // Light refracted through the glass. The compositor follows the pointer
    // without moving the editor, shifting the image or reading conversation text.
    const center = w * .56 + x * 10;
    const radius = min(h * .48, w * .35);
    for (let i = 0; i < 11; i++) {
      const phase = i * 2.4 + time * (.07 + .02 * (i % 3));
      const alpha = .5 + .5 * cos(time * 1.5 + i * 3.8);
      ctx.globalAlpha = .22 + alpha * .62;
      spark(ctx, center + cos(phase) * radius * (1 + .25 * sin(phase * 4)),
        h * .49 + sin(phase) * radius * .8 + y * 6, .6 + alpha * 1.8, task ? '#9957fe80' : '#608aff91');
    }
    ctx.globalAlpha = .5;
    glow(ctx, center + sin(time * .42) * radius * .63, h * .61 + cos(time * .58) * radius * .4,
      radius * .42, task ? '#d6a6ffaa' : '#e4fcffab');
  },
};

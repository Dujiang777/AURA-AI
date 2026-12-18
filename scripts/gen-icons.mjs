#!/usr/bin/env node
/**
 * AURA AI 图标生成器（零依赖）。
 * 用数学光栅化 + 自写 PNG 编码器生成全部尺寸的图标，避免引入 sharp 等原生依赖。
 * 输出：
 *   assets/logo.svg             矢量标志（与前端 LogoMark 同源）
 *   assets/icon-512.png         预览用大图
 *   apps/desktop/src-tauri/icons/*.png + icon.ico
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const ICON_DIR = join(ROOT, 'apps', 'desktop', 'src-tauri', 'icons');
const ASSET_DIR = join(ROOT, 'assets');

// ---------- PNG 编码 ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- 图形绘制 ----------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/** 圆角矩形内部判定：返回 0..1 覆盖率（用解析距离近似抗锯齿） */
function roundRectCoverage(px, py, margin, radius) {
  const lo = margin;
  const hi = 1 - margin;
  const cx = (lo + hi) / 2;
  const cy = (lo + hi) / 2;
  const hx = (hi - lo) / 2;
  const hy = (hi - lo) / 2;
  const dx = Math.abs(px - cx) - (hx - radius);
  const dy = Math.abs(py - cy) - (hy - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const dist = outside + Math.min(Math.max(dx, dy), 0) - radius;
  return 1 - smooth(-0.0015, 0.0015, dist);
}

/** 四角星（astroid）：|dx|^0.5 + |dy|^0.5 <= R^0.5 */
function starCoverage(px, py, cx, cy, R) {
  const dx = Math.abs(px - cx);
  const dy = Math.abs(py - cy);
  const f = Math.sqrt(dx / R) + Math.sqrt(dy / R);
  return 1 - smooth(0.985, 1.015, f);
}

function circleCoverage(px, py, cx, cy, r) {
  const d = Math.hypot(px - cx, py - cy);
  return 1 - smooth(r - 0.002, r + 0.002, d);
}

/** 单个采样点的 RGBA */
function sample(px, py) {
  const cover = roundRectCoverage(px, py, 0.035, 0.215);
  if (cover <= 0) return [0, 0, 0, 0];

  // 斜向渐变：#8b7bff -> #4cc9f0
  const t = clamp01((px * 0.55 + py * 0.85) / 1.4);
  let r = lerp(0x8b, 0x4c, t);
  let g = lerp(0x7b, 0xc9, t);
  let b = lerp(0xff, 0xf0, t);

  // 左上柔光
  const hl = Math.max(0, 1 - Math.hypot(px - 0.24, py - 0.18) / 0.62);
  const hla = hl * hl * 0.34;
  r = lerp(r, 255, hla);
  g = lerp(g, 255, hla);
  b = lerp(b, 255, hla);

  // 右下压暗，增加层次
  const sh = Math.max(0, Math.hypot(px - 1.05, py - 1.08) / 0.85 - 0.35);
  const sha = clamp01(sh) * 0.3;
  r = lerp(r, 0x24, sha);
  g = lerp(g, 0x2a, sha);
  b = lerp(b, 0x6a, sha);

  // 白色四角星 + 圆点（与 LogoMark 一致，整体居中并放大）
  const scale = 0.74;
  const sx = 0.5 - 0.5 * scale + 0.06 * 0; // 星心 x
  const sy = 0.455;
  const R = (6.9 / 24) * scale;
  const star = starCoverage(px, py, 0.492, sy, R);
  const dotX = 0.492 + (6.4 / 24) * scale;
  const dotY = sy + (8.7 / 24) * scale;
  const dot = circleCoverage(px, py, dotX, dotY, (1.5 / 24) * scale) * 0.88;
  const white = Math.max(star, dot);

  r = lerp(r, 255, white);
  g = lerp(g, 255, white);
  b = lerp(b, 255, white);
  return [r, g, b, Math.round(cover * 255)];
}

function render(size, ss = 4) {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = (x + (sx + 0.5) / ss) / size;
          const py = (y + (sy + 0.5) / ss) / size;
          const [sr, sg, sb, sa] = sample(px, py);
          const w = sa / 255;
          r += sr * w;
          g += sg * w;
          b += sb * w;
          a += sa;
        }
      }
      const n = ss * ss;
      const alpha = a / n;
      const wsum = a / 255 || 1;
      const i = (y * size + x) * 4;
      // 预乘还原，避免透明边缘发黑
      out[i] = alpha > 0 ? Math.round(r / wsum) : 0;
      out[i + 1] = alpha > 0 ? Math.round(g / wsum) : 0;
      out[i + 2] = alpha > 0 ? Math.round(b / wsum) : 0;
      out[i + 3] = Math.round(alpha);
    }
  }
  return out;
}

// ---------- ICO（内嵌 PNG，Vista+ 标准） ----------
function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + 16 * entries.length;
  entries.forEach((e, idx) => {
    const o = idx * 16;
    dir[o] = e.size >= 256 ? 0 : e.size;
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0;
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

// ---------- 输出 ----------
mkdirSync(ICON_DIR, { recursive: true });
mkdirSync(ASSET_DIR, { recursive: true });

const cache = new Map();
function pngOf(size) {
  if (!cache.has(size)) {
    const ss = size <= 64 ? 6 : size <= 128 ? 5 : 4;
    cache.set(size, encodePng(size, size, render(size, ss)));
  }
  return cache.get(size);
}

const pngTargets = {
  '32x32.png': 32,
  '128x128.png': 128,
  '128x128@2x.png': 256,
  'icon.png': 512,
  'Square30x30Logo.png': 30,
  'Square44x44Logo.png': 44,
  'Square71x71Logo.png': 71,
  'Square89x89Logo.png': 89,
  'Square107x107Logo.png': 107,
  'Square142x142Logo.png': 142,
  'Square150x150Logo.png': 150,
  'Square284x284Logo.png': 284,
  'Square310x310Logo.png': 310,
  'StoreLogo.png': 50,
};
for (const [name, size] of Object.entries(pngTargets)) {
  writeFileSync(join(ICON_DIR, name), pngOf(size));
}
writeFileSync(join(ASSET_DIR, 'icon-512.png'), pngOf(512));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const ico = buildIco(icoSizes.map((size) => ({ size, png: pngOf(size) })));
writeFileSync(join(ICON_DIR, 'icon.ico'), ico);

// 矢量标志（与前端 LogoMark 的星形路径一致）
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8b7bff"/>
      <stop offset="1" stop-color="#4cc9f0"/>
    </linearGradient>
    <radialGradient id="hl" cx="0.24" cy="0.18" r="0.62">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.34"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="36" y="36" width="952" height="952" rx="220" fill="url(#g)"/>
  <rect x="36" y="36" width="952" height="952" rx="220" fill="url(#hl)"/>
  <g transform="translate(512 465) scale(31.6) translate(-12 -9.5)">
    <path d="M12 2.6c.5 4.8 2.1 6.4 6.9 6.9-4.8.5-6.4 2.1-6.9 6.9-.5-4.8-2.1-6.4-6.9-6.9 4.8-.5 6.4-2.1 6.9-6.9Z" fill="#fff"/>
    <circle cx="18.4" cy="18.2" r="1.5" fill="#fff" opacity="0.86"/>
  </g>
</svg>
`;
writeFileSync(join(ASSET_DIR, 'logo.svg'), svg);

console.log(`icons written: ${Object.keys(pngTargets).length} png + icon.ico (${icoSizes.join('/')}) -> ${ICON_DIR}`);

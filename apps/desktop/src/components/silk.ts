import type { Frame } from './paintScene';

// Each fold spans two cubic splines. The curves move together, so the fine
// threads and the travelling highlights never slide off the underlying fabric.
type Edge = [number, number, number, number, number, number, number, number,
  number, number, number, number, number, number];

export function silk(frame: Frame) {
  const { ctx, w, h, preview, dark, time, x, y, task, section } = frame;
  if (section) {
    if (['tower', 'history', 'settings'].includes(section)) return rings(frame);
    if (['tools', 'workflows', 'mcp', 'models'].includes(section)) return traces(frame);
    if (['agents', 'skills', 'debate'].includes(section)) return braid(frame);
  }
  const t = time * .63;
  const k = task ? 1 : 0;
  const dx = 24 * Math.sin(t) + x * 27 - 38 * k;
  const dy = 13 * Math.sin(t * 1.4) + y * 13;
  const rise = 23 * Math.cos(t * .84) - 30 * k;
  ctx.scale(w / 1200, h / 360);
  if (preview) {
    ctx.scale(1.52, 1.24);
    ctx.translate(-399, 7);
  }
  const fold = (a: Edge, b: Edge, palette: string[], opacity: number) => {
    const mix = (i: number, p: number) => a[i] + (b[i] - a[i]) * p;
    const curve = (p: number) => {
      const m = (i: number) => mix(i, p);
      ctx.moveTo(m(0), m(1));
      ctx.bezierCurveTo(m(2), m(3), m(4), m(5), m(6), m(7));
      ctx.bezierCurveTo(m(8), m(9), m(10), m(11), m(12), m(13));
    };
    const fill = ctx.createLinearGradient(a[0], 0, 1220, 0);
    palette.forEach((color, i) => fill.addColorStop(i / (palette.length - 1), color));
    ctx.fillStyle = fill;
    ctx.globalAlpha = opacity;
    ctx.beginPath();
    curve(0);
    ctx.lineTo(b[12], b[13]);
    ctx.bezierCurveTo(b[10], b[11], b[8], b[9], b[6], b[7]);
    ctx.bezierCurveTo(b[4], b[5], b[2], b[3], b[0], b[1]);
    ctx.closePath();
    ctx.fill('evenodd');
    const threads = preview ? 18 : 58;
    for (let i = 0; i <= threads; i++) {
      const p = i / threads;
      const gleam = Math.pow(.5 + .5 * Math.cos(p * 9 - t * 1.3), 6);
      const rim = Math.pow(1 - p, 7) + Math.pow(p, 9);
      ctx.strokeStyle = i % 3 === 1 ? '#3a42e3' : '#ffffff';
      ctx.globalAlpha = opacity * (.09 + .42 * rim + .15 * gleam);
      ctx.lineWidth = preview ? 2 : i === 0 || i === threads ? 1.45 : .8;
      ctx.beginPath();
      curve(p);
      ctx.stroke();
    }
  };
  // A broad translucent back fold, a cobalt crest and a lit cyan underside.
  fold([115,218, 416,254, 502,4+rise, 768,105+dy, 1010,194, 1035,-44, 1272,-58],
    [115,305, 450,327, 482,95, 780,186, 1080,277, 1107,127, 1272,148],
    ['#b9dfff00','#85caff96','#4b75ff','#dfb0ff','#7067ff','#3345fc'], .51);
  fold([330,262, 620,262, 695+dx,18+dy, 875+dx,27+dy, 1044+dx,37+dy, 977,250+rise, 1240,146],
    [330,298, 655,290, 691+dx,129, 852+dx,120+dy, 1016+dx,111+dy, 955,322, 1240,232],
    ['#7eefff00','#50b8fc','#415bff','#8546ff','#5260ff','#1ce4ff'], dark ? .93 : .84);
  fold([160,335, 491,286, 515,101+rise, 757+dx,134+dy, 955,162, 971+dx,12, 1250,13],
    [160,350, 481,331, 585,94+dy, 758,77+rise, 941,59, 973+dx,300, 1250,128],
    ['#e4ebff00','#89e1ff','#4dd8fb','#2782ff','#7049ff','#c3aaff','#6746ef'], .81);
  fold([285,352, 543,340, 549,17+dy, 803+dx,104+dy, 1006,174+dy, 1048+dx,82+rise, 1270,55],
    [285,372, 493,331, 580,104+rise, 795+dx,179+dy, 978,242, 1130,158, 1270,234],
    ['#f7fbff00','#b1ebff','#658aff','#2847fc','#4435e7','#804dff','#e29bff'], .82);
  fold([321,259, 565,262, 533+dx,43+rise, 777,132+dy, 954,197, 1104,62+dy, 1260,87],
    [321,327, 607,360, 636+dx,77, 853,206+dy, 1050,332, 1177,325, 1260,182],
    ['#f0faff00','#39beff','#5cf3ff','#447aff','#8267ff','#3b3ff7'], .82);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 54; i++) {
    const a = i * 127.1;
    const u = 550 + (i * 181 % 670) + Math.sin(a + t) * 22;
    const v = 121 + 101 * Math.cos(a * 5.6 + t * .42);
    ctx.beginPath();
    ctx.globalAlpha = .44 + .42 * Math.sin(t * 2 + a);
    ctx.arc(u, v, i % 7 === 0 ? 2 : 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
}

const tau = 2 * Math.PI;
function rings({ ctx, w, h, time, x, y, dark, section }: Frame) {
  const tone = dark ? '#b0cdff' : '#495bd7';
  ctx.translate(w * .68 + x * 16, h * .54 + y * 6);
  ctx.rotate(-.21);
  ctx.scale(1, .43);
  ctx.strokeStyle = tone;
  ctx.fillStyle = tone;
  const speed = section === 'tower' ? .61 : .3;
  for (let i = 0; i < 15; i++) {
    const radius = 42 + 15 * i;
    ctx.beginPath();
    ctx.globalAlpha = i % 3 === 0 ? .65 : .28;
    ctx.lineWidth = i % 3 === 0 ? 1.6 : 1;
    ctx.arc(0, 0, radius, 0, tau);
    ctx.stroke();
    const theta = time * speed + i * 19.26;
    ctx.beginPath();
    ctx.lineWidth = 6;
    ctx.globalAlpha = .73;
    ctx.arc(0, 0, radius, theta, theta + .44);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(radius * Math.cos(theta + .44), radius * Math.sin(theta + .44), 4, 8, 0, 0, tau);
    ctx.fill();
  }
}

function traces({ ctx, w, h, time, x, dark, section }: Frame) {
  ctx.translate(w * .63 + x * 12, h * .41);
  const teal = section === 'workflows' || section === 'mcp';
  ctx.strokeStyle = dark ? '#90dfff' : teal ? '#009a91' : '#3976ef';
  ctx.lineWidth = 1.2;
  for (let i = -6; i < 7; i++) {
    const start = i * 12;
    const turn = i * 19 - 100;
    const delta = i % 3 === 0 ? 52 : -45;
    ctx.beginPath();
    ctx.moveTo(-390, start);
    ctx.lineTo(turn, start);
    ctx.lineTo(turn + 62, start + delta);
    ctx.lineTo(340, start + delta);
    ctx.setLineDash([]);
    ctx.globalAlpha = .33;
    ctx.stroke();
    ctx.globalAlpha = .95;
    ctx.setLineDash([25, 384]);
    ctx.lineDashOffset = -time * 85 + 113 * i;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(turn + 62, start + delta, 2.8, 0, tau);
    ctx.stroke();
  }
}

function braid({ ctx, w, h, time, y, dark, section }: Frame) {
  ctx.translate(w * .6, h * .425 + y * 6);
  ctx.rotate(-.08);
  const turns = section === 'debate' ? 2 : 3;
  for (let curve = 0; curve < turns; curve++) {
    ctx.strokeStyle = (dark ? ['#ce9fff', '#86f3ff', '#829bff'] : ['#6a44fd', '#0096c2', '#5950fb'])[curve];
    for (let i = 0; i < 16; i++) {
      ctx.beginPath();
      ctx.globalAlpha = i === 0 ? .9 : .42;
      const phase = time * .8 + curve * tau / turns + i * .062;
      for (let j = -350; j <= 390; j += 5) {
        const fade = Math.exp(-((j / 233) ** 2));
        ctx.lineTo(j, Math.sin(j * .022 + phase) * (51 - i) * fade + (i - 8) * .9);
      }
      ctx.stroke();
    }
  }
}

import type { OpsServiceId } from '@/src/lib/ops/types';
import { between, ready, rounded, type Actor, type World } from './world';

/*
 * One small Kheaw in the town: walking, working and eating while its service is
 * well, asleep while there is nothing to report, and in a hard hat with a
 * spanner when its service is down. The unit is the width of one worker and the
 * origin is its feet.
 */

type Point = readonly [number, number];
type Job = 'chart' | 'hammer' | 'paper' | 'laptop' | 'coin' | 'box' | 'watch' | 'phone';
type Food = 'onigiri' | 'boba' | 'ramen' | 'donut';
type Mood = 'walk' | 'work' | 'eat' | 'dance' | 'gasp' | 'run' | 'fix' | 'cheer' | 'rest';

/** Where it walks from and to (from the middle of its tile), the colour of its hands, its job and its favourite food. */
export const LIFE: Readonly<Record<OpsServiceId, readonly [Point, Point, readonly [number, number, number], Job, Food]>> = {
  price: [[0.42, -0.26], [0.42, 0.4], [196, 190, 40], 'chart', 'onigiri'],
  chart: [[0.42, -0.04], [0.42, 0.42], [62, 196, 180], 'hammer', 'boba'],
  options: [[-0.3, 0.42], [0.36, 0.42], [96, 176, 208], 'chart', 'donut'],
  news: [[0.42, -0.26], [0.42, 0.32], [226, 140, 50], 'paper', 'ramen'],
  gemini: [[0.42, -0.02], [0.42, -0.4], [164, 92, 216], 'laptop', 'donut'],
  pay: [[-0.08, 0.42], [0.4, 0.42], [222, 92, 150], 'coin', 'onigiri'],
  db: [[-0.2, 0.42], [0.38, 0.42], [66, 108, 222], 'box', 'ramen'],
  cron: [[-0.3, 0.42], [0.4, 0.42], [196, 206, 190], 'watch', 'boba'],
  web: [[-0.34, 0.38], [0.3, 0.38], [64, 204, 96], 'phone', 'donut'],
};

export interface Life { q: number; to: number; dir: 1 | -1; step: number; mood: Mood; left: number; n: number; t: number; broken: boolean }

const NEXT: readonly Mood[] = ['walk', 'work', 'walk', 'eat', 'walk', 'work', 'dance'];
const FIRST: readonly Mood[] = ['work', 'walk', 'eat', 'walk', 'work', 'dance', 'walk', 'eat', 'work'];

export const newLife = (i: number): Life => ({ q: 0.5, to: 0.5, dir: 1, step: i * 2, mood: FIRST[i % FIRST.length]!, left: 2 + i * 0.9, n: i, t: 0, broken: false });

export function live(life: Life, actor: Actor, dt: number): void {
  const down = actor.level === 'down';
  life.t += dt;
  if (actor.level === 'none') { life.mood = 'rest'; life.broken = false; return; }
  if (life.mood === 'rest') { life.mood = 'walk'; life.left = 0; }
  if (down && !life.broken) { life.broken = true; life.mood = 'gasp'; life.left = 0.9; life.t = 0; }
  if (!down && life.broken) { life.broken = false; life.mood = 'cheer'; life.left = 3.4; life.t = 0; }
  life.left -= dt;
  if (life.mood === 'gasp' && life.left < 0) { life.mood = 'run'; life.to = 0.5; life.t = 0; }
  if (life.mood === 'run' && Math.abs(life.q - 0.5) < 0.02) { life.mood = 'fix'; life.t = 0; }
  if (!life.broken && life.left < 0) {
    life.n += 1;
    life.mood = NEXT[life.n % NEXT.length]!;
    life.t = 0;
    life.left = life.mood === 'walk' ? 9 : life.mood === 'work' ? between(6, 9) : life.mood === 'eat' ? between(5.5, 7) : 3.6;
    if (life.mood === 'walk') life.to = life.q > 0.5 ? between(0, 0.25) : between(0.75, 1);
  }
  if (life.mood === 'walk' || life.mood === 'run') {
    const slow = actor.level === 'slow';
    const pace = (life.mood === 'run' ? 1.1 : slow ? 0.13 : 0.24) * dt;
    const d = life.to - life.q;
    if (Math.abs(d) <= pace) {
      life.q = life.to;
      if (life.mood === 'walk') life.left = 0;
    } else {
      life.dir = d < 0 ? -1 : 1;
      life.q += life.dir * pace;
    }
    life.step += dt * (life.mood === 'run' ? 17 : slow ? 6 : 10);
  }
}

const { sin, cos, abs, max, floor } = Math;

export function drawWorker(x: CanvasRenderingContext2D, world: World, actor: Actor, life: Life, U: number, Q: number, z: number, flip: boolean): void {
  const [, , [hr, hg, hb], job, food] = LIFE[actor.id];
  const skin = `rgb(${hr},${hg},${hb})`;
  const shade = `rgb(${hr * 0.72 | 0},${hg * 0.72 | 0},${hb * 0.72 | 0})`;
  const { mood, t: T } = life;
  const slow = actor.level === 'slow';
  const D = flip ? -1 : 1;
  let frame = 0; let hop = 0; let rot = 0; let sx = 1; let sy = 1; let moving = false;
  let left: Point = [-0.42, -0.3];
  let right: Point = [0.42, -0.3];

  if (mood === 'walk' || mood === 'run') {
    moving = true;
    hop = abs(sin(life.step)) * 0.09;
    rot = sin(life.step) * 0.07 + (mood === 'run' ? 0.12 : 0);
    frame = mood === 'run' || slow ? 2 : 0;
    left = [-0.42, -0.3 + sin(life.step) * 0.07];
    right = [0.42, -0.3 - sin(life.step) * 0.07];
  } else if (mood === 'work') {
    const w = T * 5;
    frame = slow ? 2 : T % 4 > 3.4 ? 1 : 0;
    rot = sin(w * 0.5) * 0.03;
    sy = 1 + sin(w) * 0.02;
  } else if (mood === 'eat') {
    const c = T % 1.7;
    frame = c < 0.5 ? 3 : 4;
    sy = 1 + (c > 0.5 ? sin(T * 16) * 0.03 : 0);
    sx = 2 - sy;
  } else if (mood === 'dance') {
    frame = 1; hop = abs(sin(T * 6)) * 0.16; rot = sin(T * 6) * 0.2;
    left = [-0.5, -0.55 - sin(T * 12) * 0.08];
    right = [0.5, -0.55 + sin(T * 12) * 0.08];
  } else if (mood === 'gasp') {
    frame = 3; hop = max(0, sin(Math.min(1, T / 0.45) * 3.14)) * 0.34;
    left = [-0.4, -0.62]; right = [0.4, -0.62];
  } else if (mood === 'cheer') {
    frame = 1; hop = abs(sin(T * 7)) * 0.3; rot = sin(T * 3.5) * 0.12;
    left = [-0.46, -0.78]; right = [0.46, -0.78];
  } else if (mood === 'rest') {
    sy = 1 + sin(T * 1.6) * 0.025;
    left = [-0.36, -0.16]; right = [0.36, -0.16];
  }
  const fixing = mood === 'fix';
  const swing = (T * 7.5) % 6.283;
  const strike = fixing ? max(0, sin(swing)) : 0;
  if (fixing) {
    frame = T % 5 > 3.9 ? 2 : 5;
    rot = 0.05 + strike * 0.05; sy = 1 - strike * 0.05;
    left = [-0.34, -0.24]; right = [0.46, -0.34 - strike * 0.36];
  }

  const fill = (c: string, a: number, b: number, w: number, h: number, r = 0.03) => { x.fillStyle = c; rounded(x, a, b, w, h, r); x.fill(); };
  const line = (c: string, w: number, ...points: Point[]) => { x.strokeStyle = c; x.lineWidth = w; x.beginPath(); for (const p of points) x.lineTo(p[0], p[1]); x.stroke(); };
  const dot = (c: string, a: number, b: number, r: number) => { x.fillStyle = c; x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); };
  const oval = (c: string, a: number, b: number, rx: number, ry: number, end = 7) => { x.fillStyle = c; x.beginPath(); x.ellipse(a, b, rx, ry, 0, 0, end); x.fill(); };
  const hand = (p: Point, r = 0.095) => {
    x.fillStyle = skin; x.strokeStyle = shade; x.lineWidth = 0.02;
    x.beginPath(); x.arc(p[0] * D, p[1] - hop, r, 0, 7); x.fill(); x.stroke();
  };

  x.save();
  x.translate(U, Q); x.scale(z, z);
  x.lineCap = x.lineJoin = 'round';
  if (mood === 'rest') x.globalAlpha = 0.72;
  oval(`rgba(0,0,0,${0.46 - hop * 0.7})`, 0, 0.01, 0.4 - hop * 0.3, 0.12);
  if (fixing) {
    fill('#b8322f', -0.86, -0.2, 0.34, 0.2);
    x.strokeStyle = '#e9efe9'; x.lineWidth = 0.035;
    x.beginPath(); x.arc(-0.69, -0.2, 0.08, 3.14, 6.28); x.stroke();
    x.fillStyle = '#ffd84a'; x.fillRect(-0.72, -0.13, 0.06, 0.05);
  }
  for (const g of [-1, 1]) {
    const phase = life.step + (g > 0 ? 3.14 : 0);
    oval(shade, g * 0.17 + (moving ? sin(phase) : 0) * 0.1 * D, -0.02 - max(0, moving ? cos(phase) : 0) * 0.1 - hop * 0.6, 0.12, 0.075);
  }
  x.save();
  x.translate(0, -0.03 - hop); x.rotate(rot * D); x.scale(flip ? -sx : sx, sy);
  const asleep = world.art.asleep[actor.id];
  const walker = world.art.walker[actor.id];
  if (mood === 'rest') { if (ready(asleep)) x.drawImage(asleep, -0.5, -0.97, 1, 0.986); }
  else if (ready(walker)) x.drawImage(walker, frame * 140, 0, 140, 138, -0.5, -0.97, 1, 0.986);
  if (fixing || mood === 'run') {
    x.fillStyle = '#ffc62e'; x.beginPath(); x.ellipse(0, -0.66, 0.33, 0.2, 0, 3.14, 6.283); x.fill();
    fill('#e89f10', -0.4, -0.68, 0.8, 0.065);
    fill('#fff3c4', -0.045, -0.86, 0.09, 0.18);
  }
  x.restore();

  const w = T * 5;
  if (mood === 'work') {
    if (job === 'chart') {
      fill('#f3f7f2', -0.24, -0.4, 0.48, 0.34);
      const p: Point[] = Array.from({ length: 8 }, (_, i) => [-0.19 + i * 0.054, -0.2 - i * 0.012 + sin(i * 1.7 + T * 2) * 0.05]);
      line('#14a866', 0.035, ...p);
      hand([-0.26, -0.2]);
      const e = p[floor((T * 4) % 8)]!;
      line('#ff8a3d', 0.045, [e[0] + 0.03, e[1]], [e[0] + 0.16, e[1] - 0.15]);
      hand([D * (e[0] + 0.17), e[1] - 0.13]);
    } else if (job === 'hammer') {
      const h = abs(sin(w));
      fill('#ec6058', 0.02, -0.13, 0.13, 0.13); fill('#37c98a', 0.17, -0.24, 0.13, 0.24); fill('#37c98a', -0.13, -0.19, 0.12, 0.19);
      line('#b07a45', 0.055, [0.42, -0.34 - h * 0.18], [0.27, -0.44 - h * 0.1]);
      x.save(); x.translate(0.26, -0.45 - h * 0.1); x.rotate(-0.55 + h * 0.5); fill('#dfe6e2', -0.1, -0.05, 0.2, 0.1); x.restore();
      hand([0.43 * D, -0.33 - h * 0.18]); hand([-0.36 * D, -0.2]);
    } else if (job === 'paper') {
      const o = sin(w * 0.3) * 0.02;
      fill('#eef3ec', -0.36, -0.4 + o, 0.35, 0.36, 0.02); fill('#dbe4da', 0.01, -0.4 + o, 0.35, 0.36, 0.02); fill('#ff8a3d', -0.31, -0.36 + o, 0.25, 0.09, 0.01);
      for (let i = 0; i < 3; i++) {
        line('#7c8d82', 0.02, [-0.3, -0.22 + i * 0.055 + o], [-0.07, -0.22 + i * 0.055 + o]);
        line('#7c8d82', 0.02, [0.07, -0.33 + i * 0.075 + o], [0.3 - i * 0.05, -0.33 + i * 0.075 + o]);
      }
      hand([-0.38, -0.2 + o]); hand([0.38, -0.2 + o]);
    } else if (job === 'laptop') {
      fill('#c9d3ce', -0.27, -0.33, 0.54, 0.29); fill('#8f7bea', -0.05, -0.22, 0.1, 0.08, 0.04); fill('#9aa8a1', -0.33, -0.06, 0.66, 0.06, 0.02);
      hand([-0.2, -0.09 - max(0, sin(w * 3)) * 0.05], 0.08); hand([0.2, -0.09 - max(0, sin(w * 3 + 2)) * 0.05], 0.08);
    } else if (job === 'coin') {
      const p = (T * 1.1) % 1;
      x.strokeStyle = '#c98d16'; x.lineWidth = 0.03;
      oval('#ffcf4d', 0.3 * D, -0.36 - sin(p * 3.14) * 0.62, 0.1 * max(0.18, abs(sin(p * 12))), 0.1); x.stroke();
      hand([0.34, -0.24 + (p < 0.1 || p > 0.9 ? 0.04 : 0)]);
      x.strokeStyle = '#c98d16'; x.lineWidth = 0.03;
      for (let i = 0; i < 3; i++) { oval('#ffc13b', -0.34 * D, -0.05 - i * 0.055, 0.12, 0.045); x.stroke(); }
      hand([-0.3, -0.24]);
    } else if (job === 'box') {
      const l = (1 + sin(w * 0.55)) / 2 * 0.24;
      fill('#c99257', -0.2, -0.32 - l, 0.4, 0.29); fill('#e4b77e', -0.045, -0.32 - l, 0.09, 0.29, 0.01);
      hand([-0.24, -0.16 - l]); hand([0.24, -0.16 - l]);
    } else if (job === 'watch') {
      dot('#e9efe9', 0.2 * D, -0.24, 0.19); dot('#24332b', 0.2 * D, -0.24, 0.15); fill('#e9efe9', 0.2 * D - 0.035, -0.5, 0.07, 0.08, 0.02);
      line('#d4ff00', 0.035, [0.2 * D, -0.24], [0.2 * D + sin(T * 3) * 0.11, -0.24 - cos(T * 3) * 0.11]);
      hand([0.4, -0.17]); hand([-0.4, -0.3 + sin(w * 0.6) * 0.04]);
    } else {
      fill('#16221b', -0.13, -0.44, 0.26, 0.4, 0.05); fill('#8ff0ad', -0.095, -0.4, 0.19, 0.31, 0.02);
      for (let i = 0; i < 3; i++) fill('#1f6f41', -0.07, -0.37 + ((i * 0.1 + T * 0.12) % 0.28), 0.07 + i * 0.03, 0.035, 0.01);
      hand([-0.17, -0.2]); hand([0.13, -0.2 - max(0, sin(w * 1.4)) * 0.08], 0.08);
    }
  } else if (mood === 'eat') {
    const c = T % 1.7;
    const b = c < 0.5 ? sin(c / 0.5 * 3.14) : 0;
    const y = -0.2 - b * 0.13;
    if (food === 'onigiri') {
      x.fillStyle = '#fbfdf9'; x.beginPath(); x.moveTo(0, y - 0.2);
      x.quadraticCurveTo(0.23, y + 0.02, 0.17, y + 0.12); x.lineTo(-0.17, y + 0.12); x.quadraticCurveTo(-0.23, y + 0.02, 0, y - 0.2); x.fill();
      fill('#1d2b22', -0.075, y - 0.01, 0.15, 0.13, 0.01);
      hand([-0.2, y + 0.03]); hand([0.2, y + 0.03]);
    } else if (food === 'ramen') {
      for (let i = 0; i < 3; i++) {
        const p = (T * 0.6 + i / 3) % 1;
        x.strokeStyle = `rgba(255,255,255,${0.5 * (1 - p)})`; x.lineWidth = 0.03;
        x.beginPath(); x.moveTo(-0.12 + i * 0.12, -0.28 - p * 0.25); x.quadraticCurveTo(-0.06 + i * 0.12, -0.34 - p * 0.25, -0.12 + i * 0.12, -0.4 - p * 0.25); x.stroke();
      }
      if (b > 0.1) for (let i = 0; i < 3; i++) line('#ffe2a0', 0.022, [-0.04 + i * 0.035, -0.46], [-0.05 + i * 0.04, -0.2]);
      oval('#e2574c', 0, -0.22, 0.25, 0.2, 3.14); oval('#ffd98f', 0, -0.22, 0.25, 0.06);
      dot('#fff', -0.08, -0.23, 0.05); dot('#ffb02e', -0.08, -0.23, 0.025);
      line('#a86a3a', 0.025, [0.34 * D, -0.5 - b * 0.05], [0.06 * D, -0.24 - b * 0.14]);
      hand([-0.27, -0.13]); hand([0.33, -0.42 - b * 0.06]);
    } else if (food === 'donut') {
      x.strokeStyle = '#e0a766'; x.lineWidth = 0.125; x.beginPath(); x.arc(0, y, 0.11, 0, 7); x.stroke();
      x.strokeStyle = '#ff8fc1'; x.lineWidth = 0.08; x.beginPath(); x.arc(0, y - 0.01, 0.11, 0, 7); x.stroke();
      hand([-0.21, y + 0.03]); hand([0.21, y + 0.03]);
    } else {
      x.fillStyle = '#d9a878'; x.beginPath(); x.moveTo(-0.12, y - 0.12); x.lineTo(0.12, y - 0.12); x.lineTo(0.09, y + 0.17); x.lineTo(-0.09, y + 0.17); x.fill();
      fill('#f4f7f2', -0.14, y - 0.16, 0.28, 0.05, 0.02);
      for (let i = 0; i < 5; i++) dot('#3a2418', -0.05 + (i % 3) * 0.05, y + 0.13 - floor(i / 3) * 0.05, 0.022);
      line('#ff6f9c', 0.035, [0.03, y - 0.15], [0, y - 0.3]);
      hand([-0.16, y + 0.04]); hand([0.16, y + 0.04]);
    }
    if (c > 0.5 && c < 1.2) for (let i = 0; i < 4; i++) { const p = (c - 0.5) / 0.7; dot(`rgba(255,240,205,${1 - p})`, (i - 1.5) * 0.13 * (0.6 + p), -0.34 + p * p * 0.32, 0.017); }
  } else if (fixing) {
    line('#aeb9b3', 0.075, [0.3 * D, -0.34 - strike * 0.4], [0.62 * D, -0.2 - strike * 0.4]);
    x.save(); x.translate(0.64 * D, -0.18 - strike * 0.44); x.rotate((-0.5 + strike * 0.6) * D);
    x.strokeStyle = '#cfd8d3'; x.lineWidth = 0.065; x.beginPath(); x.arc(0.05 * D, 0, 0.085, D > 0 ? 0.9 : 4, D > 0 ? 5.4 : 8.5); x.stroke(); x.restore();
    hand(right); hand(left);
    if (swing > 3.1 && swing < 4.6) {
      const p = (swing - 3.1) / 1.5;
      for (let i = 0; i < 7; i++) {
        const a = -2.8 + i * 0.42;
        const r = 0.06 + p * 0.34;
        x.fillStyle = `rgba(255,${200 + i * 6},90,${1 - p})`;
        x.fillRect(0.76 * D + cos(a) * r, -0.1 + sin(a) * r, 0.045, 0.045);
      }
    }
  } else { hand(left); hand(right); }

  if (mood === 'run') for (let i = 0; i < 3; i++) { const p = (T * 3 + i / 3) % 1; dot(`rgba(210,225,215,${0.4 * (1 - p)})`, -D * life.dir * (0.4 + p * 0.4), -0.04 - p * 0.08, 0.05 + p * 0.06); }
  feeling(x, life, slow, D, hop);
  x.restore();
}

/** What floats over its head. */
function feeling(x: CanvasRenderingContext2D, life: Life, slow: boolean, D: 1 | -1, hop: number): void {
  const { mood, t: T } = life;
  if (mood === 'eat') {
    for (let i = 0; i < 2; i++) {
      const p = (T * 0.55 + i * 0.5) % 1;
      const q = 0.07 + p * 0.04;
      const X = 0.36 * D + sin(p * 6 + i) * 0.06;
      const Y = -0.98 - p * 0.34;
      x.fillStyle = `rgba(255,104,140,${1 - p * p})`;
      x.beginPath(); x.moveTo(X, Y + q);
      x.bezierCurveTo(X - q * 2, Y - q * 0.4, X - q * 0.7, Y - q * 1.6, X, Y - q * 0.4);
      x.bezierCurveTo(X + q * 0.7, Y - q * 1.6, X + q * 2, Y - q * 0.4, X, Y + q); x.fill();
    }
  } else if (mood === 'cheer') {
    for (let i = 0; i < 3; i++) {
      const a = T * 2.4 + i * 2.094;
      const X = cos(a) * 0.55;
      const Y = -0.9 + sin(a) * 0.22 - hop;
      x.fillStyle = '#ffe04a'; x.beginPath();
      for (let j = 0; j < 10; j++) { const r = j % 2 ? 0.034 : 0.086; const b = j * 0.628 - 1.57; x.lineTo(X + cos(b) * r, Y + sin(b) * r); }
      x.fill();
    }
  } else if (mood === 'dance') {
    x.strokeStyle = x.fillStyle = '#d4ff00'; x.lineWidth = 0.03;
    for (let i = 0; i < 2; i++) {
      const p = (T * 0.6 + i * 0.5) % 1;
      const X = (i ? 1 : -1) * 0.42 + sin(p * 7) * 0.05;
      const Y = -0.95 - p * 0.3;
      x.globalAlpha = 1 - p;
      x.beginPath(); x.arc(X, Y, 0.055, 0, 7); x.fill();
      x.beginPath(); x.moveTo(X + 0.05, Y); x.lineTo(X + 0.05, Y - 0.2); x.lineTo(X + 0.14, Y - 0.16); x.stroke();
    }
    x.globalAlpha = 1;
  } else if (mood === 'rest') {
    x.strokeStyle = '#b7c7be'; x.lineWidth = 0.035;
    for (let i = 0; i < 2; i++) {
      const p = (T * 0.35 + i * 0.5) % 1;
      const s = 0.05 + p * 0.05;
      const X = 0.34 + p * 0.2;
      const Y = -0.95 - p * 0.34;
      x.globalAlpha = 1 - p;
      x.beginPath(); x.moveTo(X, Y); x.lineTo(X + s, Y); x.lineTo(X, Y + s); x.lineTo(X + s, Y + s); x.stroke();
    }
    x.globalAlpha = 1;
  } else if (slow && mood === 'walk') {
    const p = (T * 0.8) % 1;
    x.fillStyle = `rgba(143,220,255,${1 - p})`;
    x.beginPath(); x.ellipse(0.4 * D, -0.82 + p * 0.22, 0.035, 0.055, 0, 0, 7); x.fill();
  }
}

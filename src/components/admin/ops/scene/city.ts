import type { OpsServiceId } from '@/src/lib/ops/types';
import {
  advance, clipText, fit, font, LEVEL_HEX, LIME, LOST, mascot, overlap, rgba, rounded, SENT,
  type Actor, type Box, type Rgb, type World,
} from './world';
import { drawWorker, LIFE, live, newLife, type Life } from './worker';

/*
 * เมืองน้องเขียว. The server stands in the square; each service has a building and
 * a small Kheaw who lives there. The ninth building sits on its own annex at the
 * right-hand corner, which adds no width because the town is drawn on a slant.
 */

type P2 = readonly [number, number];
type Project = (X: number, Y: number, Z?: number) => P2;

const AT: Readonly<Record<OpsServiceId, P2>> = {
  gemini: [-1, -1], pay: [0, -1], cron: [1, -1], chart: [-1, 0], db: [1, 0], price: [-1, 1], news: [0, 1], web: [1, 1], options: [2, 0],
};
const TOP: Readonly<Record<OpsServiceId, number>> = {
  gemini: 0.92, pay: 0.56, cron: 0.74, chart: 0.66, db: 0.6, price: 0.62, news: 0.42, web: 0.66, options: 0.6,
};
/** The annex is behind the database, so its road goes round by the street. */
const ROAD: Partial<Record<OpsServiceId, readonly P2[]>> = { options: [[0.36, 0.36], [0.5, 0.5], [1.5, 0.5], [1.86, 0.14]] };
const K = 0.56;

const roadOf = (id: OpsServiceId): readonly P2[] => ROAD[id] ?? [[AT[id][0] * 0.3, AT[id][1] * 0.3], [AT[id][0] * 0.74, AT[id][1] * 0.74]];

/** A place along the road: 0 at the building, 1 at the server. */
function onRoad(id: OpsServiceId, w: number): P2 {
  const road = roadOf(id);
  const legs = road.slice(1).map((p, i) => Math.hypot(p[0] - road[i]![0], p[1] - road[i]![1]));
  let left = (1 - Math.max(0, Math.min(1, w))) * legs.reduce((sum, leg) => sum + leg, 0);
  for (let i = 0; i < legs.length; i++) {
    if (left <= legs[i]! || i === legs.length - 1) {
      const k = Math.min(1, left / legs[i]!);
      const [p, q] = [road[i]!, road[i + 1]!];
      return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    }
    left -= legs[i]!;
  }
  return road[0]!;
}

export function cityHeight(width: number): number {
  return Math.max(330, Math.min(width * 0.74, 610));
}

export function createCity() {
  const lives: Record<string, Life> = {};

  return function draw(canvas: HTMLCanvasElement, world: World, t: number, dt: number): void {
    const stage = fit(canvas, cityHeight(canvas.clientWidth));
    if (!stage || stage.w < 40) return;
    const { x, w, h } = stage;
    const a = Math.min(w / 5.95, h / 4.35);
    const cx = w / 2;
    const cy = h / 2 + a * 0.24;
    const lights = advance(world, dt);
    const I: Project = (X, Y, Z = 0) => [cx + (X - Y) * a, cy + (X + Y) * K * a - Z * a];

    const poly = (points: readonly P2[], fill: string | null, stroke?: string | null, width = 1) => {
      x.beginPath(); for (const p of points) x.lineTo(p[0], p[1]); x.closePath();
      if (fill) { x.fillStyle = fill; x.fill(); }
      if (stroke) { x.strokeStyle = stroke; x.lineWidth = width; x.stroke(); }
    };
    const line = (points: readonly P2[], c: string, width = 1) => {
      x.beginPath(); for (const p of points) x.lineTo(p[0], p[1]); x.strokeStyle = c; x.lineWidth = width; x.stroke();
    };
    // A building whose service is down is tinted red; one with nothing to say is grey.
    let mood: Actor['level'] = 'ok';
    const shade = (c: Rgb, f: number) => {
      const grey = (c[0] + c[1] + c[2]) / 3;
      const m = mood === 'down' ? [c[0] * 0.35 + 110, c[1] * 0.22 + 22, c[2] * 0.22 + 24]
        : mood === 'none' ? c.map((v) => (v * 0.25 + grey * 0.75) * 0.62) : c;
      return `rgb(${m.map((v) => Math.min(255, v * f) | 0).join(',')})`;
    };
    const box = (X: number, Y: number, Z: number, W: number, D: number, H: number, c: Rgb, stroke?: string) => {
      const u = W / 2; const v = D / 2; const z = Z + H;
      poly([I(X - u, Y + v, z), I(X + u, Y + v, z), I(X + u, Y + v, Z), I(X - u, Y + v, Z)], shade(c, 0.66));
      poly([I(X + u, Y + v, z), I(X + u, Y - v, z), I(X + u, Y - v, Z), I(X + u, Y + v, Z)], shade(c, 0.42));
      poly([I(X - u, Y - v, z), I(X + u, Y - v, z), I(X + u, Y + v, z), I(X - u, Y + v, z)], shade(c, 1), stroke, 1.3);
    };

    // Ground.
    let g = x.createRadialGradient(cx, cy, 0, cx, cy, w * 0.6);
    g.addColorStop(0, '#14251b'); g.addColorStop(1, 'rgba(8,13,10,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    const e = 1.42;
    box(1.92, 0.1, -0.17, 1, 1.12, 0.17, [17, 31, 23], '#2b4335');
    box(0, 0, -0.17, e * 2, e * 2, 0.17, [17, 31, 23], '#2b4335');
    for (let i = -1.2; i < 1.3; i += 0.4) { line([I(i, -e), I(i, e)], '#ffffff08'); line([I(-e, i), I(e, i)], '#ffffff08'); }
    g = x.createRadialGradient(cx, cy, 0, cx, cy, a * 1.5);
    g.addColorStop(0, 'rgba(212,255,0,.16)'); g.addColorStop(1, 'rgba(212,255,0,0)');
    x.save(); poly([I(-e, -e), I(e, -e), I(e, e), I(-e, e)], null); x.clip(); x.fillStyle = g; x.fillRect(0, 0, w, h); x.restore();

    // Roads, and the lights on them.
    for (const actor of world.actors) {
      const road = roadOf(actor.id).map((p) => I(p[0], p[1]));
      const broken = actor.level === 'down';
      x.lineJoin = 'round';
      line(road, '#1d3026', a * 0.13);
      x.setLineDash(broken || actor.level === 'none' ? [4, 5] : []);
      line(road, broken ? LEVEL_HEX.down : actor.level === 'slow' ? LEVEL_HEX.slow : actor.level === 'none' ? '#4a5a51' : rgba(LIME, 0.16 + (world.hit[actor.id] ?? 0) * 0.6), 1.4);
      x.setLineDash([]);
    }
    const drawLights = () => {
      for (const light of lights) {
        const c = light.ok ? SENT : LOST;
        for (let j = 6; j >= 0; j--) {
          const p = onRoad(light.id, light.w + light.d * j * 0.05);
          const [X, Y] = I(p[0], p[1], 0.07);
          if (j) { x.fillStyle = rgba(c, 0.32 - j * 0.045); x.beginPath(); x.arc(X, Y, a * 0.05, 0, 7); x.fill(); continue; }
          const r = Math.max(3.4, a * 0.045);
          const glow = x.createRadialGradient(X, Y, 0, X, Y, r * 4);
          glow.addColorStop(0, rgba(c, 0.6)); glow.addColorStop(1, rgba(c, 0));
          x.fillStyle = glow; x.fillRect(X - r * 4, Y - r * 4, r * 8, r * 8);
          x.fillStyle = rgba(c, 1); x.beginPath(); x.arc(X, Y, r, 0, 7); x.fill();
          x.fillStyle = '#fff'; x.beginPath(); x.arc(X, Y, r * 0.5, 0, 7); x.fill();
        }
      }
    };

    const kit: Kit = { x, a, t, I, poly, line, box, shade };
    world.spots = world.actors.map((actor) => { const [X, Y] = I(...AT[actor.id], 0.2); return { id: actor.id, x: X, y: Y }; });
    const depth = (id: OpsServiceId) => AT[id][0] + AT[id][1];
    const square = () => {
      box(0, 0, 0, 0.76, 0.76, 0.09, [52, 84, 48], '#d4ff00');
      const [X, Y] = I(0, 0, 0.09);
      for (const wave of world.waves) {
        if (wave.t < 0) continue;
        x.strokeStyle = rgba(wave.c, 1 - wave.t / 1.3); x.lineWidth = 2.5;
        x.beginPath(); x.ellipse(X, Y, a * (0.4 + wave.t * 1.5), a * (0.4 + wave.t * 1.5) * K, 0, 0, 7); x.stroke();
      }
      x.fillStyle = '#0006'; x.beginPath(); x.ellipse(X, Y, a * 0.42, a * 0.2, 0, 0, 7); x.fill();
      mascot(x, world, X, Y + a * 0.12, a * 1.02, t, dt);
    };
    let placed = false;
    for (const actor of [...world.actors].sort((p, q) => depth(p.id) - depth(q.id))) {
      if (!placed && depth(actor.id) > 0) { mood = 'ok'; square(); placed = true; }
      const [X, Y] = AT[actor.id];
      const down = actor.level === 'down';
      if (down) redEdge(kit, X, Y);
      mood = actor.level === 'none' ? 'none' : 'ok';
      box(X, Y, 0, 0.62, 0.62, 0.07, down ? [70, 30, 32] : [30, 50, 39], down || actor.level === 'slow' ? LEVEL_HEX[actor.level]
        : actor.id === world.selected ? '#d4ff00' : actor.level === 'none' ? '#3b4a42' : rgba(LIME, 0.12 + (world.hit[actor.id] ?? 0) * 0.8));
      mood = actor.level;
      BUILDING[actor.id](kit, X, Y, actor.level === 'ok');
      mood = 'ok';
      if (down) for (let i = 0; i < 5; i++) {
        const p = (t * 0.45 + i / 5) % 1;
        const [A, B] = I(X, Y, TOP[actor.id] * 0.6 + p * 0.6);
        x.fillStyle = `rgba(190,180,178,${0.34 * (1 - p)})`;
        x.beginPath(); x.arc(A + Math.sin(p * 5 + i) * a * 0.08, B, a * (0.05 + p * 0.11), 0, 7); x.fill();
      }
    }
    if (!placed) square();
    drawLights();
    people(kit, world, lives, w, h, dt);
  };
}

interface Kit {
  x: CanvasRenderingContext2D; a: number; t: number; I: Project;
  poly: (points: readonly P2[], fill: string | null, stroke?: string | null, width?: number) => void;
  line: (points: readonly P2[], c: string, width?: number) => void;
  box: (X: number, Y: number, Z: number, W: number, D: number, H: number, c: Rgb, stroke?: string) => void;
  shade: (c: Rgb, f: number) => string;
}

/** The glowing red edge under a tile whose service is down. */
function redEdge({ x, a, t, I }: Kit, X: number, Y: number): void {
  const pulse = 0.6 + 0.4 * Math.sin(t * 5);
  for (const [e, width, o] of [[0.37, a * 0.13, 0.16], [0.355, a * 0.07, 0.34], [0.35, Math.max(2.4, a * 0.03), 1]] as const) {
    x.strokeStyle = `rgba(255,62,62,${o * pulse})`; x.lineWidth = width; x.lineJoin = 'round';
    x.beginPath();
    for (const p of [I(X - e, Y - e), I(X + e, Y - e), I(X + e, Y + e), I(X - e, Y + e)]) x.lineTo(p[0], p[1]);
    x.closePath(); x.stroke();
  }
}

const PALE: Rgb = [205, 232, 214];
const GREEN: Rgb = [70, 190, 130];
const { sin, cos, max, PI } = Math;

/** The movement of the buildings is ornament: bars and lines here are not readings. */
const BUILDING: Readonly<Record<OpsServiceId, (kit: Kit, X: number, Y: number, well: boolean) => void>> = {
  price: ({ box, t }, X, Y, well) => [0.18, 0.27, 0.22, 0.42].forEach((v, i) =>
    box(X - 0.2 + i * 0.13, Y + 0.1 - i * 0.07, 0.07, 0.1, 0.16, well ? v * (1 + 0.16 * sin(t * 2.2 + i * 1.4)) : v * 0.5, i === 3 ? LIME : GREEN)),
  chart: ({ box, t }, X, Y, well) => ([[0.12, 0.2, 1], [0.2, 0.18, 0], [0.16, 0.24, 1]] as const).forEach(([z, H, up], i) => {
    const m = well ? sin(t * 1.5 + i * 2) * 0.05 : 0;
    const A = X - 0.17 + i * 0.17; const Q = Y + 0.12 - i * 0.12;
    box(A, Q, 0.07, 0.022, 0.022, z + H + 0.12 + m, PALE);
    box(A, Q, z + m, 0.12, 0.12, H, up ? GREEN : [236, 160, 88]);
  }),
  options: ({ box, poly, shade, I, t }, X, Y, well) => {
    // The whole market at a glance: a board of tiles.
    box(X, Y, 0.07, 0.44, 0.07, 0.42, [38, 58, 70]);
    const F = (u: number, v: number) => I(X - 0.22 + u * 0.44, Y + 0.035, 0.07 + v * 0.42);
    for (let i = 0; i < 9; i++) {
      const u = 0.07 + (i % 3) * 0.3; const v = 0.09 + Math.floor(i / 3) * 0.29;
      const glow = well ? 0.72 + 0.28 * sin(t * 1.3 + i * 1.9) : 0.55;
      poly([F(u, v), F(u + 0.26, v), F(u + 0.26, v + 0.24), F(u, v + 0.24)], shade(i % 4 === 1 ? LIME : i % 3 ? [96, 190, 224] : GREEN, glow));
    }
  },
  news: ({ box, line, I }, X, Y) => {
    for (let i = 0; i < 4; i++) box(X + (i % 2 ? 0.015 : -0.015), Y, 0.07 + i * 0.05, 0.4, 0.32, 0.038, i === 3 ? PALE : [150, 178, 161]);
    const z = 0.265;
    box(X - 0.09, Y - 0.05, z, 0.16, 0.14, 0.004, GREEN);
    for (let i = 0; i < 3; i++) line([I(X + 0.04, Y - 0.1 + i * 0.08, z), I(X + 0.17, Y - 0.1 + i * 0.08, z)], '#3b5547', 1.6);
  },
  gemini: ({ box, poly, shade, I, t }, X, Y, well) => {
    box(X, Y, 0.07, 0.34, 0.34, 0.08, [58, 86, 71]);
    const z = 0.5 + sin(t * 1.6) * 0.035; const r = 0.17; const b = well ? t * 0.9 : 0.4;
    const q = [0, 1, 2, 3].map((i): P2 => [X + cos(b + i * 1.571) * r, Y + sin(b + i * 1.571) * r]);
    q.map((p, i) => {
      const n = q[(i + 1) % 4]!;
      return { d: (p[0] + n[0] + p[1] + n[1]) / 2 - X - Y, p, n, l: 0.72 + ((p[0] + n[0]) / 2 - X) / r * -0.3 };
    }).sort((p, n) => p.d - n.d).forEach(({ p, n, l }) => {
      poly([I(...p, z), I(...n, z), I(X, Y, z + 0.27)], shade([200, 186, 255], l + 0.16));
      poly([I(...p, z), I(...n, z), I(X, Y, z - 0.24)], shade([200, 186, 255], l * 0.72));
    });
  },
  pay: ({ x, box, poly, shade, I, a, t }, X, Y, well) => {
    box(X - 0.02, Y - 0.1, 0.07, 0.4, 0.05, 0.27, [126, 104, 214]);
    const F = (u: number, v: number) => I(X - 0.22 + u * 0.4, Y - 0.075, 0.07 + v * 0.27);
    poly([F(0, 0.82), F(1, 0.82), F(1, 0.62), F(0, 0.62)], shade([28, 24, 48], 1));
    poly([F(0.1, 0.4), F(0.32, 0.4), F(0.32, 0.2), F(0.1, 0.2)], shade([255, 214, 120], 1));
    for (let i = 0; i < 4; i++) {
      const [A, Q] = I(X + 0.1, Y + 0.13, 0.07 + i * 0.05 + (well ? max(0, sin(t * 2 - i * 0.5)) * 0.02 : 0));
      drum(x, A, Q, 0.12 * a * 1.41, 0.04 * a, shade([214, 160, 52], 0.75), shade([255, 206, 96], i === 3 ? 1 : 0.85));
    }
  },
  db: ({ x, shade, I, a, t }, X, Y, well) => {
    for (let i = 0; i < 3; i++) {
      const [A, Q] = I(X, Y, 0.07 + i * 0.14);
      const u = 0.19 * a * 1.41; const H = 0.115 * a;
      drum(x, A, Q, u, H, shade([96, 150, 196], 0.55), shade([96, 150, 196], i === 2 ? 1 : 0.75));
      x.fillStyle = !well ? '#59635d' : sin(t * (3 + i) + i * 2) > -0.2 ? '#d4ff00' : '#35503f';
      x.beginPath(); x.arc(A - u * 0.45, Q + u * K * 0.86 - H * 0.5, max(1.6, a * 0.02), 0, 7); x.fill();
    }
  },
  cron: ({ box, poly, line, I, t }, X, Y, well) => {
    box(X, Y, 0.07, 0.26, 0.26, 0.46, [120, 158, 136]);
    box(X, Y, 0.53, 0.32, 0.32, 0.05, PALE);
    const F = (u: number, v: number) => I(X - 0.13 + u * 0.26, Y + 0.13, 0.07 + v * 0.46);
    const c = F(0.5, 0.68);
    poly(Array.from({ length: 18 }, (_, i) => F(0.5 + 0.38 * cos(i * 0.349), 0.68 + 0.215 * sin(i * 0.349))), '#f4fbf5');
    const b = well ? -t * 0.8 : 1;
    line([c, F(0.5 + 0.28 * cos(b), 0.68 + 0.16 * sin(b))], '#0b1000', 1.6);
    line([c, F(0.5, 0.79)], '#0b1000', 1.6);
  },
  web: ({ box, poly, line, I, t }, X, Y, well) => {
    box(X, Y, 0.07, 0.3, 0.07, 0.5, [44, 58, 50]);
    const F = (u: number, v: number) => I(X - 0.15 + u * 0.3, Y + 0.035, 0.07 + v * 0.5);
    poly([F(0.08, 0.93), F(0.92, 0.93), F(0.92, 0.08), F(0.08, 0.08)], '#0b1a11');
    line(Array.from({ length: 9 }, (_, i) => F(0.15 + i * 0.0875, 0.55 + 0.13 * sin(i * 1.1 + t * 1.6))), well ? '#d4ff00' : '#71807a', 1.8);
    for (let i = 0; i < 2; i++) poly([F(0.15, 0.32 - i * 0.12), F(0.85 - i * 0.25, 0.32 - i * 0.12), F(0.85 - i * 0.25, 0.26 - i * 0.12), F(0.15, 0.26 - i * 0.12)], '#3d5a4a');
  },
};

function drum(x: CanvasRenderingContext2D, A: number, Q: number, u: number, H: number, side: string, top: string): void {
  x.fillStyle = side; x.beginPath(); x.ellipse(A, Q, u, u * K, 0, 0, PI); x.lineTo(A - u, Q - H); x.lineTo(A + u, Q - H); x.fill();
  x.fillStyle = top; x.beginPath(); x.ellipse(A, Q - H, u, u * K, 0, 0, 7); x.fill();
}

/** The workers, then every sign over them, none of which may cover another. */
function people(kit: Kit, world: World, lives: Record<string, Life>, w: number, h: number, dt: number): void {
  const { x, a, t, I } = kit;
  const small = w < 520;
  const Z = a * (small ? 0.55 : 0.47);
  const spot = (id: OpsServiceId, q: number): P2 => {
    const [from, to] = LIFE[id];
    const c = AT[id];
    return I(c[0] + from[0] + (to[0] - from[0]) * q, c[1] + from[1] + (to[1] - from[1]) * q);
  };
  const crowd = world.actors.map((actor, i) => {
    const life = lives[actor.id] ??= newLife(i);
    live(life, actor, dt);
    const [start, end] = [spot(actor.id, 0), spot(actor.id, 1)];
    return { actor, life, at: spot(actor.id, life.q), start, end, flip: (end[0] - start[0]) * life.dir < 0 };
  }).sort((p, q) => p.at[1] - q.at[1]);
  for (const one of crowd) {
    drawWorker(x, world, one.actor, one.life, one.at[0], one.at[1], Z, (one.life.mood === 'walk' || one.life.mood === 'run') && one.flip);
  }

  const middle = I(0, 0, 0.09);
  const bodies: Box[] = [[middle[0] - a * 0.42, middle[1] - a * 0.92, a * 0.84, a * 0.98]];
  for (const { actor, start, end } of crowd) {
    const m = spot(actor.id, 0.5);
    bodies.push(actor.level === 'down' ? [m[0] - Z * 0.7, m[1] - Z * 1.02, Z * 1.5, Z * 1.05]
      : [Math.min(start[0], end[0]) - Z * 0.35, Math.min(start[1], end[1]) - Z * 0.8, Math.abs(start[0] - end[0]) + Z * 0.7, Math.abs(start[1] - end[1]) + Z * 0.8]);
  }
  const taken: Box[] = [];
  /** The nearest free place, or null when there is none. */
  const place = (W: number, H: number, X0: number, Y0: number, reach: readonly P2[], care: number): P2 | null => {
    let best: { at: P2; box: Box } | null = null;
    let least = Infinity;
    for (const [dx, dy] of reach) {
      const X = Math.max(W / 2 + 4, Math.min(w - W / 2 - 4, X0 + dx));
      const Y = Math.max(H / 2 + 4, Math.min(h - H / 2 - 4, Y0 + dy));
      const box: Box = [X - W / 2 - 3, Y - H / 2 - 2, W + 6, H + 4];
      if (taken.some((other) => overlap(box, other) > 0)) continue;
      const cost = bodies.reduce((sum, body) => sum + overlap(box, body), 0) * care + (Math.abs(X - X0) * 0.9 + Math.abs(Y - Y0)) * 3;
      if (cost < least) { least = cost; best = { at: [X, Y], box }; }
    }
    if (!best) return null;
    taken.push(best.box);
    return best.at;
  };
  const wide: P2[] = [];
  for (let j = -3; j < 13; j++) for (let i = -10; i <= 10; i++) wide.push([i * a * 0.12, -j * a * 0.14]);
  const near: P2[] = [];
  for (const dy of [0, -0.14, 0.14, -0.28, 0.28, -0.44, 0.44, 0.62, 0.8]) for (const dx of [0, -0.2, 0.2, -0.4, 0.4, -0.62, 0.62, -0.85, 0.85]) near.push([dx * a, dy * a]);

  // What broke, over the head of the one repairing it.
  for (const { actor } of crowd.filter((one) => one.actor.level === 'down')) {
    const m = spot(actor.id, 0.5);
    const head = m[1] - Z * 1.08;
    const title = `${small ? actor.short : actor.name} ${actor.state}`;
    x.font = font(14, 600);
    const titleWidth = x.measureText(title).width + 32;
    x.font = font(13);
    const note = clipText(x, actor.note, Math.min(w - 40, 230));
    let W = Math.min(w - 8, Math.max(titleWidth, x.measureText(note).width + 20));
    let H = 44;
    let at = place(W, H, m[0], head - 31, wide, 1.6);
    if (!at) { W = Math.min(w - 8, titleWidth); H = 24; at = place(W, H, m[0], head - 21, wide, 1); }
    if (!at) continue;
    const [X, Y] = at;
    x.fillStyle = x.strokeStyle = '#ff5252'; x.lineWidth = 1.5;
    if (Y + H / 2 < head) {
      const ex = Math.max(X - W / 2 + 12, Math.min(X + W / 2 - 12, m[0]));
      const ey = Y + H / 2;
      x.beginPath(); x.moveTo(ex - 6, ey); x.lineTo(ex + (m[0] - ex) * 0.9, ey + (head - ey) * 0.82); x.lineTo(ex + 6, ey); x.fill();
    }
    x.fillStyle = '#2a0c0ff7'; rounded(x, X - W / 2, Y - H / 2, W, H, 12); x.fill(); x.stroke();
    const top = H === 44 ? Y - 9 : Y;
    x.fillStyle = '#ff5252'; x.beginPath(); x.arc(X - W / 2 + 14, top, 4, 0, 7); x.fill();
    x.textAlign = 'left'; x.fillStyle = '#fff'; x.font = font(14, 600);
    x.fillText(clipText(x, title, W - 32), X - W / 2 + 23, top + 5);
    if (H === 44) { x.fillStyle = '#ffc9c9'; x.font = font(13); x.fillText(note, X - W / 2 + 10, Y + 14); }
  }
  // A warning sign over the building itself.
  for (const { actor } of crowd.filter((one) => one.actor.level === 'down')) {
    const r = Math.max(12, a * 0.16);
    const q = I(...AT[actor.id], TOP[actor.id] + 0.12);
    const ground = I(...AT[actor.id], 0);
    const low = ground[1] - q[1] - r * 0.9;
    const at = place(r * 2.3, r * 2.5, q[0], q[1], [[0, 0], [-0.6 * a, low], [0.6 * a, low], [-0.42 * a, low - a * 0.1], [0.42 * a, low - a * 0.1], [-0.4 * a, 0], [0.4 * a, 0]], 2.5);
    if (!at) continue;
    const glow = x.createRadialGradient(at[0], at[1], 0, at[0], at[1], r * 2.2);
    glow.addColorStop(0, 'rgba(255,70,70,.55)'); glow.addColorStop(1, 'rgba(255,70,70,0)');
    x.fillStyle = glow; x.fillRect(at[0] - r * 2.2, at[1] - r * 2.2, r * 4.4, r * 4.4);
    x.save(); x.translate(at[0], at[1]);
    const beat = 1 + sin(t * 6) * 0.07;
    x.scale(beat, beat); x.lineJoin = 'round';
    x.beginPath(); x.moveTo(0, -r); x.lineTo(r * 1.05, r * 0.82); x.lineTo(-r * 1.05, r * 0.82); x.closePath();
    x.strokeStyle = x.fillStyle = '#ff4646'; x.lineWidth = r * 0.42; x.stroke(); x.fill();
    x.fillStyle = '#fff'; rounded(x, -r * 0.13, -r * 0.5, r * 0.26, r * 0.75, r * 0.1); x.fill();
    x.beginPath(); x.arc(0, r * 0.55, r * 0.16, 0, 7); x.fill();
    x.restore();
  }
  // Everyone else's name. One with no free place is left out; the list has all nine.
  const rank = { down: 0, slow: 1, ok: 2, none: 3 };
  for (const { actor } of [...crowd].sort((p, q) => rank[p.actor.level] - rank[q.actor.level] || AT[p.actor.id][0] + AT[p.actor.id][1] - AT[q.actor.id][0] - AT[q.actor.id][1])) {
    if (actor.level === 'down') continue;
    const slow = actor.level === 'slow';
    const text = `${small ? actor.short : actor.name}${slow ? ` ${small ? 'ช้า' : actor.state}` : ''}`;
    x.font = font(13, 600);
    const dotted = slow || actor.id === world.selected;
    const W = x.measureText(text).width + (dotted ? 27 : 17);
    const q = I(...AT[actor.id], TOP[actor.id] + 0.14);
    const at = place(W, 22, q[0], q[1], near, 4);
    if (!at) continue;
    x.fillStyle = slow ? '#4a3108f2' : '#0a110dec';
    rounded(x, at[0] - W / 2, at[1] - 11, W, 22, 11); x.fill();
    if (dotted) { x.fillStyle = LEVEL_HEX[actor.level]; x.beginPath(); x.arc(at[0] - W / 2 + 11, at[1], 3.5, 0, 7); x.fill(); }
    x.textAlign = 'left';
    x.fillStyle = slow ? '#ffe0ab' : actor.level === 'none' ? '#93a39a' : '#eef5f0';
    x.fillText(text, at[0] - W / 2 + (dotted ? 19 : 8), at[1] + 4.5);
  }
}

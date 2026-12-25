import type { OpsLevel, OpsServiceId } from '@/src/lib/ops/types';

/*
 * What the two pictures share: who is in them, the lights in flight, and the
 * drawing helpers. Nothing in here invents activity. A light exists because
 * `send` was called for a recorded event; the bobbing, blinking and walking are
 * decoration and carry no information.
 */

export type Rgb = readonly [number, number, number];
export type Box = [x: number, y: number, w: number, h: number];
export type Stop = OpsServiceId | 'core';

export interface Actor {
  id: OpsServiceId;
  name: string;
  /** Used where the full name does not fit. */
  short: string;
  level: OpsLevel;
  /** Beside the name when something is wrong: "ขัดข้อง", "ช้าตาม Gemini". */
  state: string;
  /** What broke, for the bubble over its head. */
  note: string;
}

export interface Light {
  path: readonly Stop[];
  ok: boolean;
  ms: number | null;
}

interface Packet extends Light { leg: number; u: number; returning: boolean; done: boolean }
/** `w`: 0 at the service, 1 at the server. `d`: which way it is going. */
export interface Moving { id: OpsServiceId; w: number; d: 1 | -1; ok: boolean }

export interface World {
  actors: Actor[];
  hit: Record<string, number>;
  packets: Packet[];
  waves: Array<{ t: number; c: Rgb }>;
  selected: OpsServiceId | null;
  /** 60 cells, indexed by minute of the hour. */
  rim: OpsLevel[];
  minute: number;
  joy: number;
  blink: number;
  /** Where each service was last drawn, for taps. */
  spots: Array<{ id: OpsServiceId; x: number; y: number }>;
  art: Art;
}

export interface Art { kheaw: HTMLImageElement; round: Record<string, HTMLImageElement>; asleep: Record<string, HTMLImageElement>; walker: Record<string, HTMLImageElement> }

export const LEVEL_RGB: Readonly<Record<OpsLevel, Rgb>> = {
  ok: [31, 201, 139], slow: [255, 165, 31], down: [255, 82, 82], none: [120, 138, 128],
};
export const LEVEL_HEX: Readonly<Record<OpsLevel, string>> = { ok: '#1fc98b', slow: '#ffa51f', down: '#ff5252', none: '#788a80' };
export const SENT: Rgb = [64, 236, 126];
export const LOST: Rgb = [255, 66, 92];
export const LIME: Rgb = [212, 255, 0];

const MAX_PACKETS = 60;

export function loadArt(ids: readonly OpsServiceId[]): Art {
  const image = (name: string) => {
    const element = new Image();
    element.src = `/ops/${name}.webp`;
    return element;
  };
  const set = (name: (id: string) => string) => Object.fromEntries(ids.map((id) => [id, image(name(id))]));
  return { kheaw: image('kheaw'), round: set((id) => `s-${id}`), asleep: set((id) => `s-${id}-off`), walker: set((id) => `w-${id}`) };
}

export const ready = (image: HTMLImageElement | undefined): image is HTMLImageElement => Boolean(image?.complete && image.naturalWidth);

export function worst(world: World): OpsLevel {
  const levels = world.actors.map((actor) => actor.level);
  return levels.includes('down') ? 'down' : levels.includes('slow') ? 'slow' : levels.includes('ok') ? 'ok' : 'none';
}

export function sendLight(world: World, light: Light): void {
  if (light.path.length < 2 || world.packets.length >= MAX_PACKETS) return;
  world.packets.push({ ...light, leg: 0, u: 0, returning: false, done: false });
}

/** Moves every light on by `dt` seconds. A lost one turns back before it arrives. */
export function advance(world: World, dt: number): Moving[] {
  world.joy = Math.max(0, world.joy - dt);
  for (const key of Object.keys(world.hit)) world.hit[key] = Math.max(0, world.hit[key]! - dt * 1.5);
  world.waves = world.waves.filter((wave) => (wave.t += dt) < 1.3);
  const moving: Moving[] = [];
  for (const packet of world.packets) {
    const from = packet.path[packet.leg]!;
    const to = packet.path[packet.leg + 1]!;
    const outward = from === 'core';
    const id = (outward ? to : from) as OpsServiceId;
    const lost = !packet.ok && !packet.returning;
    const limit = lost ? 0.72 : 1;
    packet.u += dt / (0.8 + Math.min(1, (packet.ms ?? 0) / 5_000) * 0.7);
    const u = Math.min(packet.u, limit);
    moving.push({
      id, ok: packet.ok, d: outward ? 1 : -1,
      w: outward ? 1 - u : packet.returning ? 0.28 + u * 0.72 : u,
    });
    if (packet.u < limit) continue;
    if (outward) world.hit[id] = 1;
    if (lost) packet.returning = true;
    packet.u = 0;
    packet.leg += 1;
    packet.done = packet.leg >= packet.path.length - 1;
  }
  world.packets = world.packets.filter((packet) => !packet.done);
  return moving;
}

export const rgba = (c: Rgb, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
export const mix = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const between = (a: number, b: number) => a + Math.random() * (b - a);

export function overlap(a: Box, b: Box): number {
  return Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]))
    * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
}

export function fit(canvas: HTMLCanvasElement, height: number): { x: CanvasRenderingContext2D; w: number; h: number } | null {
  const x = canvas.getContext('2d');
  if (!x) return null;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = Math.round(height);
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    canvas.style.height = `${h}px`;
  }
  x.setTransform(ratio, 0, 0, ratio, 0, 0);
  x.clearRect(0, 0, w, h);
  return { x, w, h };
}

let family: string | null = null;
/** The app's own Thai face, whose real name is generated at build time. */
export function font(size: number, weight = 400): string {
  family ??= getComputedStyle(document.body).fontFamily || 'sans-serif';
  return `${weight} ${size}px ${family}`;
}

export function rounded(x: CanvasRenderingContext2D, left: number, top: number, w: number, h: number, r: number): void {
  x.beginPath();
  if (x.roundRect) x.roundRect(left, top, w, h, r); else x.rect(left, top, w, h);
}

export function halo(x: CanvasRenderingContext2D, X: number, Y: number, r: number, c: Rgb, o: number): void {
  const g = x.createRadialGradient(X, Y, 0, X, Y, r);
  g.addColorStop(0, rgba(c, o));
  g.addColorStop(0.35, rgba(c, o * 0.35));
  g.addColorStop(1, rgba(c, 0));
  x.fillStyle = g;
  x.fillRect(X - r, Y - r, r * 2, r * 2);
}

export function clipText(x: CanvasRenderingContext2D, text: string, width: number): string {
  if (x.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && x.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** The big one in the middle, who is the server. */
export function mascot(x: CanvasRenderingContext2D, world: World, cx: number, by: number, mw: number, t: number, dt: number): void {
  const level = worst(world);
  const bad = level === 'down' || level === 'slow';
  const squash = Math.sin(t * (level === 'down' ? 9 : 2.4)) * (level === 'down' ? 0.025 : 0.035);
  const jump = world.joy ? -Math.abs(Math.sin(t * 9)) * mw * 0.16 : 0;
  x.save();
  x.translate(cx + (level === 'down' ? Math.sin(t * 38) * 1.4 : 0), by + jump);
  x.rotate(bad ? 0 : Math.sin(t * 1.2) * 0.04);
  x.scale(1 + squash, 1 - squash);
  x.translate(-mw / 2, -mw);
  if (ready(world.art.kheaw)) x.drawImage(world.art.kheaw, 0, 0, mw, mw * 0.988);
  const u = mw / 652;
  world.blink -= dt;
  if (world.blink < -0.13) world.blink = between(1.6, 4);
  for (const ex of [218, 431]) {
    if (world.blink < 0) {
      x.fillStyle = '#b3da2c';
      x.beginPath(); x.ellipse(ex * u, 371 * u, 43 * u, 53 * u, 0, 0, 7); x.fill();
      x.strokeStyle = '#1d2a05'; x.lineWidth = 8 * u; x.lineCap = 'round';
      x.beginPath(); x.arc(ex * u, 355 * u, 34 * u, 0.4, 2.74); x.stroke();
    }
    if (bad) {
      const d = ex < 300 ? 1 : -1;
      x.strokeStyle = '#2c4306'; x.lineWidth = 11 * u; x.lineCap = 'round';
      x.beginPath(); x.moveTo((ex - 34 * d) * u, 307 * u); x.lineTo((ex + 30 * d) * u, (level === 'down' ? 281 : 292) * u); x.stroke();
    }
  }
  if (bad) {
    const p = (t * 0.8) % 1;
    const X = 520 * u;
    const Y = (215 + p * 110) * u;
    x.globalAlpha = 1 - p * p;
    x.fillStyle = '#8fdcff';
    x.beginPath(); x.moveTo(X, Y - 34 * u);
    x.quadraticCurveTo(X + 30 * u, Y + 8 * u, X, Y + 16 * u);
    x.quadraticCurveTo(X - 30 * u, Y + 8 * u, X, Y - 34 * u);
    x.fill();
    x.globalAlpha = 1;
  }
  x.lineCap = 'butt';
  x.restore();
}

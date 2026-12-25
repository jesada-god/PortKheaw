import {
  advance, between, fit, font, halo, LEVEL_HEX, LEVEL_RGB, LOST, mascot, mix, overlap, ready, rgba, rounded, SENT, worst,
  type Box, type Rgb, type World,
} from './world';

/*
 * โลกน้องเขียว. The server is the big one; the nine services ride one slow orbit
 * round it. Everyone keeps their place in the ring, so no two can ever meet: when
 * something breaks the ring stops, the broken one hangs still and the rest bob.
 */

const TILT = -0.2;
const SQUASH = 0.9;
const WHITE: Rgb = [255, 255, 255];
const smooth = 2.6;

export function globeHeight(width: number): number {
  return width < 560 ? Math.max(300, width) : Math.max(450, Math.min(width * 0.72, 610));
}

export function createGlobe() {
  const inner = Array.from({ length: 900 }, (_, i) => ({ r: Math.sqrt((i + 0.5) / 900), a: i * 2.39996, z: Math.random() }));
  const rim: Array<[number, number, number]> = [];
  for (let i = 0; i < 64; i++) {
    const la = (i + 0.5) / 64 * Math.PI - Math.PI / 2;
    const n = Math.round(140 * Math.cos(la));
    for (let j = 0; j < n; j++) rim.push([Math.cos(la), Math.sin(la), (j + (i % 2) * 0.5) / Math.max(n, 1) * Math.PI * 2]);
  }
  const crumbs = Array.from({ length: 30 }, (_, i) => ({ a: i / 30 * 6.283 + between(-0.08, 0.08), r: between(-0.02, 0.03), s: between(0.7, 1.7) }));
  let tone: Rgb = LEVEL_RGB.none;
  let turn = 0;
  let speed = 1;
  const still: Record<string, number> = {};
  const label: Record<string, { side: number; alpha: number }> = {};

  return function draw(canvas: HTMLCanvasElement, world: World, t: number, dt: number): void {
    const stage = fit(canvas, globeHeight(canvas.clientWidth));
    if (!stage || stage.w < 40) return;
    const { x, w, h } = stage;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 * 0.875;
    const small = w < 520;
    const lights = advance(world, dt);
    const level = worst(world);
    const actors = world.actors;
    tone = mix(tone, level === 'ok' ? [46, 214, 140] : LEVEL_RGB[level], Math.min(1, dt * smooth));

    // The globe itself.
    halo(x, cx, cy, R * 1.32, tone, 0.2);
    x.save();
    x.beginPath(); x.arc(cx, cy, R, 0, 7); x.fillStyle = '#07090c'; x.fill(); x.clip();
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, R);
    for (const [at, o] of [[0, 0.72], [0.2, 0.5], [0.42, 0.2], [0.62, 0.05], [0.72, 0.03], [0.84, 0.2], [1, 0.44]] as const) g.addColorStop(at, rgba(tone, o));
    x.fillStyle = g;
    x.fillRect(cx - R, cy - R, R * 2, R * 2);
    const ca = Math.cos(0.42);
    const sa = Math.sin(0.42);
    for (let b = 0; b < 2; b++) {
      x.fillStyle = rgba(mix(tone, WHITE, 0.3), b ? 0.85 : 0.45);
      const s = b ? 1.5 : 1.2;
      for (let i = b; i < rim.length; i += 2) {
        const p = rim[i]!;
        const c = p[0] * Math.cos(p[2] + t * 0.06);
        const z = p[0] * Math.sin(p[2] + t * 0.06);
        if (p[1] * sa + z * ca < 0) continue;
        const y = p[1] * ca - z * sa;
        if (c * c + y * y < 0.6) continue;
        x.fillRect(cx + c * R, cy - y * R, s, s);
      }
    }
    const u = Math.max(1.5, R * 0.0098);
    for (let b = 0; b < 3; b++) {
      x.fillStyle = rgba(mix(tone, WHITE, 0.72), [0.3, 0.55, 0.85][b]!);
      for (let i = b; i < inner.length; i += 3) {
        const d = inner[i]!;
        if (d.r > 0.9) continue;
        const a = d.a + t * (0.012 + d.z * 0.02);
        const s = u * (0.6 + d.z * 0.7);
        x.fillRect(cx + Math.cos(a) * d.r * R, cy + Math.sin(a) * d.r * R, s, s);
      }
    }
    x.restore();
    x.strokeStyle = rgba(mix(tone, WHITE, 0.35), 0.8); x.lineWidth = 1.3;
    x.beginPath(); x.arc(cx, cy, R, 0, 7); x.stroke();

    // Rings round the server.
    for (let i = 0; i < 2; i++) {
      const p = (t / 3.4 + i * 0.5) % 1;
      const r = R * (0.25 + p * 0.5);
      const o = (1 - p) ** 1.3;
      x.strokeStyle = `rgba(255,255,255,${o * 0.35})`; x.lineWidth = 1.4;
      x.beginPath(); x.arc(cx, cy, r, 0, 7); x.stroke();
    }
    for (const wave of world.waves) {
      const p = wave.t / 1.3;
      if (p < 0) continue;
      x.strokeStyle = rgba(wave.c, 1 - p); x.lineWidth = 4 * (1 - p) + 1;
      x.beginPath(); x.arc(cx, cy, R * (0.22 + 0.76 * p), 0, 7); x.stroke();
    }
    halo(x, cx, cy, R * 0.4, mix(tone, WHITE, 0.25), 0.5);
    const breath = 1 + Math.sin(t * 2.2) * 0.012;
    x.strokeStyle = rgba(mix(tone, WHITE, 0.75), 0.95); x.lineWidth = Math.max(2.4, R * 0.0155);
    x.beginPath(); x.arc(cx, cy, R * 0.235 * breath, 0, 7); x.stroke();
    x.strokeStyle = rgba(mix(tone, WHITE, 0.4), 0.5); x.lineWidth = 1.2;
    x.beginPath(); x.arc(cx, cy, R * 0.3 * breath, 0, 7); x.stroke();
    x.fillStyle = '#fff';
    for (const c of crumbs) {
      const a = c.a - t * 0.25;
      const r = R * (0.265 + c.r);
      const s = u * c.s * 1.15;
      x.fillRect(cx + Math.cos(a) * r - s / 2, cy + Math.sin(a) * r - s / 2, s, s);
    }

    // The team.
    speed += ((level === 'down' ? 0 : 1) - speed) * Math.min(1, dt * 2);
    turn += dt * 0.11 * speed;
    const size = Math.max(40, R * 0.24);
    const orbit = (a: number, k: number): [number, number] => {
      const px = Math.cos(a) * k * R;
      const py = Math.sin(a) * k * R * SQUASH;
      return [px * Math.cos(TILT) - py * Math.sin(TILT), px * Math.sin(TILT) + py * Math.cos(TILT)];
    };
    const team = actors.map((actor, i) => {
      const down = actor.level === 'down';
      still[actor.id] = (still[actor.id] ?? 0) + ((down ? 1 : 0) - (still[actor.id] ?? 0)) * Math.min(1, dt * 3);
      const calm = 1 - still[actor.id]!;
      const a = turn + i * Math.PI * 2 / actors.length;
      const k = i % 2 ? 0.485 : 0.68;
      const [px, py] = orbit(a, k);
      const bob = (Math.sin(t * 1.7 + i * 1.9) * 0.028 + Math.sin(t * 0.9 + i) * 0.012) * R * calm;
      return { actor, a, k, calm, X: cx + px, Y: cy + py + bob, tilt: Math.sin(t * 1.1 + i * 1.4) * 0.075 * calm + (1 - calm) * 0.2 };
    });
    world.spots = team.map((m) => ({ id: m.actor.id, x: m.X, y: m.Y }));
    for (const m of team) {
      if (speed < 0.05 || m.actor.level === 'none') continue;
      for (let j = 0; j < 14; j++) {
        const p = orbit(m.a - 0.12 - j * 0.05, m.k);
        const q = orbit(m.a - 0.12 - (j + 1) * 0.05, m.k);
        x.strokeStyle = `rgba(235,250,242,${0.45 * speed * (1 - j / 14) ** 1.6})`; x.lineWidth = 1.4;
        x.beginPath(); x.moveTo(cx + p[0], cy + p[1]); x.lineTo(cx + q[0], cy + q[1]); x.stroke();
      }
    }

    // Lines to the server, and the lights on them.
    const along = (m: { X: number; Y: number }, k: number): [number, number] => {
      const a = Math.atan2(m.Y - cy, m.X - cx);
      const length = Math.hypot(m.X - cx, m.Y - cy) - size * 0.4;
      const r = length + (R * 0.24 - length) * k;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    };
    for (const m of team) {
      const p = along(m, 0);
      const q = along(m, 1);
      const hit = world.hit[m.actor.id] ?? 0;
      const c = LEVEL_RGB[m.actor.level];
      x.beginPath(); x.moveTo(...p); x.lineTo(...q);
      x.strokeStyle = rgba(c, 0.14 + hit * 0.25); x.lineWidth = 5; x.stroke();
      x.strokeStyle = rgba(mix(c, WHITE, m.actor.level === 'ok' ? 0.4 : 0.1), m.actor.level === 'none' ? 0.35 : Math.min(1, 0.5 + hit * 0.5));
      x.lineWidth = 1.5;
      x.setLineDash(m.actor.level === 'down' || m.actor.level === 'none' ? [4, 5] : []);
      x.stroke(); x.setLineDash([]);
    }
    x.globalCompositeOperation = 'lighter';
    for (const light of lights) {
      const m = team.find((one) => one.actor.id === light.id);
      if (!m) continue;
      const c = light.ok ? SENT : LOST;
      for (let j = 9; j; j--) {
        const p = along(m, Math.max(0, Math.min(1, light.w + light.d * j * 0.03)));
        x.fillStyle = rgba(c, 0.42 * (1 - j / 10));
        x.beginPath(); x.arc(p[0], p[1], 3.4 - j * 0.22, 0, 7); x.fill();
      }
      const p = along(m, light.w);
      const r = small ? 2.6 : 3.4;
      halo(x, p[0], p[1], r * 4.5, c, 0.6);
      x.fillStyle = '#fff';
      x.beginPath(); x.arc(p[0], p[1], r, 0, 7); x.fill();
    }
    x.globalCompositeOperation = 'source-over';
    mascot(x, world, cx, cy + R * 0.165 + Math.sin(t * 1.5) * R * 0.014, R * 0.38, t, dt);

    for (const m of [...team].sort((p, q) => p.Y - q.Y)) {
      const { level: own, id } = m.actor;
      const c = own === 'ok' ? SENT : LEVEL_RGB[own];
      const hop = world.joy ? Math.abs(Math.sin(t * 6 + m.k * 9)) * R * 0.03 : 0;
      const hit = world.hit[id] ?? 0;
      halo(x, m.X, m.Y, size * 1.05, c, own === 'none' ? 0.12 : own === 'ok' ? 0.34 + hit * 0.35 : 0.6);
      if (own === 'down') {
        const p = (t * 0.7) % 1;
        x.strokeStyle = rgba(LOST, 1 - p); x.lineWidth = 2;
        x.beginPath(); x.arc(m.X, m.Y, size * (0.55 + p * 0.45), 0, 7); x.stroke();
      }
      const image = own === 'down' ? world.art.asleep[id] : world.art.round[id];
      x.save();
      x.globalAlpha = own === 'none' ? 0.42 : 1;
      x.translate(m.X, m.Y - hop); x.rotate(m.tilt);
      if (ready(image)) x.drawImage(image, -size / 2, -size * 0.52, size, size * 0.988);
      x.restore();
    }

    // Names. One that cannot be placed clear of everything else is left out:
    // the list beside the picture always has all nine.
    x.font = font(13, 600);
    // The edge: one cell a minute, for the last hour.
    const RA = R * 1.055;
    x.lineWidth = Math.max(4, R * 0.026);
    for (let i = 0; i < 60; i++) {
      const a = -Math.PI / 2 + i / 60 * Math.PI * 2;
      const cell = world.rim[i] ?? 'none';
      x.strokeStyle = cell === 'none' ? '#2b322f' : cell === 'ok' ? '#5fe0a6' : LEVEL_HEX[cell];
      x.beginPath(); x.arc(cx, cy, RA, a + 0.017, a + 0.088); x.stroke();
    }

    const bodies = team.map((m): Box => [m.X - size * 0.42, m.Y - size * 0.46, size * 0.84, size * 0.94]);
    const taken: Box[] = [[cx - R * 0.2, cy - R * 0.22, R * 0.4, R * 0.42]];
    const weight = { down: 0, slow: 1, ok: 2, none: 3 };
    const order = team.map((_, i) => i).sort((p, q) => weight[team[p]!.actor.level] - weight[team[q]!.actor.level] || p - q);
    for (const i of order) {
      const m = team[i]!;
      const { actor } = m;
      const text = `${small ? actor.short : actor.name}${actor.level === 'down' || actor.level === 'slow' ? ` ${actor.state}` : ''}`;
      const shown = x.measureText(text).width > w * 0.46 ? (small ? actor.short : actor.name) : text;
      const W = x.measureText(shown).width + 14;
      const below = size * 0.52 + 11;
      const beside = size * 0.46 + W / 2 + 3;
      const sides = [
        [0, below], [0, -below], [beside, 0], [-beside, 0], [W * 0.3, below], [-W * 0.3, below], [W * 0.3, -below], [-W * 0.3, -below],
        [beside, 14], [-beside, 14], [beside, -14], [-beside, -14], [W * 0.5, below], [-W * 0.5, below], [W * 0.5, -below], [-W * 0.5, -below],
      ] as const;
      const spot = (k: number): { X: number; Y: number; box: Box; clash: number } => {
        const X = Math.max(W / 2 + 3, Math.min(w - W / 2 - 3, m.X + sides[k]![0]));
        const Y = Math.max(13, Math.min(h - 13, m.Y + sides[k]![1]));
        const box: Box = [X - W / 2 - 2, Y - 12, W + 4, 24];
        const clash = bodies.reduce((sum, body) => sum + overlap(box, body), 0) + taken.reduce((sum, other) => sum + overlap(box, other) * 3, 0);
        const edge = Math.max(...[X - W / 2, X + W / 2].flatMap((px) => [Y - 10, Y + 10].map((py) => Math.hypot(px - cx, py - cy)))) > R * 1.02 ? 200 : 0;
        return { X, Y, box, clash: clash + edge };
      };
      const memory = label[actor.id] ??= { side: 0, alpha: 0 };
      let best = memory.side;
      if (spot(best).clash > 0) {
        let least = Infinity;
        for (let k = 0; k < sides.length; k++) {
          const { clash } = spot(k);
          if (clash < least) { least = clash; best = k; }
        }
        // A slightly better place is not worth a jump.
        if (spot(memory.side).clash <= least + 30) best = memory.side;
      }
      if (best !== memory.side) { memory.side = best; memory.alpha = 0; }
      const at = spot(best);
      const free = taken.every((other) => overlap(at.box, other) === 0);
      memory.alpha = free ? Math.min(1, memory.alpha + dt * 5) : 0;
      if (!free) continue;
      taken.push(at.box);
      x.globalAlpha = memory.alpha;
      x.fillStyle = actor.level === 'down' ? '#3a0d16' : actor.level === 'slow' ? '#3a2705' : '#06120c';
      rounded(x, at.X - W / 2, at.Y - 10, W, 20, 6); x.fill();
      x.strokeStyle = actor.id === world.selected ? '#d4ff00' : actor.level === 'ok' ? '#4fc796' : LEVEL_HEX[actor.level];
      x.lineWidth = 1.3; x.stroke();
      x.textAlign = 'center';
      x.fillStyle = actor.level === 'down' ? '#ffd3da' : actor.level === 'slow' ? '#ffe3b5' : actor.level === 'none' ? '#a9b8b0' : '#e8fdf2';
      x.fillText(shown, at.X, at.Y + 4.5);
      x.globalAlpha = 1;
    }

    const head = -Math.PI / 2 + (world.minute + 0.5) / 60 * Math.PI * 2;
    halo(x, cx + Math.cos(head) * RA, cy + Math.sin(head) * RA, R * 0.07, WHITE, 0.8);
    x.fillStyle = '#fff';
    x.beginPath(); x.arc(cx + Math.cos(head) * RA, cy + Math.sin(head) * RA, 2.6, 0, 7); x.fill();
    x.textAlign = 'left';
  };
}

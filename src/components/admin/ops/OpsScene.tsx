'use client';

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { useReducedMotion } from '@/src/hooks/useReducedMotion';
import type { OpsLiveView } from '@/src/lib/ops/live';
import { OPS_SERVICES, type OpsEventRow, type OpsServiceId } from '@/src/lib/ops/types';
import { clockText, eventText, hasLight, lightOk, lightPath, minuteRing, stateWord } from '@/src/lib/ops/view';
import { createCity } from './scene/city';
import { createGlobe } from './scene/globe';
import { LIME, loadArt, LOST, SENT, sendLight, worst, type World } from './scene/world';

/** The picture in the middle. Every light on it is one recorded event. */

export interface OpsScenePlayer {
  /** Things that have just happened, played at the pace they happened. */
  arrive: (events: readonly OpsEventRow[], view: OpsLiveView) => void;
  /** One event again, from the log. */
  replay: (event: OpsEventRow, view: OpsLiveView) => void;
}

const VIEWS = [['world', 'โลกน้องเขียว'], ['town', 'เมืองน้องเขียว']] as const;
type ViewId = typeof VIEWS[number][0];
const STORED = 'pk-ops-view';
const ARRIVE_MS = 4_600;

const emptyWorld = (): World => ({
  actors: [], hit: {}, packets: [], waves: [], selected: null, rim: [], minute: 0, joy: 0, blink: 2, spots: [], art: loadArt(OPS_SERVICES),
});

export function OpsScene({ view, selected, onSelect, ref }: {
  view: OpsLiveView;
  selected: OpsServiceId | null;
  onSelect: (id: OpsServiceId) => void;
  ref: Ref<OpsScenePlayer>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<World | null>(null);
  const redraw = useRef<() => void>(() => undefined);
  const timers = useRef(new Set<number>());
  const [scene, setScene] = useState<ViewId>('world');
  const [latest, setLatest] = useState<{ event: OpsEventRow; again: boolean } | null>(null);
  const still = useReducedMotion();

  useEffect(() => {
    // The choice lives in this browser, which the server cannot see.
    const saved = window.localStorage.getItem(STORED);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved === 'town') setScene('town');
  }, []);

  useEffect(() => {
    const current = world.current ??= emptyWorld();
    const before = current.actors.length ? worst(current) : null;
    current.actors = view.report.services.map((state) => ({
      id: state.id, level: state.level, name: view.names[state.id].name, short: view.names[state.id].short,
      state: stateWord(state, view.names, true), note: state.headline,
    }));
    current.rim = minuteRing(view);
    current.minute = Math.floor(view.at / 60_000) % 60;
    const after = worst(current);
    if (before && before !== after && (after === 'down' || (before === 'down' && after === 'ok'))) {
      current.waves.push({ t: 0, c: after === 'down' ? LOST : LIME });
      if (after === 'ok') { current.joy = 1.8; current.waves.push({ t: -0.25, c: SENT }); }
    }
    redraw.current();
  }, [view]);

  useEffect(() => {
    if (world.current) world.current.selected = selected;
    redraw.current();
  }, [selected]);

  useEffect(() => {
    const element = canvas.current;
    const current = world.current ??= emptyWorld();
    if (!element) return;
    const draw = scene === 'town' ? createCity() : createGlobe();
    let clock = 0;
    let last = performance.now();
    let frame = 0;
    let visible = true;
    const paint = (dt: number) => { clock += dt; draw(element, current, clock, dt); };
    const step = (at: number) => {
      const dt = Math.min(0.05, Math.max(0, (at - last) / 1_000));
      last = at;
      if (visible) paint(dt);
      frame = requestAnimationFrame(step);
    };
    // Without motion: one settled picture, drawn again only when something changes.
    const settled = () => { for (let i = 0; i < 12; i++) paint(0.1); };
    redraw.current = still ? settled : () => undefined;
    if (still) {
      settled();
      for (const image of [current.art.kheaw, ...Object.values(current.art.round), ...Object.values(current.art.asleep), ...Object.values(current.art.walker)]) image.onload = settled;
    } else frame = requestAnimationFrame(step);
    const watch = new IntersectionObserver(([entry]) => { visible = entry?.isIntersecting ?? true; });
    watch.observe(element);
    const size = new ResizeObserver(() => { if (still) settled(); });
    size.observe(element);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); size.disconnect(); };
  }, [scene, still]);

  useEffect(() => {
    const pending = timers.current;
    return () => { for (const timer of pending) window.clearTimeout(timer); };
  }, []);

  useImperativeHandle(ref, () => {
    const play = (event: OpsEventRow, shown: OpsLiveView, again: boolean) => {
      setLatest({ event, again });
      if (still || !world.current || !hasLight(event)) return;
      sendLight(world.current, { path: lightPath(event), ok: lightOk(event, shown.report.services), ms: event.ms });
    };
    return {
      arrive(events, shown) {
        const from = events[0]?.at ?? 0;
        const span = Math.max(1, (events.at(-1)?.at ?? 0) - from);
        for (const event of events) {
          const timer = window.setTimeout(() => { timers.current.delete(timer); play(event, shown, false); }, (event.at - from) / Math.max(span, ARRIVE_MS) * ARRIVE_MS);
          timers.current.add(timer);
        }
      },
      replay(event, shown) { play(event, shown, true); },
    };
  }, [still]);

  const choose = (next: ViewId) => {
    setScene(next);
    try { window.localStorage.setItem(STORED, next); } catch { /* Private browsing: the choice lasts until the page closes. */ }
  };
  const tap = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const [x, y] = [event.clientX - box.left, event.clientY - box.top];
    const nearest = (world.current?.spots ?? []).map((spot) => ({ id: spot.id, far: Math.hypot(spot.x - x, spot.y - y) })).sort((a, b) => a.far - b.far)[0];
    if (nearest && nearest.far < 48) onSelect(nearest.id);
  };

  const levels = view.report.services;
  const count = (level: string) => levels.filter((state) => state.level === level).length;
  const last = latest?.event ?? view.events.at(-1) ?? null;
  return (
    <div className="ops-scene">
      <div className="ops-views" role="group" aria-label="เลือกแบบภาพ">
        {VIEWS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={scene === id} onClick={() => choose(id)}>{label}</button>
        ))}
      </div>
      <canvas
        ref={canvas}
        role="img"
        data-testid="ops-canvas"
        aria-label={`บริการ 9 ตัว: ปกติ ${count('ok')} รอหายเอง ${count('slow')} ต้องแก้ ${count('down')} ยังไม่มีข้อมูล ${count('none')}`}
        onClick={tap}
      />
      <p className="ops-latest ops-num">
        {last ? (
          <>
            <span className={last.status === 'failed' ? 'ops-bad' : undefined}>{view.names[last.service].name}: {eventText(last)}</span>
            {' '}<small>{latest?.again ? 'เล่นซ้ำ · ' : ''}{clockText(last.at)}</small>
          </>
        ) : 'ยังไม่มีเหตุการณ์ใน 60 นาทีที่ผ่านมา'}
      </p>
      <div className="ops-legend">
        <span><b className="ops-dot" data-level="ok" />ปกติ</span>
        <span><b className="ops-dot" data-level="slow" />รอหายเอง</span>
        <span><b className="ops-dot" data-level="down" />ต้องแก้</span>
        <span><b className="ops-dot" />ไม่มีข้อมูล</span>
        <span><i data-k="sent" />ส่งได้</span>
        <span><i data-k="lost" />ส่งไม่ผ่าน</span>
        <span>{scene === 'town' ? 'ใส่หมวกซ่อม = ต้องแก้' : 'หลับนิ่ง = ต้องแก้'}</span>
        <span>{scene === 'town' ? 'หลับสีเทา = ยังไม่มีข้อมูล' : 'จาง = ยังไม่มีข้อมูล'}</span>
        {scene === 'world' && <span>ขอบวง 1 ช่อง = 1 นาที</span>}
      </div>
    </div>
  );
}

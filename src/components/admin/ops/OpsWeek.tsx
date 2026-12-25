'use client';

import { useEffect, useMemo, useState } from 'react';
import type { OpsLiveView } from '@/src/lib/ops/live';
import {
  firstSlot, passRate, slotDay, slotLevel, slotText, WEEK_SLOTS, weekOf, type OpsWeek, type OpsWeekAnswer,
} from '@/src/lib/ops/history';
import { OPS_SERVICES } from '@/src/lib/ops/types';
import { msText } from '@/src/lib/ops/view';

/** Seven days at a glance: one row a service, one bar for each quarter of a day. */
export function OpsWeekCard({ names }: { names: OpsLiveView['names'] }) {
  const [answer, setAnswer] = useState<OpsWeekAnswer | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    fetch(`/${window.location.pathname.split('/')[1] ?? ''}/live?view=week`, { cache: 'no-store', redirect: 'error', signal: stop.signal })
      .then(async (response) => { if (!response.ok) throw new Error(String(response.status)); return await response.json() as OpsWeekAnswer; })
      .then(setAnswer)
      .catch(() => { if (!stop.signal.aborted) setAnswer({ state: 'unavailable' }); });
    return () => stop.abort();
  }, []);

  return (
    <section className="ops-card ops-gap" data-testid="ops-week" data-state={answer?.state ?? 'loading'}>
      <h2 className="ops-h2">7 วันย้อนหลัง</h2>
      {!answer ? <p className="ops-dim" role="status">กำลังอ่านข้อมูล…</p>
        : answer.state === 'missing' ? <p className="ops-dim">ยังไม่มีข้อมูล (ต้องรัน SQL ตัวใหม่ก่อน)</p>
          : answer.state === 'unavailable' ? <p className="ops-dim">อ่านข้อมูลย้อนหลังไม่ได้ตอนนี้ ลองเปิดหน้านี้ใหม่</p>
            : !answer.week.rows.length ? <p className="ops-dim">ยังไม่มีข้อมูล</p>
              : <Week week={answer.week} names={names} />}
    </section>
  );
}

function Week({ week, names }: { week: OpsWeek; names: OpsLiveView['names'] }) {
  const [picked, setPicked] = useState(() => firstSlot(week));
  const rows = useMemo(() => OPS_SERVICES.map((id) => ({ id, slots: weekOf(week, id) })), [week]);
  const oldest = week.slot - WEEK_SLOTS + 1;
  const index = picked - oldest;
  const seen = rows.flatMap(({ id, slots }) => slots[index] ? [{ id, row: slots[index] }] : []);
  return (
    <>
      <ul className="ops-week-key" aria-label="ความหมายของแท่ง">
        <li><i data-level="ok" />ผ่านหมด</li><li><i data-level="some" />พังบางครั้ง</li>
        <li><i data-level="most" />พังเป็นส่วนใหญ่</li><li><i data-level="none" />ไม่มีการเรียก</li>
      </ul>
      <div className="ops-week">
        {rows.map(({ id, slots }) => (
          <div key={id} className="ops-week-row" data-service={id}>
            <span>{names[id].name}</span><b className="ops-num">{passRate(slots) ?? '—'}</b>
            {/* The buttons below reach every bar; these are the quick way with a finger or a mouse. */}
            <div
              className="ops-week-bars" aria-hidden="true"
              onPointerDown={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                if (box.width) setPicked(oldest + Math.min(WEEK_SLOTS - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * WEEK_SLOTS))));
              }}
            >
              {slots.map((row, at) => <i key={at} data-level={slotLevel(row)} data-on={at === index || undefined} title={slotText(oldest + at)} />)}
            </div>
          </div>
        ))}
        <p className="ops-week-ends ops-dim"><span>{slotDay(oldest)}</span><span>ตอนนี้</span></p>
      </div>
      <div className="ops-week-pick">
        <button type="button" onClick={() => setPicked(picked - 1)} disabled={picked <= oldest}>ก่อนหน้า</button>
        <b aria-live="polite">{slotText(picked)}</b>
        <button type="button" onClick={() => setPicked(picked + 1)} disabled={picked >= week.slot}>ถัดไป</button>
      </div>
      <div data-testid="ops-week-detail">
        {!seen.length && <p className="ops-dim">ไม่มีการเรียกในช่วงนี้</p>}
        {seen.map(({ id, row }) => (
          <div key={id} className="ops-line">
            <span>{names[id].name}<small>{row.msCount ? `เฉลี่ย ${msText(row.msTotal / row.msCount)}` : 'ไม่ได้จับเวลา'}</small></span>
            <span className="ops-num">
              ผ่าน {row.passed.toLocaleString('en-US')}
              <small className={row.failed ? 'ops-bad' : undefined}>พัง {row.failed.toLocaleString('en-US')}{row.empty ? ` · ว่าง ${row.empty.toLocaleString('en-US')}` : ''}</small>
            </span>
          </div>
        ))}
      </div>
      <p className="ops-dim">1 แท่ง = 6 ชั่วโมง แตะแท่งเพื่อดูตัวเลข ช่วงที่ไม่มีคนใช้จะไม่มีแท่ง ซึ่งไม่ถือว่าเสีย</p>
    </>
  );
}

'use client';

import { useState } from 'react';
import { failuresOf, FIX_TEXT, reportText } from '@/src/lib/ops/fix';
import type { OpsLiveView } from '@/src/lib/ops/live';
import type { OpsServiceId, OpsServiceState } from '@/src/lib/ops/types';
import { clockText, eventText, lengthText, timeText } from '@/src/lib/ops/view';

/** Only what is red: what broke, since when, who feels it and where to go. */
export function OpsTodo({ view, impact, onLook }: {
  view: OpsLiveView; impact: Readonly<Record<OpsServiceId, string>>; onLook: (id: OpsServiceId) => void;
}) {
  const red = view.report.services.filter((state) => state.level === 'down');
  const waiting = view.report.services.filter((state) => state.level === 'slow').length;
  if (!red.length) {
    return (
      <section className="ops-card ops-gap" data-testid="ops-todo">
        <h2 className="ops-h2">{view.report.measured ? 'ไม่มีอะไรต้องแก้' : 'ยังไม่มีข้อมูล'}</h2>
        <p className="ops-dim">{waiting ? `มีสีเหลือง ${waiting} ตัว รอแล้วน่าจะหายเอง ถ้าไม่หายจะย้ายมาที่นี่` : view.report.measured ? 'จากบริการที่วัดได้ตอนนี้' : 'ยังไม่มีบริการไหนถูกวัด'}</p>
      </section>
    );
  }
  return <div data-testid="ops-todo">{red.map((state) => <Job key={state.id} view={view} state={state} impact={impact[state.id]} onLook={onLook} />)}</div>;
}

function Job({ view, state, impact, onLook }: { view: OpsLiveView; state: OpsServiceState; impact: string; onLook: (id: OpsServiceId) => void }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const open = view.incidents.find((row) => row.closedAt === null && row.service === state.id);
  const followers = view.report.services.filter((other) => other.cause === 'follow' && other.because === state.id);
  const place = FIX_TEXT[state.fix ?? 'code'];
  const rows = failuresOf(view, state).slice(0, 3);
  const text = reportText(view, state, open, impact);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied('yes'); } catch { setCopied('no'); }
  };
  return (
    <article className="ops-problem ops-job ops-gap" data-level="down" data-service={state.id}>
      <div className="ops-row"><h2>{view.names[state.id].name}: {state.headline}</h2><span className="ops-place">{place.label}</span></div>
      <p>{place.how}</p>
      <dl>
        <div><dt>เริ่ม</dt><dd>{open ? `${timeText(open.openedAt)} น. · นาน ${lengthText(view.at - open.openedAt)}` : 'ยังไม่ได้บันทึกเวลาเริ่ม'}</dd></div>
        <div><dt>อาการ</dt><dd>{state.detail}{state.overdue ? ' · ควรหายเองแต่ยังไม่หาย อาจเป็นผู้ให้บริการล่มนานหรือเราเรียกไม่ถูก' : ''}</dd></div>
        <div><dt>อาจกระทบ</dt><dd>{impact}{followers.length ? ` และทำให้ช้าตาม: ${followers.map((other) => view.names[other.id].name).join(', ')}` : ''}</dd></div>
        {rows.length > 0 && <div><dt>ล่าสุด</dt><dd>{rows.map((row) => <span key={row.id} className="ops-fault"><time className="ops-num">{clockText(row.at)}</time> {eventText(row)}</span>)}</dd></div>}
      </dl>
      <div className="ops-buttons">
        <button type="button" className="ops-primary" onClick={() => void copy()}>คัดลอกให้ Claude</button>
        <button type="button" onClick={() => onLook(state.id)}>ดูกราฟ</button>
      </div>
      <p className="ops-dim" role="status">{copied === 'yes' ? 'คัดลอกแล้ว' : copied === 'no' ? 'คัดลอกอัตโนมัติไม่ได้ เปิดข้อความด้านล่างแล้วคัดลอกเอง' : ''}</p>
      <details className="ops-more"><summary>ดูข้อความที่จะคัดลอก</summary><pre className="ops-report">{text}</pre></details>
    </article>
  );
}

'use client';

import { allowances, type Allowance } from '@/src/lib/ops/allowance';
import { backAtText } from '@/src/lib/ops/fix';
import type { OpsLiveView } from '@/src/lib/ops/live';
import { timeText } from '@/src/lib/ops/view';

const count = (value: number) => value.toLocaleString('en-US');

/** Every supplier's allowance in one place, the ones that are full first. */
export function OpsAllowance({ view }: { view: OpsLiveView }) {
  const rows = allowances(view);
  return (
    <section className="ops-card ops-gap" data-testid="ops-usage">
      <div className="ops-row"><h2 className="ops-h2">โควตาและการเรียกวันนี้</h2><span className="ops-dim">ตัวนับของเราเริ่มใหม่ 07:00 น.</span></div>
      {rows.length > 0 && <ul className="ops-allowance">{rows.map((row) => <Supplier key={row.id} row={row} now={view.at} />)}</ul>}
      {!view.usage?.length && <p className="ops-dim">{view.usage ? 'ยังไม่มีข้อมูล ตัวเลขจะขึ้นเมื่อเว็บเรียกบริการภายนอกครั้งแรก' : 'อ่านจำนวนการเรียกไม่ได้ตอนนี้'}</p>}
      <p className="ops-dim">นับทุกครั้งที่เซิร์ฟเวอร์เว็บเรียกออกไปจริง รวมการลองซ้ำ ไม่นับคำตอบที่ใช้ของเก่าในแคช ไม่รวมตัวส่งราคาสด และอาจขาดไปเล็กน้อยถ้าเซิร์ฟเวอร์ถูกปิดกลางทาง ส่วน {view.names.gemini.name} นับตามเพดานที่เราตั้งเอง เจ้าที่ไม่ทราบเพดาน ใส่เองได้ที่ค่า PROVIDER_DAILY_LIMITS</p>
    </section>
  );
}

function Supplier({ row, now }: { row: Allowance; now: number }) {
  const when = row.spent ? row.backAt ? backAtText(row.backAt, now) : 'ยังไม่รู้เวลากลับมา'
    : row.fullAt ? `อัตรานี้จะเต็มราว ${timeText(row.fullAt)} น.` : row.limit ? 'อัตรานี้ไม่เต็มวันนี้' : '';
  return (
    <li data-level={row.level} data-provider={row.id}>
      <div className="ops-row"><b>{row.name}</b><em><i className="ops-dot" data-level={row.level} />{row.word}</em></div>
      <div className="ops-row">
        <span className="ops-num"><b>{count(row.today)}</b>{row.limit ? ` / ${count(row.limit)}` : ''} ครั้ง</span>
        {when && <small className={row.spent ? 'ops-back-at' : undefined}>{when}</small>}
      </div>
      {row.limit !== null && <div className="ops-meter"><i data-level={row.level} style={{ width: `${Math.min(100, row.today / row.limit * 100)}%` }} /></div>}
      <small>{[row.failedToday ? `ไม่สำเร็จ ${count(row.failedToday)}` : null, row.usual === null ? null : `ปกติวันละ ${count(row.usual)}`].filter(Boolean).join(' · ')}</small>
    </li>
  );
}

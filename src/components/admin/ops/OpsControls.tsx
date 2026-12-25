'use client';

import { useRef, useState, useTransition } from 'react';
import { retryFailedNewsAction, setAiPauseAction, type OpsActionResult } from '@/app/admin/reliability/actions';
import type { OpsLiveView } from '@/src/lib/ops/live';
import { timeText } from '@/src/lib/ops/view';

/**
 * The only two things this screen can change. Each press asks first, and carries
 * one id from the moment the question opens, so sending it twice does it once.
 */

type Ask = { id: string; kind: 'retry' } | { id: string; kind: 'pause' } | { id: string; kind: 'resume' };

const PAUSES = [[60, '1 ชั่วโมง'], [360, '6 ชั่วโมง'], [1440, '24 ชั่วโมง']] as const;

export function OpsControls({ view, onDone }: { view: OpsLiveView; onDone: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [minutes, setMinutes] = useState(60);
  const [result, setResult] = useState<OpsActionResult | null>(null);
  const [pending, start] = useTransition();
  const ready = view.store === 'ready';
  const paused = view.aiPausedUntil !== null && view.aiPausedUntil > view.at ? view.aiPausedUntil : null;
  const failed = view.news.facts?.failed ?? null;

  const open = (kind: Ask['kind']) => {
    setResult(null);
    setAsk({ id: crypto.randomUUID(), kind });
    dialog.current?.showModal();
  };
  const confirm = () => {
    if (!ask || pending) return;
    const form = new FormData();
    form.set('actionId', ask.id);
    form.set('confirm', 'yes');
    if (ask.kind !== 'retry') form.set('minutes', ask.kind === 'resume' ? '0' : String(minutes));
    start(async () => {
      let answer: OpsActionResult;
      try {
        answer = await (ask.kind === 'retry' ? retryFailedNewsAction(form) : setAiPauseAction(form));
      } catch {
        answer = { ok: false, message: 'ส่งคำสั่งไม่ถึงเซิร์ฟเวอร์ กดยืนยันอีกครั้งได้ ระบบจะไม่ทำซ้ำ' };
      }
      setResult(answer);
      if (answer.ok) { dialog.current?.close(); onDone(); }
    });
  };

  return (
    <section className="ops-card" data-testid="ops-controls">
      <h2 className="ops-h2">เครื่องมือแก้</h2>
      {!ready && <p className="ops-dim">{view.store === 'missing' ? 'ใช้ได้หลังรัน SQL ของศูนย์ปฏิบัติการ' : 'อ่านที่เก็บเหตุการณ์ไม่ได้ จึงยังกดไม่ได้'}</p>}
      <div className="ops-tool">
        <div>
          ลองข่าวที่พังใหม่
          <small>{failed === null ? 'ยังไม่มีข้อมูลข่าวค้าง' : failed ? `มี ${failed} ข่าวที่ไม่ผ่าน ส่งกลับเข้าคิวครั้งละไม่เกิน 20` : 'ไม่มีข่าวที่พังอยู่'}</small>
        </div>
        <button type="button" disabled={!ready || !failed} onClick={() => open('retry')}>ลองใหม่</button>
      </div>
      <div className="ops-tool">
        <div>
          {paused ? 'เปิด AI ตอนนี้' : 'หยุด AI ชั่วคราว'}
          <small>{paused ? `หยุดอยู่ จะเปิดเอง ${timeText(paused)} น. ข่าวใหม่ยังถูกเก็บตามปกติ` : 'หยุดเฉพาะการแปลและสรุปข่าว ข่าวยังเข้าตามปกติ แล้วเปิดเองเมื่อครบเวลา'}</small>
        </div>
        <button type="button" disabled={!ready} onClick={() => open(paused ? 'resume' : 'pause')}>{paused ? 'เปิด AI' : 'หยุด AI'}</button>
      </div>
      {result?.ok && <p role="status" className="ops-good">{result.message}</p>}

      <dialog ref={dialog} className="ops-dialog" aria-labelledby="ops-ask" onClose={() => { if (!pending) setAsk(null); }}>
        <h2 id="ops-ask">{ask?.kind === 'retry' ? 'ลองข่าวที่พังใหม่?' : ask?.kind === 'resume' ? 'เปิด AI ตอนนี้?' : 'หยุด AI ชั่วคราว?'}</h2>
        <p>
          {ask?.kind === 'retry' ? 'ข่าวจะกลับเข้าคิว และรอบข่าวถัดไปจะลองให้ โดยใช้โควตาเท่าที่เหลือ'
            : ask?.kind === 'resume' ? 'รอบข่าวถัดไปจะแปลและสรุปข่าวที่รออยู่ต่อ' : 'ข่าวที่เข้ามาระหว่างนี้จะรอสรุปจนกว่าจะเปิด'}
        </p>
        {ask?.kind === 'pause' && (
          <div className="ops-seg" role="group" aria-label="หยุดนานเท่าไร">
            {PAUSES.map(([value, label]) => <button key={value} type="button" aria-pressed={minutes === value} disabled={pending} onClick={() => setMinutes(value)}>{label}</button>)}
          </div>
        )}
        {result && !result.ok && <p role="alert" className="ops-bad">{result.message}</p>}
        <div className="ops-buttons">
          <button type="button" className="ops-primary" disabled={pending} onClick={confirm}>{pending ? 'กำลังส่ง…' : 'ยืนยัน'}</button>
          <button type="button" disabled={pending} onClick={() => dialog.current?.close()}>ยกเลิก</button>
        </div>
      </dialog>
    </section>
  );
}

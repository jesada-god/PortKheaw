'use client';

import Link from 'next/link';
import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import type { OpsLiveView } from '@/src/lib/ops/live';
import { BROWSER_STAGES, type OpsEventRow, type OpsIncidentRow, type OpsLevel, type OpsServiceId, type OpsServiceState } from '@/src/lib/ops/types';
import {
  clockText, eventText, failuresByService, lastMinutes, lastPassedAt, lengthText, minuteSeries, msText, opsTotals, sinceText, stateWord, timeText,
} from '@/src/lib/ops/view';
import { OpsControls } from './OpsControls';
import { OpsScene, type OpsScenePlayer } from './OpsScene';
import { OpsWeekCard } from './OpsWeek';
import { TROUBLE_TEXT, useOpsLive, type OpsLost } from './useOpsLive';

const TABS = [['live', 'ภาพสด'], ['news', 'ข่าวและ AI'], ['data', 'ความเร็วและข้อมูล'], ['log', 'Log'], ['fix', 'ดูแลระบบ']] as const;
type TabId = typeof TABS[number][0];
type UsageRow = NonNullable<OpsLiveView['usage']>[number];

const OVERALL: Readonly<Record<OpsLevel, string>> = { ok: 'ทุกระบบปกติ', slow: 'มีจุดต้องเฝ้าดู', down: 'มีปัญหา ต้องแก้', none: 'ยังไม่มีข้อมูล' };
function overallText({ report }: OpsLiveView): string {
  return report.overall === 'ok' && report.measured < report.services.length ? 'เท่าที่วัดได้ ปกติ' : OVERALL[report.overall];
}

const IMPACT: Readonly<Record<OpsServiceId, string>> = {
  price: 'หน้าภาพรวมและหน้าหุ้นอาจแสดงราคาเก่า', chart: 'กราฟในหน้าหุ้นอาจไม่ขึ้นหรือเป็นข้อมูลเก่า',
  options: 'หน้าออปชันและภาพรวมตลาดอาจไม่อัปเดต', news: 'หน้าข่าวอาจไม่มีข่าวใหม่', gemini: 'ข่าวใหม่จะยังไม่มีภาษาไทย ข่าวเก่าอ่านได้ปกติ',
  pay: 'คนที่จ่ายเงินแล้วอาจยังไม่ได้สิทธิ์', db: 'พอร์ต ข่าว และงานเบื้องหลังจะหยุดตาม', cron: 'แจ้งเตือน ข่าว หรือมูลค่าหุ้นอาจไม่อัปเดตตามรอบ',
  web: 'ผู้ใช้บางคนอาจเห็นหน้า error',
};
const JOBS: Readonly<Record<string, readonly [string, string]>> = {
  alerts: ['แจ้งเตือน', 'ทุก 15 นาที'], news: ['ข่าว', 'ทุก 15 นาที'], valuation: ['มูลค่าหุ้น', 'ทุก 10 นาที'], 'daily-snapshot': ['ภาพรายวัน', 'หลังตลาดปิด'],
};

const problemsOf = (view: OpsLiveView) => view.report.services
  .filter((state) => state.cause === 'root').sort((a, b) => Number(b.level === 'down') - Number(a.level === 'down'));

function useCentre(first: OpsLiveView | null) {
  const player = useRef<OpsScenePlayer>(null);
  const live = useOpsLive(first, useCallback((events: OpsEventRow[], view: OpsLiveView) => player.current?.arrive(events, view), []));
  return { player, ...live };
}

/** The whole operations screen. `diagnostics` is the server's own configuration report. */
export function OpsMonitor({ first, diagnostics }: { first: OpsLiveView | null; diagnostics: ReactNode }) {
  const { view, lost, refresh, player } = useCentre(first);
  const [tab, setTab] = useState<TabId>('live');
  const [picked, setPicked] = useState<OpsServiceId | null>(null);
  if (!view) return <><Waiting lost={lost} />{diagnostics}</>;

  const problems = problemsOf(view);
  const selected = picked ?? problems[0]?.id ?? 'price';
  const look = (id: OpsServiceId) => { setPicked(id); setTab('data'); };
  const again = (event: OpsEventRow) => {
    setPicked(event.service);
    setTab('live');
    window.scrollTo({ top: 0 });
    window.setTimeout(() => player.current?.replay(event, view), 350);
  };

  return (
    <div data-testid="ops-monitor" data-level={view.report.overall} data-store={view.store}>
      <div className="ops-seg ops-tabs" role="group" aria-label="ส่วนของหน้านี้">
        {TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <Notices view={view} lost={lost} />
      <div className={lost ? 'ops-stale' : undefined}>
        {/* Kept mounted so a light in flight is not lost when another tab is opened. */}
        <div hidden={tab !== 'live'}>
          <div className="ops-live">
            <div className="ops-hero" data-level={view.report.overall}>
              <div className="ops-hero-scene"><OpsScene ref={player} view={view} selected={selected} onSelect={setPicked} /></div>
              <Counts view={view} />
              <Verdict view={view} problems={problems} onFix={() => setTab('fix')} onLook={look} />
              <Failures view={view} />
              <Quota view={view} />
            </div>
          </div>
          <div className="ops-two">
            <section className="ops-card"><h2 className="ops-h2">9 บริการ</h2><Services view={view} selected={selected} onSelect={setPicked} /></section>
            <Problems view={view} problems={problems} onLook={look} />
          </div>
          <section className="ops-card ops-gap">
            <div className="ops-row"><h2 className="ops-h2">เหตุการณ์ล่าสุด</h2><button type="button" onClick={() => setTab('log')}>ดูทั้งหมด</button></div>
            <Log events={view.events.slice(-6)} view={view} onPlay={again} />
          </section>
        </div>
        {tab === 'news' && <NewsTab view={view} />}
        {tab === 'data' && <DataTab view={view} selected={selected} onSelect={setPicked} />}
        {tab === 'log' && <LogTab view={view} onPlay={again} />}
        {tab === 'fix' && (
          <div className="ops-two">
            <OpsControls view={view} onDone={refresh} />
            <Jobs view={view} />
          </div>
        )}
      </div>
      {tab === 'fix' && diagnostics}
    </div>
  );
}

/** The same picture on the landing page, with only the answer beside it. */
export function OpsGlance({ first, children }: { first: OpsLiveView | null; children?: ReactNode }) {
  const { view, lost, player } = useCentre(first);
  const [picked, setPicked] = useState<OpsServiceId | null>(null);
  if (!view) return <Waiting lost={lost} />;
  const problems = problemsOf(view);
  const chosen = view.report.services.find((state) => state.id === picked);
  return (
    <section className="ops-glance" data-level={view.report.overall} data-testid="ops-glance">
      <div className="ops-glance-head">
        <div>
          <b>{overallText(view)}</b>
          <span>
            {chosen ? `${view.names[chosen.id].name}: ${chosen.headline} · ${chosen.detail}`
              : problems.length ? problems.map((state) => `${view.names[state.id].name}: ${state.headline}`).join(' · ') : `วัดได้ ${view.report.measured} จาก 9 บริการ`}
          </span>
        </div>
        <Link href="/admin/reliability" prefetch={false} className="ops-button">เปิดเต็ม</Link>
      </div>
      {lost && <p className="ops-notice" role="status">อ่านข้อมูลไม่ได้ตั้งแต่ {timeText(lost.since)} น. · {TROUBLE_TEXT[lost.why]}</p>}
      <div className={lost ? 'ops-stale' : undefined}>
        <OpsScene ref={player} view={view} selected={picked} onSelect={setPicked} />
      </div>
      {children}
    </section>
  );
}

function Waiting({ lost }: { lost: OpsLost | null }) {
  return <p className="ops-notice" role="status">{lost ? `อ่านข้อมูลไม่ได้ · ${TROUBLE_TEXT[lost.why]}` : 'กำลังอ่านข้อมูล…'}</p>;
}

function Notices({ view, lost }: { view: OpsLiveView; lost: OpsLost | null }) {
  const tight = view.usage?.filter((row) => ['slow', 'down'].includes(usageLevel(row))) ?? [];
  return (
    <>
      {lost && <p className="ops-notice" role="status" data-testid="ops-lost">อ่านข้อมูลไม่ได้ตั้งแต่ {timeText(lost.since)} น. ภาพด้านล่างเป็นของเดิม · {TROUBLE_TEXT[lost.why]}</p>}
      {!lost && view.store === 'missing' && <p className="ops-notice" data-testid="ops-missing">ยังไม่ได้เปิดที่เก็บเหตุการณ์ (ต้องรัน SQL ก่อน) บริการที่ไม่มีหลักฐานอื่นจึงขึ้นว่า “ยังไม่มีข้อมูล”</p>}
      {!lost && tight.length > 0 && <p className="ops-notice" data-testid="ops-tight">โควตาวันนี้ใกล้หมดหรือหมดแล้ว: {tight.map((row) => `${row.name} ${whole(row.today)}/${whole(row.limit!)}`).join(' · ')} · เริ่มนับใหม่ 07:00 น.</p>}
      {!lost && view.store === 'unavailable' && <p className="ops-notice">อ่านที่เก็บเหตุการณ์ไม่ได้ตอนนี้ สถานะด้านล่างมาจากข้อมูลส่วนอื่นที่ยังอ่านได้</p>}
    </>
  );
}

const usageLevel = ({ today, limit }: UsageRow): OpsLevel => !limit ? 'none' : today >= limit ? 'down' : today >= limit * 0.8 ? 'slow' : 'ok';
const whole = (value: number) => value.toLocaleString('en-US');

/** Requests sent to each outside service since 07:00, Thai time. */
function Usage({ rows }: { rows: OpsLiveView['usage'] }) {
  return (
    <section className="ops-card ops-gap" data-testid="ops-usage">
      <div className="ops-row"><h2 className="ops-h2">การเรียกบริการภายนอกวันนี้</h2><span className="ops-dim">เริ่มนับใหม่ 07:00 น.</span></div>
      {!rows?.length ? <p className="ops-dim">{rows ? 'ยังไม่มีข้อมูล ตัวเลขจะขึ้นเมื่อเว็บเรียกบริการภายนอกครั้งแรก' : 'อ่านข้อมูลไม่ได้ตอนนี้'}</p> : (
        <table className="ops-table">
          <thead><tr><th>บริการ</th><th>วันนี้</th><th>ไม่สำเร็จ</th><th>ปกติต่อวัน</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td data-l="บริการ"><b>{row.name}</b></td>
                <td data-l="วันนี้">
                  <div className="ops-use">
                    <span className="ops-num">{whole(row.today)}{row.limit ? ` / ${whole(row.limit)}` : ''}</span>
                    {row.limit ? <Bar share={row.today / row.limit} level={usageLevel(row)} /> : null}
                  </div>
                </td>
                <td data-l="ไม่สำเร็จ"><span className={`ops-num ${row.failedToday ? 'ops-warn' : ''}`}>{whole(row.failedToday)}</span></td>
                <td data-l="ปกติต่อวัน"><span className="ops-num">{row.usual === null ? 'รอข้อมูลวันแรก' : whole(row.usual)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="ops-dim">นับทุกครั้งที่เซิร์ฟเวอร์เว็บเรียกออกไปจริง รวมการลองซ้ำ ไม่นับคำตอบที่ใช้ของเก่าในแคช ไม่รวมตัวส่งราคาสดบน Railway บริการที่ไม่มีตัวเลขหลัง / คือยังไม่รู้เพดานจริง</p>
    </section>
  );
}

function Counts({ view }: { view: OpsLiveView }) {
  const five = opsTotals(lastMinutes(view, 5));
  const cells: Array<[string, string, string?]> = [
    ['งานที่วัด', String(five.total)], ['สำเร็จ', String(five.passed), five.passed ? 'ops-good' : undefined],
    ['ล้มเหลว', String(five.failed), five.failed ? 'ops-bad' : undefined],
    ['อัตราผ่าน', five.total ? `${Math.round(five.passed / five.total * 100)}%` : '—'], ['ตอบเฉลี่ย', msText(five.averageMs)],
  ];
  return (
    <div className="ops-counts">
      <p>5 นาทีล่าสุด</p>
      {view.store !== 'ready' || !five.total
        ? <div className="ops-wide"><small>{view.store === 'ready' ? 'ไม่มีงานที่วัดได้ในช่วงนี้' : 'ยังไม่มีข้อมูล'}</small></div>
        : cells.map(([label, value, tone]) => <div key={label}><small>{label}</small><b className={`ops-num ${tone ?? ''}`}>{value}</b></div>)}
    </div>
  );
}

function Verdict({ view, problems, onFix, onLook }: {
  view: OpsLiveView; problems: OpsServiceState[]; onFix: () => void; onLook: (id: OpsServiceId) => void;
}) {
  const { score, measured } = view.report;
  const first = problems[0];
  const fixable = first && (first.id === 'gemini' || first.id === 'news');
  return (
    <div className="ops-verdict">
      <div className="ops-score">
        <b className="ops-num">{score ?? '—'}</b>
        <span>คะแนนสุขภาพ<small>{score === null ? `วัดได้แค่ ${measured} จาก 9` : `จาก ${measured} บริการที่วัดได้`}</small></span>
      </div>
      <p className="ops-say" aria-live="polite">{overallText(view)}</p>
      {first ? (
        <div>
          <b>{view.names[first.id].name}: {first.headline}</b>
          <small>{first.detail}</small>
          <button type="button" className="ops-primary" onClick={() => fixable ? onFix() : onLook(first.id)}>{fixable ? 'ไปที่เครื่องมือแก้' : 'ดูรายละเอียด'}</button>
        </div>
      ) : <small>{measured === 9 ? 'ทั้ง 9 ตัวทำงานปกติ' : `อีก ${9 - measured} ตัวยังไม่มีการใช้งานให้วัด`}</small>}
    </div>
  );
}

function Failures({ view }: { view: OpsLiveView }) {
  const list = failuresByService(view).slice(0, 5);
  if (!list.length) return null;
  return <div className="ops-failures"><b>ล้มเหลวใน 60 นาที</b>{list.map(({ id, count }) => <span key={id}>{view.names[id].name} <i className="ops-num">{count}</i></span>)}</div>;
}

function Bar({ share, level }: { share: number; level: OpsLevel }) {
  return <div className="ops-meter"><i data-level={level} style={{ width: `${Math.max(0, Math.min(100, share * 100))}%` }} /></div>;
}

function Quota({ view }: { view: OpsLiveView }) {
  const { quota } = view;
  const share = quota && quota.limit > 0 ? quota.usedToday / quota.limit : 0;
  return (
    <div className="ops-quota">
      <div className="ops-row"><span>โควตา {view.names.gemini.name} วันนี้</span><b className="ops-num">{quota ? `${quota.usedToday}/${quota.limit}` : '—'}</b></div>
      {quota ? <><Bar share={share} level={share >= 1 ? 'down' : share >= 0.8 ? 'slow' : 'ok'} /><small>{quota.usedToday >= quota.limit ? 'เต็มแล้ว เริ่มใหม่ 07:00 น.' : quota.fullAt ? `อัตรานี้จะเต็มราว ${timeText(quota.fullAt)} น.` : 'เพดานที่เราตั้งเอง'}</small></> : <small>ยังไม่มีข้อมูล</small>}
    </div>
  );
}

function Services({ view, selected, onSelect }: { view: OpsLiveView; selected: OpsServiceId; onSelect: (id: OpsServiceId) => void }) {
  return (
    <ul className="ops-services" data-testid="ops-services">
      {view.report.services.map((state) => (
        <li key={state.id}>
          <button type="button" aria-pressed={state.id === selected} data-level={state.level} data-service={state.id} onClick={() => onSelect(state.id)}>
            <i className="ops-dot" data-level={state.level} />
            <span>{view.names[state.id].name}<small>{state.headline} · {state.detail}</small></span>
            <em>{stateWord(state, view.names) || (state.level === 'ok' ? 'ปกติ' : 'ไม่มีข้อมูล')}</em>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Problems({ view, problems, onLook }: { view: OpsLiveView; problems: OpsServiceState[]; onLook: (id: OpsServiceId) => void }) {
  const closed = view.incidents.filter((row) => row.closedAt !== null);
  const ended = (row: OpsIncidentRow) => <div key={row.id} className="ops-line"><span>{view.names[row.service].name}: {row.headline}<small>{sinceText(row.closedAt!, view.at)}</small></span><span className="ops-dim">นาน {lengthText(row.closedAt! - row.openedAt)}</span></div>;
  return (
    <section className="ops-card" data-testid="ops-problems">
      <div className="ops-row"><h2 className="ops-h2">กล่องปัญหา</h2><span className="ops-dim">{problems.length ? `${problems.length} เรื่อง` : ''}</span></div>
      {!problems.length && <p>{view.report.measured ? 'ไม่พบปัญหาจากสิ่งที่วัดได้' : 'ยังไม่มีข้อมูล'}</p>}
      {problems.map((state) => {
        const open = view.incidents.find((row) => row.closedAt === null && row.service === state.id);
        const followers = view.report.services.filter((other) => other.cause === 'follow' && other.because === state.id);
        const gap = open && view.deploy.at !== null ? open.openedAt - view.deploy.at : null;
        return (
          <article key={state.id} className="ops-problem" data-level={state.level}>
            <h3>{view.names[state.id].name}: {state.headline}</h3>
            <dl>
              <div><dt>เริ่ม</dt><dd>{open ? `${timeText(open.openedAt)} น. · นาน ${lengthText(view.at - open.openedAt)}` : 'ยังไม่ได้บันทึกเวลาเริ่ม'}</dd></div>
              <div><dt>อาการ</dt><dd>{state.detail}</dd></div>
              <div><dt>อาจกระทบ</dt><dd>{IMPACT[state.id]}{followers.length ? ` และทำให้ช้าตาม: ${followers.map((other) => view.names[other.id].name).join(', ')}` : ''}</dd></div>
              {state.because && <div><dt>อาจมาจาก</dt><dd>{view.names[state.because].name}</dd></div>}
              {gap !== null && gap >= 0 && <div><dt>โค้ด</dt><dd className={gap < 30 * 60_000 ? 'ops-warn' : undefined}>ขึ้นก่อนเริ่มพัง {lengthText(gap)}{gap < 30 * 60_000 ? ' เช็กตรงนี้ก่อน' : ''}</dd></div>}
            </dl>
            <button type="button" onClick={() => onLook(state.id)}>ดูกราฟ</button>
          </article>
        );
      })}
      {closed.length > 0 && <h3 className="ops-h3">หายแล้ว</h3>}
      {closed.slice(0, 5).map(ended)}
      {closed.length > 5 && <details className="ops-more"><summary>ก่อนหน้านี้อีก {closed.length - 5} เรื่อง</summary>{closed.slice(5).map(ended)}</details>}
    </section>
  );
}

function Log({ events, view, onPlay }: { events: readonly OpsEventRow[]; view: OpsLiveView; onPlay: (event: OpsEventRow) => void }) {
  if (!events.length) return <p className="ops-dim">{view.store === 'ready' ? 'ยังไม่มีเหตุการณ์ใน 60 นาทีที่ผ่านมา' : 'ยังไม่มีข้อมูล'}</p>;
  return (
    <ul className="ops-log" data-testid="ops-log">
      {[...events].reverse().map((event) => (
        <li key={event.id}>
          <button type="button" data-status={event.status} onClick={() => onPlay(event)} aria-label={`เล่นซ้ำ ${view.names[event.service].name} ${eventText(event)}`}>
            <time className="ops-num">{clockText(event.at)}</time><b>{view.names[event.service].name}</b><span>{eventText(event)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function LogTab({ view, onPlay }: { view: OpsLiveView; onPlay: (event: OpsEventRow) => void }) {
  const [only, setOnly] = useState(false);
  const [frozen, setFrozen] = useState<OpsEventRow[] | null>(null);
  const events = (frozen ?? view.events).filter((event) => !only || event.status === 'failed' || event.status === 'empty' || event.status === 'slow');
  return (
    <section className="ops-card ops-gap">
      <div className="ops-row">
        <h2 className="ops-h2">Log 60 นาที</h2>
        <div className="ops-buttons">
          <button type="button" aria-pressed={!only} onClick={() => setOnly(false)}>ทั้งหมด</button>
          <button type="button" aria-pressed={only} onClick={() => setOnly(true)}>เฉพาะปัญหา</button>
          <button type="button" aria-pressed={frozen !== null} onClick={() => setFrozen(frozen ? null : view.events)}>{frozen ? 'เลื่อนต่อ' : 'หยุดเลื่อน'}</button>
        </div>
      </div>
      <p className="ops-dim">แตะบรรทัดไหน จะพาไปดูแสงของบรรทัดนั้นวิ่งซ้ำ งานที่สำเร็จจำนวนมากเก็บเป็นตัวอย่าง ส่วนที่ล้มเหลวเก็บทุกครั้งเท่าที่บันทึกได้</p>
      <Log events={events} view={view} onPlay={onPlay} />
    </section>
  );
}

function NewsTab({ view }: { view: OpsLiveView }) {
  const { facts, steps } = view.news;
  const waiting = facts ? facts.pending + facts.processing : 0;
  const { quota } = view;
  return (
    <>
      <section className="ops-card ops-gap">
        <div className="ops-row"><h2 className="ops-h2">เส้นทางข่าว</h2><span className="ops-dim">{facts ? waiting ? `รอสรุป ${waiting} ข่าว` : 'ไม่มีข่าวรอ' : 'ยังไม่มีข้อมูล'}</span></div>
        <ol className="ops-steps" data-testid="ops-steps">
          {steps.map((step) => <li key={step.id} data-level={step.level}><b>{step.label}</b><span>{step.value}</span></li>)}
        </ol>
      </section>
      <div className="ops-two">
        <section className="ops-card">
          <h2 className="ops-h2">งานแปลและสรุป</h2>
          {facts ? <>
            <p className="ops-big ops-num">{facts.doneToday}<small> ข่าวใน 24 ชม.</small></p>
            <Line label="รอสรุปได้เลย" value={`${facts.due} ข่าว`} />
            <Line label="ไม่ผ่านการตรวจ" value={`${facts.failed} ข่าว`} tone={facts.failed ? 'ops-warn' : undefined} />
            <Line label="สรุปสำเร็จล่าสุด" value={facts.lastSummaryAt ? sinceText(facts.lastSummaryAt, view.at) : 'ยังไม่มีข้อมูล'} />
          </> : <p className="ops-dim">ยังไม่มีข้อมูล</p>}
        </section>
        <section className="ops-card">
          <h2 className="ops-h2">โควตาวันนี้</h2>
          <Quota view={view} />
          <Line label="token ขาเข้า" value={quota ? quota.tokensIn.toLocaleString('en-US') : '—'} />
          <Line label="token ขาออก" value={quota ? quota.tokensOut.toLocaleString('en-US') : '—'} />
          <p className="ops-dim">เป็นเพดานที่เราตั้งเอง ไม่ใช่เพดานของผู้ให้บริการ และนับ token เฉพาะข่าวที่สรุปสำเร็จ</p>
        </section>
      </div>
    </>
  );
}

function Line({ label, value, tone }: { label: ReactNode; value: string; tone?: string }) {
  return <div className="ops-line"><span>{label}</span><span className={`ops-num ${tone ?? ''}`}>{value}</span></div>;
}

function DataTab({ view, selected, onSelect }: { view: OpsLiveView; selected: OpsServiceId; onSelect: (id: OpsServiceId) => void }) {
  const state = view.report.services.find((one) => one.id === selected)!;
  const { facts } = view.news;
  const jobAt = (job: string) => view.jobs.find((row) => row.job === job && row.status !== 'failed')?.finishedAt ?? null;
  const fresh: Array<[string, number | null]> = [
    ['ราคาหุ้นที่ดึงสำเร็จ', lastPassedAt(view, 'price')], ['กราฟที่ดึงสำเร็จ', lastPassedAt(view, 'chart')], ['ข่าวใหม่เข้า', facts?.lastStoryAt ?? null],
    ['ข่าวสรุปเสร็จ', facts?.lastSummaryAt ?? null], ['รอบแจ้งเตือน', jobAt('alerts')], ['มูลค่าหุ้น', jobAt('valuation')], ['ภาพรายวัน', jobAt('daily-snapshot')], ['webhook ชำระเงิน', view.webhookAt],
  ];
  const crashes = opsTotals(view.minutes.filter((row) => row.service === 'web' && row.stage === 'browser')).failed;
  const web = opsTotals(view.minutes.filter((row) => row.service === 'web' && !BROWSER_STAGES.has(row.stage)));
  const loads = opsTotals(view.minutes.filter((row) => row.service === 'web' && row.stage === 'page-load'));
  return (
    <>
      <div className="ops-chips ops-gap" role="group" aria-label="เลือกบริการ">
        {view.report.services.map((one) => <button key={one.id} type="button" aria-pressed={one.id === selected} onClick={() => onSelect(one.id)}><i className="ops-dot" data-level={one.level} />{view.names[one.id].name}</button>)}
      </div>
      <section className="ops-card ops-gap">
        <div className="ops-row"><h2 className="ops-h2">{view.names[selected].name}</h2><span className="ops-dim">{view.names[selected].provider}</span></div>
        <p>{state.headline} <span className="ops-dim">· {state.detail}</span></p>
        <Speed view={view} service={selected} />
      </section>
      <OpsWeekCard names={view.names} />
      <Usage rows={view.usage} />
      <div className="ops-two">
        <section className="ops-card">
          <h2 className="ops-h2">ความสดของข้อมูล</h2>
          {fresh.map(([label, at]) => <Line key={label} label={label} value={at === null ? 'ยังไม่มีข้อมูล' : sinceText(at, view.at)} />)}
          <p className="ops-dim">ราคาและกราฟนับเฉพาะ 60 นาทีล่าสุด ช่วงตลาดปิดหรือไม่มีคนเปิดหน้า เวลาจะไม่ขยับ ซึ่งไม่ถือว่าเสีย</p>
        </section>
        <section className="ops-card">
          <h2 className="ops-h2">ฝั่งผู้ใช้ ใน 60 นาที</h2>
          <Line label="คำขอที่วัด" value={view.store === 'ready' ? String(web.total) : 'ยังไม่มีข้อมูล'} />
          <Line label="คำขอที่พัง" value={view.store === 'ready' ? String(web.failed) : 'ยังไม่มีข้อมูล'} tone={web.failed ? 'ops-bad' : undefined} />
          <Line label="เปิดหน้าเฉลี่ย (สุ่มวัด 1 ใน 4)" value={loads.total ? `${msText(loads.averageMs)} จาก ${loads.total} ครั้ง` : 'ยังไม่มีข้อมูล'} tone={loads.averageMs !== null && loads.averageMs > 4_000 ? 'ops-warn' : undefined} />
          <Line label="error ในเครื่องผู้ใช้" value={view.store === 'ready' ? String(crashes) : 'ยังไม่มีข้อมูล'} tone={crashes ? 'ops-warn' : undefined} />
          <Line label="โค้ดที่ใช้อยู่" value={view.deploy.build ?? 'ไม่ทราบ'} />
          <Line label="ขึ้นเมื่อ" value={view.deploy.at ? sinceText(view.deploy.at, view.at) : 'ไม่ทราบ'} />
        </section>
      </div>
    </>
  );
}

/** Average time a minute for the last hour, with the minutes that failed shaded. */
function Speed({ view, service }: { view: OpsLiveView; service: OpsServiceId }) {
  const title = useId();
  const series = minuteSeries(view, service);
  const timed = series.filter((point) => point.ms !== null);
  if (!series.some((point) => point.total)) return <p className="ops-chart-empty">ยังไม่มีข้อมูลใน 60 นาทีที่ผ่านมา</p>;
  const top = Math.max(100, ...timed.map((point) => point.ms!)) * 1.15;
  const X = (i: number) => (i + 0.5) / 60 * 100;
  const Y = (ms: number) => 100 - ms / top * 92;
  const joined: string[] = [];
  series.forEach((point, i) => { if (point.ms !== null) joined.push(`${series[i - 1]?.ms == null ? 'M' : 'L'}${X(i)} ${Y(point.ms)}`); });
  return (
    <figure className="ops-chart">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-labelledby={title}>
        <title id={title}>{`เวลาตอบเฉลี่ยต่อนาทีของ ${view.names[service].name} สูงสุด ${msText(timed.length ? Math.max(...timed.map((point) => point.ms!)) : null)}`}</title>
        {[25, 50, 75].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} stroke="#1c2822" vectorEffect="non-scaling-stroke" />)}
        {series.map((point, i) => point.failed ? <rect key={point.minute} x={i / 60 * 100} width={100 / 60} y="0" height="100" fill="#ff5252" fillOpacity=".28" /> : null)}
        <path d={joined.join('')} fill="none" stroke="#1fc98b" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="ops-chart-dots" aria-hidden="true">{series.map((point, i) => point.ms === null ? null : <i key={point.minute} style={{ left: `${X(i)}%`, top: `${Y(point.ms)}%` }} title={`${timeText(point.minute * 60_000)} · ${msText(point.ms)} · ${point.total} ครั้ง`} />)}</div>
      <figcaption><span>60 นาทีก่อน</span><span>บนสุด {msText(top)} · แถบแดง = มีครั้งที่พัง</span><span>ตอนนี้</span></figcaption>
    </figure>
  );
}

function Jobs({ view }: { view: OpsLiveView }) {
  return (
    <section className="ops-card" data-testid="ops-jobs">
      <h2 className="ops-h2">งานตั้งเวลา</h2>
      {Object.entries(JOBS).map(([job, [label, every]]) => {
        const run = view.jobs.find((row) => row.job === job);
        return (
          <div key={job} className="ops-line">
            <span>{label}<small>{every}</small></span>
            <span className={run?.status === 'failed' ? 'ops-bad' : run?.status === 'partial' ? 'ops-warn' : ''}>
              {run ? `${run.status === 'ok' ? 'สำเร็จ' : run.status === 'partial' ? 'เสร็จบางส่วน' : 'ล้มเหลว'} ${sinceText(run.finishedAt, view.at)}` : 'ยังไม่มีข้อมูล'}
            </span>
          </div>
        );
      })}
    </section>
  );
}

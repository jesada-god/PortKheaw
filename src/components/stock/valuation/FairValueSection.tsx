'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { DataState } from '@/src/components/ui/DataState';
import { ResponsiveDialog } from '@/src/components/ui/ResponsiveDialog';
import { Skeleton } from '@/src/components/ui/Skeleton';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import {
  METHOD_NAME, PROFILE_TEXT, UNAVAILABLE_TEXT, assumptionRows, comparedToBand, comparedToPrice, goingRateText, groupGapText, outlookText, qualityRows, reasonText, roughNotes, roundedEstimate, takeaway, waitText, type FormatPrice,
} from '@/src/lib/valuation/presentation';
import { scenariosOf } from '@/src/lib/valuation/scenario';
import type { UnavailableReason, ValuationHistory, ValuationResult } from '@/src/lib/valuation/types';
import styles from '../analysis.module.css';
import { usePriceDisplay } from '../price-display';
import { PastValues } from './PastValues';
import { TryScenario } from './TryScenario';
import { useValuation } from './useValuation';

type Available = Extract<ValuationResult, { status: 'available' }>;

/** มูลค่าเหมาะสม: the range we worked out, why, what lies ahead, and the working on tap. */
export function FairValueSection({ symbol, isFund, price }: {
  symbol: string;
  isFund: boolean;
  /** The header's own price in dollars, so the gap agrees with what the page shows. */
  price: number | null;
}) {
  const { state, retry } = useValuation(symbol, !isFund);
  const result = state.view?.result ?? null;
  const wait = state.view?.wait && { ...state.view.wait, seenAt: state.seenAt };
  const history = state.view?.result ? state.view.history ?? null : null;
  const refused: UnavailableReason | null = isFund ? 'fund'
    : state.status !== 'ready' ? null
      : result === null ? (state.view.result === null ? state.view.reason : null)
        : result.status === 'unavailable' ? result.reason : null;

  return (
    <section aria-labelledby="fair-value-heading" data-testid="fair-value-card" className={`${styles.section} ${styles.alt} min-w-0`}>
      <h2 id="fair-value-heading" className={styles.label}>มูลค่าเหมาะสม</h2>
      {result?.status === 'available' && !refused && (
        <p className={`${styles.small} mt-1`}>ใช้ดูว่าราคาตอนนี้คาดหวังกับธุรกิจไว้แค่ไหน ใช้เพื่อประกอบการตัดสินใจเท่านั้น</p>
      )}
      {refused ? (
        <div className="mt-3">
          <p className={styles.h2}>ยังประเมินหุ้นนี้ไม่ได้</p>
          <p className="mt-1 text-[15px] leading-7 text-[var(--a-ink-2)]">{refused === 'pending' && wait ? waitText(wait, wait.seenAt) : UNAVAILABLE_TEXT[refused]}</p>
        </div>
      ) : (
        <DataState
          state={state.status}
          onRetry={retry}
          className="mt-3"
          skeleton={<div className="grid gap-3"><Skeleton className="h-9 w-44" /><Skeleton className="h-4 w-36" /><Skeleton className="mt-2 h-20 w-full" /></div>}
        >
          {result?.status === 'available' && <Value result={result} price={price} history={history} />}
        </DataState>
      )}
      {result?.status === 'available' && !refused && (
        <p className={`${styles.small} mt-4`}>ประเมินโดย PortKheaw จากงบล่าสุด · ไม่ใช่คำแนะนำซื้อขาย</p>
      )}
    </section>
  );
}

function Value({ result, price, history }: { result: Available; price: number | null; history: ValuationHistory | null }) {
  const [open, setOpen] = useState(false);
  const [trying, setTrying] = useState(false);
  const scenarios = scenariosOf(result);
  const display = usePriceDisplay('USD');
  const format: FormatPrice = (value) => display.format(value) ?? '';
  const { band } = result;
  const estimate = (value: number, unit: boolean) => {
    const rounded = roundedEstimate(value, display.scale);
    const text = display.format(rounded.value, { min: rounded.digits }) ?? '';
    return unit || !display.currency ? text : text.replace(` ${display.currency}`, '');
  };
  const range = (low: number, high: number) => `${estimate(low, false)} – ${estimate(high, true)}`;
  const gap = band ? comparedToBand(band, price) : comparedToPrice(result.value, price);
  const summary = takeaway(result.reasons);
  const why = result.reasons.filter((reason) => reason.id !== 'reverse-dcf');
  const ahead = [
    ...result.reasons.filter((reason) => reason.id === 'reverse-dcf').map((reason) => reasonText(reason, format)),
    ...(result.nextYearEps === undefined ? [] : [outlookText(result.nextYearEps, price, format)]),
  ];
  const profile = result.assumptions.profile && !result.rough?.some((reason) => reason === 'all-methods' || reason === 'stand-in') ? PROFILE_TEXT[result.assumptions.profile] : null;
  const { quality } = result;
  const wholeGroup = quality ? groupGapText(quality) : null;
  const rough = roughNotes(result.rough ?? [], result.methods.map((method) => method.value), format, Boolean(band));
  return (
    <>
      <p className="figure-lead mt-2 break-words text-[clamp(30px,9.7vw,38px)] font-semibold leading-[1.4] text-[var(--a-ink)]" data-testid="fair-value-amount">{band ? range(band.low, band.high) : format(result.value)}</p>
      {band && <p className="text-[15px] leading-7 text-[var(--a-ink-2)]">ค่ากลาง {estimate(result.value, true)}</p>}
      {gap && <p className="mt-1 text-base font-semibold text-[var(--a-ink)]">{gap}</p>}
      {summary && <p data-testid="fair-value-takeaway" className="mt-1 break-words text-[15px] leading-7 text-[var(--a-ink-2)]">{summary}</p>}
      {band && <p className={`${styles.small} mt-1`}>ทดสอบย้อนหลังแล้ว ราคาในอีก 1 ปีอยู่ในช่วงแบบนี้ราวครึ่งหนึ่งของเวลา</p>}
      {wholeGroup && <p data-testid="fair-value-group" className="mt-1 break-words text-[15px] leading-7 text-[var(--a-ink-2)]">{wholeGroup}</p>}
      {rough.length > 0 && (
        <div data-testid="fair-value-rough" className="mt-3 text-[15px] leading-7 text-[var(--a-ink-2)]">
          <p className="font-semibold text-[var(--a-ink)]">ประเมินคร่าวๆ</p>
          {rough.map((note) => <p key={note} className="break-words">{note}</p>)}
        </div>
      )}
      <h3 className="mt-6 text-base font-semibold text-[var(--a-ink)]">เพราะอะไร</h3>
      {profile && (
        <p data-testid="fair-value-profile" className="mt-2 break-words text-[15px] leading-7 text-[var(--a-ink-2)]">
          <span className="font-semibold text-[var(--a-ink)]">{profile.label}</span>
          <span className="block">{profile.why}</span>
        </p>
      )}
      <Points items={why.map((reason) => reasonText(reason, format))} />
      {ahead.length > 0 && (
        <div data-testid="fair-value-ahead">
          <h3 className="mt-6 text-base font-semibold text-[var(--a-ink)]">มองไปข้างหน้า</h3>
          <Points items={ahead} />
        </div>
      )}
      {quality && (
        <div data-testid="fair-value-quality">
          <h3 className="mt-6 text-base font-semibold text-[var(--a-ink)]">คุณภาพธุรกิจ</h3>
          <p className={`${styles.small} mt-1`}>เทียบกับกลุ่มเดียวกัน {quality.companies} บริษัท ไม่ได้ใช้คำนวณช่วงราคา</p>
          <dl className="mt-2 grid gap-3">
            {qualityRows(quality).map(({ label, value, note }) => (
              <div key={label} className="flex min-w-0 items-baseline justify-between gap-4">
                <dt className="min-w-0 break-words text-[15px] leading-6 text-[var(--a-ink-2)]">{label}<span className={`${styles.small} block`}>{note}</span></dt>
                <dd className="shrink-0 text-right text-[15px] font-semibold tabular-nums text-[var(--a-ink)]">{value}</dd>
              </div>
            ))}
          </dl>
          {result.goingRate && <p data-testid="fair-value-going-rate" className="mt-3 break-words text-[15px] leading-7 text-[var(--a-ink-2)]">{goingRateText(result.goingRate, price, format)}</p>}
        </div>
      )}
      {history && <PastValues history={history} today={{ date: result.date, price: price ?? result.price, ...band }} display={display} range={range} />}
      {scenarios.length > 0 && (
        <button type="button" aria-haspopup="dialog" aria-expanded={trying} onClick={() => setTrying(true)} className={`${styles.secondary} mt-6`}>
          ลองปรับสมมติฐานเอง
        </button>
      )}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={`${styles.link} mt-3 gap-1`}
      >
        ดูรายละเอียดการคำนวณ <ChevronRight aria-hidden="true" size={16} />
      </button>
      <ResponsiveDialog isOpen={trying} onClose={() => setTrying(false)} title="ลองปรับสมมติฐานเอง">
        <TryScenario scenarios={scenarios} price={price ?? result.price} format={format} />
      </ResponsiveDialog>
      <ResponsiveDialog isOpen={open} onClose={() => setOpen(false)} title="รายละเอียดการคำนวณ">
        <Working result={result} format={format} />
      </ResponsiveDialog>
    </>
  );
}

function Points({ items }: { items: string[] }) {
  return (
    <ul className="mt-2 grid gap-2">
      {items.map((text) => (
        <li key={text} className="flex min-w-0 gap-2.5 text-[15px] leading-7 text-[var(--a-ink-2)]">
          <span aria-hidden="true" className="mt-[0.7rem] size-1.5 shrink-0 rounded-full bg-[var(--a-ink-3)]" />
          <span className="min-w-0 break-words">{text}</span>
        </li>
      ))}
    </ul>
  );
}

function Rows({ items }: { items: Array<{ label: string; value: string }> }) {
  return (
    <dl className="mt-1 divide-y divide-[var(--hairline)]">
      {items.map(({ label, value }) => (
        <div key={label} className="flex min-w-0 items-baseline justify-between gap-4 py-2.5 text-sm">
          <dt className="min-w-0 text-[var(--text-muted)]">{label}</dt>
          <dd className="shrink-0 text-right font-semibold tabular-nums text-[var(--text)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Working({ result, format }: { result: Available; format: FormatPrice }) {
  return (
    <div className="min-w-0 space-y-6">
      <section>
        <h3 className="text-sm font-semibold text-[var(--text)]">วิธีและน้ำหนัก</h3>
        <ul className="mt-1 divide-y divide-[var(--hairline)]">
          {result.methods.map((method) => (
            <li key={method.id} className="flex min-w-0 items-baseline justify-between gap-4 py-2.5 text-sm">
              <span className="min-w-0 text-[var(--text)]">{METHOD_NAME[method.id]}<span className="block text-[13px] text-[var(--text-muted)]">น้ำหนัก {Math.round(method.weight * 100)}%</span></span>
              <span className="shrink-0 font-semibold tabular-nums text-[var(--text)]">{format(method.value)}</span>
            </li>
          ))}
          {result.rough?.includes('wide') && (
            <li className="py-2.5 text-[13px] leading-5 text-[var(--text-muted)]">แต่ละวิธีต่างกันเกิน 2 เท่า จึงไม่ได้ใช้ค่าเฉลี่ยของทุกวิธี</li>
          )}
          <li className="flex items-baseline justify-between gap-4 py-2.5 text-sm font-bold text-[var(--text)]">
            <span>{result.band ? 'ค่ากลาง' : 'มูลค่าเหมาะสม'}</span><span className="shrink-0 tabular-nums">{format(result.value)}</span>
          </li>
        </ul>
      </section>
      <section>
        <h3 className="text-sm font-semibold text-[var(--text)]">สมมติฐาน</h3>
        <Rows items={assumptionRows(result.assumptions, format)} />
      </section>
      <section>
        <h3 className="text-sm font-semibold text-[var(--text)]">ข้อมูลที่ใช้</h3>
        <Rows items={[
          { label: 'งบถึงวันที่', value: formatThaiDateOnly(result.statement.periodEnd) },
          ...(result.statement.filedAt ? [{ label: 'บริษัทยื่นงบเมื่อ', value: formatThaiDateOnly(result.statement.filedAt) }] : []),
          { label: 'คำนวณจากราคาปิดวันที่', value: formatThaiDateOnly(result.date) },
        ]} />
      </section>
      <p className="text-[13px] leading-5 text-[var(--text-muted)]">ค่าหุ้นที่จ่ายพนักงานถูกหักเป็นต้นทุนแล้ว จำนวนหุ้นใช้ตัวเลขล่าสุดในงบ</p>
      {result.nextYearEps !== undefined && <p className="text-[13px] leading-5 text-[var(--text-muted)]">กำไรที่นักวิเคราะห์คาดเป็นข้อมูลประกอบ ไม่ได้ใช้คำนวณมูลค่า</p>}
    </div>
  );
}

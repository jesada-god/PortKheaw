'use client';

import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { DataState } from '@/src/components/ui/DataState';
import { Skeleton } from '@/src/components/ui/Skeleton';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import {
  NO_DATA, STATEMENTS, companyValue, compareAmount, comparePoints, currencyName, formatAmount, formatPerShare,
  netMargin, periodEndText, periodName, priceToEarnings, priceToSales, statementsLookOld, summarizePeriod, yearEarlier,
  type Comparison,
} from '@/src/lib/financials/presentation';
import type { CompanyFinancials } from '@/src/lib/financials/types';
import { usePriceDisplay } from '../price-display';
import { RevenueIncomeChart } from './RevenueIncomeChart';
import { StatementTable } from './StatementTable';
import { useCompanyFinancials } from './useCompanyFinancials';

export interface NextReport { date: string; daysAway: number; confirmed: boolean }

interface FinancialsSectionProps {
  symbol: string;
  isFund: boolean;
  /** The header's own price, in the currency the stock trades in. */
  price: number | null;
  priceCurrency: string | null;
  marketCapitalization: number | null;
  nextReport: NextReport | null;
  now: string;
}

const TONE = { up: 'text-[var(--positive)]', down: 'text-[var(--negative)]', flat: 'text-[var(--flat)]' } as const;

function Figure({ label, value, change, note }: {
  label: string; value: string; change?: Comparison | null; note?: string | null;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--text-muted)]">{label}</dt>
      <dd>
        <p className={value === NO_DATA ? 'mt-1 text-sm text-[var(--text-muted)]' : 'figure-lead mt-1 break-words text-[var(--text)]'}>{value}</p>
        {change && <p className={`mt-0.5 text-xs font-semibold tabular-nums ${TONE[change.direction]}`}>{change.text}<span className="font-normal text-[var(--text-muted)]"> จากปีก่อน</span></p>}
        {note && <p className="mt-0.5 break-words text-xs leading-5 text-[var(--text-muted)]">{note}</p>}
      </dd>
    </div>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) =>
  <h3 className="text-base font-semibold text-[var(--text)]">{children}</h3>;

function PeriodToggle({ value, onChange, quarterly, annual }: {
  value: 'quarter' | 'year'; onChange: (next: 'quarter' | 'year') => void; quarterly: boolean; annual: boolean;
}) {
  return (
    <div role="group" aria-label="เลือกงวดของงบ" className="flex shrink-0 rounded-[var(--radius-control)] bg-[var(--surface)] p-1">
      {([['quarter', 'รายไตรมาส', quarterly], ['year', 'รายปี', annual]] as const).map(([id, label, available]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          disabled={!available}
          onClick={() => onChange(id)}
          className={`min-h-11 rounded-[8px] px-3 text-sm font-semibold transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${value === id ? 'bg-[var(--surface-elevated)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Statements({ data, price, priceCurrency, marketCapitalization, now }: {
  data: CompanyFinancials;
} & Pick<FinancialsSectionProps, 'price' | 'priceCurrency' | 'marketCapitalization' | 'now'>) {
  const hasQuarters = data.quarters.length > 0;
  const hasYears = data.annual.length > 0;
  const [mode, setMode] = useState<'quarter' | 'year'>(hasQuarters ? 'quarter' : 'year');
  const { currency, ttm } = data;
  const history = hasQuarters ? data.quarters : data.annual;
  const latest = history.at(-1)!;
  const before = yearEarlier(latest, history);
  const margin = netMargin(latest);
  const shown = mode === 'quarter' ? data.quarters.slice(-8) : data.annual.slice(-5);

  const pe = priceToEarnings(data, price, priceCurrency);
  const value = companyValue(data, marketCapitalization, price, priceCurrency);
  const ps = priceToSales(data, value);
  // A market value follows the page's USD/THB switch; the accounts never do.
  const display = usePriceDisplay(priceCurrency);
  const converted = value !== null && value.currency === priceCurrency?.toUpperCase();
  const yearEps = latest.fiscalQuarter === 4 ? data.annual.find((year) => year.periodEnd === latest.periodEnd)?.values.dilutedEps : undefined;
  const { cash, shortTermInvestments, totalLiabilities, debt } = latest.values;

  return (
    <div className="space-y-8">
      <div>
        <p className="text-lg font-semibold leading-8 text-[var(--text)]" data-testid="financials-summary">{summarizePeriod(latest, before)}</p>
        <p className="mt-1 text-sm leading-6 text-[var(--text-muted)]">
          {periodEndText(latest)} · สกุลเงิน{currencyName(currency)} ตามที่บริษัทรายงาน
        </p>
        {data.foreignFiler && (
          <p className="mt-2 text-sm leading-6 text-[var(--caution)]">
            หุ้นต่างชาติ: บริษัทยื่นงบในสหรัฐแบบรายปี ข้อมูลจึงไม่ครบเท่าหุ้นสหรัฐ{hasQuarters ? '' : ' และไม่มีงบรายไตรมาส'}
          </p>
        )}
        {statementsLookOld(data, now) && (
          <p className="mt-2 text-sm leading-6 text-[var(--caution)]">งบล่าสุดที่อ่านได้{periodEndText(data.latestFiling)} อาจมีงบใหม่กว่านี้ที่ยังไม่มีในระบบ</p>
        )}
        {!data.foreignFiler && ttm === null && (
          <p className="mt-2 text-sm leading-6 text-[var(--caution)]">งบย้อนหลังมีไม่ครบ 4 ไตรมาสติดกัน จึงไม่คำนวณตัวเลขรวม 12 เดือน</p>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-4" data-testid="financials-key-figures">
        <Figure label="รายได้" value={formatAmount(latest.values.revenue, currency)} change={compareAmount(latest.values.revenue, before?.values.revenue)} />
        <Figure label="กำไรสุทธิ" value={formatAmount(latest.values.netIncome, currency)} change={compareAmount(latest.values.netIncome, before?.values.netIncome)} />
        <Figure
          label="EPS ปรับลด"
          value={formatPerShare(latest.values.dilutedEps, currency)}
          change={compareAmount(latest.values.dilutedEps, before?.values.dilutedEps)}
          note={latest.values.dilutedEps === undefined && yearEps !== undefined
            ? `งบไม่ได้แยก EPS ของไตรมาส 4 · ทั้งปีงบ ${latest.fiscalYear} = ${formatPerShare(yearEps, currency)}` : null}
        />
        <Figure label="อัตรากำไรสุทธิ" value={margin === null ? NO_DATA : `${margin.toFixed(1)}%`} change={comparePoints(margin, netMargin(before))} />
      </dl>

      <section aria-label="รายได้และกำไรสุทธิ" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Heading>รายได้และกำไรสุทธิ</Heading>
          <PeriodToggle value={mode} onChange={setMode} quarterly={hasQuarters} annual={hasYears} />
        </div>
        {shown.length > 0 ? <RevenueIncomeChart key={mode} periods={shown} currency={currency} /> : null}
      </section>

      <section aria-label="ความถูกแพง" className="space-y-4">
        <Heading>ความถูกแพง</Heading>
        <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-3">
          <Figure
            label="P/E"
            value={pe.kind === 'ratio' ? `${pe.value.toFixed(1)} เท่า` : pe.kind === 'loss' ? 'ขาดทุน' : NO_DATA}
            note={pe.kind === 'ratio' ? `จ่ายกี่เท่าของกำไร 1 ปี · ${pe.method}` : pe.kind === 'loss' ? pe.method : pe.reason}
          />
          <Figure
            label="P/S"
            value={ps === null ? NO_DATA : `${ps.toFixed(1)} เท่า`}
            note={ps !== null ? 'จ่ายกี่เท่าของยอดขาย 1 ปี · มูลค่าบริษัท ÷ รายได้ 12 เดือนล่าสุด'
              : value && value.currency !== currency ? 'ราคาหุ้นกับงบใช้คนละสกุลเงิน' : 'ข้อมูลไม่พอคำนวณ'}
          />
          <Figure label="มูลค่าบริษัท" value={converted ? formatAmount(value.value * display.scale, display.currency) : formatAmount(value?.value, value?.currency ?? null)} note={value?.method ?? 'ไม่มีข้อมูลมูลค่าตลาด'} />
        </dl>
        <p className="text-xs leading-5 text-[var(--text-muted)]">ค่าสูงหรือต่ำต้องเทียบกับบริษัทธุรกิจเดียวกัน ไม่ได้แปลว่าแพงหรือถูกในตัวเอง</p>
      </section>

      <section aria-label="ฐานะการเงิน" className="space-y-4">
        <Heading>ฐานะการเงิน</Heading>
        <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-3">
          <Figure label="เงินสด" value={formatAmount(cash, currency)} note={shortTermInvestments !== undefined ? `มีเงินลงทุนระยะสั้นอีก ${formatAmount(shortTermInvestments, currency)}` : null} />
          <Figure label="หนี้สินรวม" value={formatAmount(totalLiabilities, currency)} note={debt !== undefined ? `เป็นหนี้เงินกู้และหุ้นกู้ ${formatAmount(debt, currency)}` : null} />
          <Figure
            label={ttm ? 'กระแสเงินสดอิสระ 12 เดือน' : 'กระแสเงินสดอิสระ'}
            value={formatAmount(ttm ? ttm.freeCashFlow : latest.values.freeCashFlow, currency)}
            note="เงินสดจากการดำเนินงาน ลบเงินลงทุนในทรัพย์สิน"
          />
        </dl>
      </section>

      <section aria-label="ตารางงบการเงิน" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Heading>ตารางงบการเงิน</Heading>
          <PeriodToggle value={mode} onChange={setMode} quarterly={hasQuarters} annual={hasYears} />
        </div>
        <div className="border-b border-[var(--hairline)]">
          {STATEMENTS.map((statement) => (
            <StatementTable key={statement.id} statement={statement} periods={shown} currency={currency} />
          ))}
        </div>
      </section>

      {data.splits.length > 0 && (
        <p className="text-xs leading-5 text-[var(--text-muted)]">
          ปรับ EPS และจำนวนหุ้นย้อนหลังตามการแตกหรือรวมหุ้นแล้ว: {data.splits.map((split) => split.ratio >= 1
            ? `แตก 1 เป็น ${Number(split.ratio.toFixed(2))}` : `รวม ${Number((1 / split.ratio).toFixed(2))} เป็น 1`)
            .map((text, index) => data.splitsVerified ? `${text} (${formatThaiDateOnly(data.splits[index].date)})` : text).join(', ')}
        </p>
      )}
    </div>
  );
}

function Source({ data }: { data: CompanyFinancials }) {
  const { latestFiling } = data;
  return (
    <p>
      ที่มา: งบที่บริษัทยื่นต่อ ก.ล.ต. สหรัฐ (SEC) แบบ {latestFiling.form} {periodEndText(latestFiling)} ยื่นเมื่อ {formatThaiDateOnly(latestFiling.filedAt)}
      {latestFiling.url && (
        <a href={latestFiling.url} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex min-h-11 items-center gap-1 font-semibold text-[var(--text)] underline underline-offset-4">
          เปิดเอกสารจริง <ExternalLink aria-hidden="true" size={14} />
        </a>
      )}
    </p>
  );
}

export function FinancialsSection(props: FinancialsSectionProps) {
  const { symbol, isFund, nextReport } = props;
  const { state, retry } = useCompanyFinancials(symbol, !isFund);

  if (isFund) {
    return <DataState state="empty" emptyMessage="ETF เป็นกองทุน ไม่ใช่บริษัท จึงไม่มีงบการเงินของบริษัทให้แสดง" />;
  }

  const result = state.result;
  const data = result?.status === 'available' ? result.data : null;
  return (
    <section
      aria-label="งบการเงิน"
      className="min-w-0"
      style={{ '--financials-revenue': 'color-mix(in srgb, var(--text-muted) 75%, var(--bg))' } as React.CSSProperties}
    >
      <DataState
        state={state.status === 'signed-out' ? 'empty' : state.status === 'ready' ? data ? 'ready' : 'empty' : state.status}
        onRetry={retry}
        emptyMessage={state.status === 'signed-out' ? 'เข้าสู่ระบบเพื่อดูงบการเงิน' : result?.status === 'unavailable' && result.reason === 'no-statements'
          ? 'ไม่มีข้อมูล: พบบริษัทนี้ใน SEC แต่ไม่มีงบที่อ่านเป็นตัวเลขได้'
          : 'ไม่มีข้อมูล: หุ้นนี้ไม่ได้ยื่นงบต่อ SEC เช่น หุ้นต่างชาติบางตัว'}
        skeleton={(
          <div className="space-y-6">
            <p className="sr-only">กำลังโหลดงบการเงิน</p>
            <Skeleton className="h-6 w-3/4" />
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {[0, 1, 2, 3].map((key) => <Skeleton key={key} className="h-14 w-full" />)}
            </div>
            <Skeleton className="h-56 w-full" />
          </div>
        )}
      >
        {data && <Statements key={data.symbol} {...props} data={data} />}
      </DataState>
      {(nextReport || data) && (
        <footer className="mt-8 space-y-1 border-t border-[var(--hairline)] pt-4 text-sm leading-6 text-[var(--text-secondary)]">
          <p>
            {nextReport
              ? `ประกาศงบครั้งถัดไป: ${formatThaiDateOnly(nextReport.date)}${nextReport.daysAway === 0 ? ' (วันนี้)' : ` (อีก ${nextReport.daysAway} วัน)`}${nextReport.confirmed ? '' : ' · วันคาดการณ์'}`
              : 'ประกาศงบครั้งถัดไป: ไม่มีข้อมูล'}
          </p>
          {data && <Source data={data} />}
        </footer>
      )}
    </section>
  );
}

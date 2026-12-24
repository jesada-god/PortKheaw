'use client';

import { DataState } from '@/src/components/ui/DataState';
import { Skeleton } from '@/src/components/ui/Skeleton';
import { periodEndText, statementsLookOld } from '@/src/lib/financials/presentation';
import type { CompanyFinancials } from '@/src/lib/financials/types';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { cn } from '@/src/utils/cn';
import { FullStatements } from './FullStatements';
import { CHART_HEIGHT, MetricChart } from './MetricChart';
import { SummaryRows } from './SummarySheet';
import { useBackDismiss } from './useBackDismiss';
import { useCompanyFinancials } from './useCompanyFinancials';
import styles from './financials.module.css';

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

const nextReportText = (next: NextReport | null) => next
  ? `งบครั้งถัดไป ${formatThaiDateOnly(next.date)}${next.confirmed ? '' : ' (คาดการณ์)'}`
  : 'งบครั้งถัดไป: ไม่มีข้อมูล';

function Notices({ data, now }: { data: CompanyFinancials; now: string }) {
  const notices = [
    data.foreignFiler && `หุ้นต่างชาติ: บริษัทยื่นงบในสหรัฐแบบรายปี ข้อมูลจึงไม่ครบเท่าหุ้นสหรัฐ${data.quarters.length > 0 ? '' : ' และไม่มีงบรายไตรมาส'}`,
    statementsLookOld(data, now) && `งบล่าสุดที่อ่านได้${periodEndText(data.latestFiling)} อาจมีงบใหม่กว่านี้ที่ยังไม่มีในระบบ`,
    !data.foreignFiler && data.ttm === null && 'งบย้อนหลังมีไม่ครบ 4 ไตรมาสติดกัน จึงไม่คำนวณตัวเลขรวม 12 เดือน',
  ].filter((notice): notice is string => Boolean(notice));
  return notices.map((notice) => <p key={notice} className="mt-3 text-sm leading-6 text-[var(--caution)]">{notice}</p>);
}

function Accounts({ data, price, priceCurrency, marketCapitalization, nextReport, now }: {
  data: CompanyFinancials;
} & Omit<FinancialsSectionProps, 'symbol' | 'isFund'>) {
  const full = useBackDismiss();
  // A foreign filer may report years only; the page then reads by year.
  const quarterly = data.quarters.length > 0;
  const history = quarterly ? data.quarters : data.annual;
  const { latestFiling } = data;

  return (
    <>
      <MetricChart history={history} shown={history.slice(quarterly ? -8 : -5)} currency={data.currency} />
      <Notices data={data} now={now} />
      <section aria-label="สรุป" className={styles.sheet}>
        <SummaryRows data={data} history={history} price={price} priceCurrency={priceCurrency} marketCapitalization={marketCapitalization} />
        <button
          type="button"
          onClick={full.show}
          className="mt-3 min-h-[54px] w-full rounded-full bg-[var(--surface-selected)] text-base font-semibold text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          ดูงบฉบับเต็ม
        </button>
        <footer className="mt-4 text-center text-sm leading-6 text-[var(--text-muted)]">
          <p>{nextReportText(nextReport)}</p>
          <p>
            ที่มา: {latestFiling.form} ยื่น SEC {formatThaiDateOnly(latestFiling.filedAt)}
            {latestFiling.url && (
              <>
                {' · '}
                <a href={latestFiling.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-[var(--text-secondary)] underline underline-offset-4">
                  เปิดเอกสาร
                </a>
              </>
            )}
          </p>
        </footer>
      </section>
      <FullStatements data={data} isOpen={full.open} onClose={full.close} />
    </>
  );
}

/** The page's own outline, so nothing moves when the figures arrive. */
function LoadingOutline() {
  return (
    <div>
      <p className="sr-only">กำลังโหลดงบการเงิน</p>
      <div className="flex gap-2">
        {[0, 1, 2].map((key) => <Skeleton key={key} className="h-11 w-24 rounded-full" />)}
      </div>
      <Skeleton className="mt-6 h-6 w-48" />
      <Skeleton className="mt-2 h-[68px] w-56" />
      <Skeleton className="mt-1 h-7 w-44" />
      <div className="mt-6 flex items-end gap-2 pb-[50px]" style={{ height: CHART_HEIGHT + 50 }}>
        {[34, 38, 41, 49, 60, 71, 84, 100].map((height) => (
          <Skeleton key={height} className="min-w-0 flex-1" style={{ height: `${height}%` }} />
        ))}
      </div>
      <div className={styles.sheet}>
        {[0, 1, 2].map((key) => (
          <div key={key} className="flex min-h-[92px] flex-col justify-center gap-2 border-t border-[var(--border)] first:border-t-0">
            <Skeleton className="h-4 w-24 bg-[var(--surface-selected)]" />
            <Skeleton className="h-6 w-52 bg-[var(--surface-selected)]" />
          </div>
        ))}
        <Skeleton className="mt-3 h-[54px] w-full rounded-full bg-[var(--surface-selected)]" />
      </div>
    </div>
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
    <section aria-label="งบการเงิน" className={cn('min-w-0', styles.root)}>
      <DataState
        state={state.status === 'signed-out' ? 'empty' : state.status === 'ready' ? data ? 'ready' : 'empty' : state.status}
        onRetry={retry}
        emptyMessage={state.status === 'signed-out' ? 'เข้าสู่ระบบเพื่อดูงบการเงิน' : result?.status === 'unavailable' && result.reason === 'no-statements'
          ? 'ไม่มีข้อมูล: พบบริษัทนี้ใน SEC แต่ไม่มีงบที่อ่านเป็นตัวเลขได้'
          : 'ไม่มีข้อมูล: หุ้นนี้ไม่ได้ยื่นงบต่อ SEC เช่น หุ้นต่างชาติบางตัว'}
        skeleton={<LoadingOutline />}
      >
        {data && <Accounts key={data.symbol} {...props} data={data} />}
      </DataState>
      {!data && nextReport && state.status !== 'loading' && (
        <p className="border-t border-[var(--hairline)] pt-4 text-center text-sm leading-6 text-[var(--text-secondary)]">{nextReportText(nextReport)}</p>
      )}
    </section>
  );
}

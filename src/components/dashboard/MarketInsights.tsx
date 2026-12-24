'use client';

/*
 * MARKET INSIGHTS — industry ranking, breadth and the data-service status.
 *
 * Moved off the Home page (which is now the reader's own money first) to
 * /tools, where a reader goes looking for analysis. The calculations are
 * untouched; only where they are drawn changed. `MarketInsightsPanel` loads
 * its own data through the same `/api/market/overview/section` endpoint the
 * Home page's refresh buttons always used, so no new API exists for it.
 */
import Link from 'next/link';
import { ChevronRight, Gauge } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEntryState } from '@/src/hooks/useEntryState';
import { KheawLoadingBoundary } from '@/src/components/ui/KheawLoadingBoundary';
import { StatusLabel } from '@/src/components/ui/StatusLabel';
import { rankIndustries, type IndustryRankingOrder } from '@/src/lib/overview/industry-ranking';
import type { IndustryGroup, MarketBreadth, OverviewDashboardData } from '@/src/lib/overview/types';
import type { OverviewSectionRelated, RetriableOverviewSection } from '@/src/lib/overview/client-state';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';
import type { StatusLevel } from '@/src/lib/presentation/status';
import { RetryButton, SectionInfo, SectionTitle, signed, tone } from './overview-ui';

/**
 * Which of the five levels each service level reads as.
 *
 * `connecting` is 🟡 rather than its own blue. It was the only place in the
 * product where `--info` carried a status, and a reader does not need a fourth
 * colour to learn that a section is still being fetched.
 *
 * `delayed` and `partial` used to share one amber, which is what having only
 * three dots forced. They are now told apart: delayed data is all there and
 * behind the clock (🟡), while partial means some sections did not answer at
 * all (🟠) — the page is still worth reading, which is what 🟠 says and 🔴 would
 * not.
 */
const SERVICE_STATUS_LEVEL = {
  ready: 'good',
  connecting: 'neutral',
  delayed: 'neutral',
  partial: 'weak',
} as const satisfies Record<OverviewDashboardData['serviceStatus']['level'], StatusLevel>;

export function ServiceStatus({ data }: { data: OverviewDashboardData['serviceStatus'] }) {
  const level = SERVICE_STATUS_LEVEL[data.level];
  return (
    <details className="group rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      <summary className="grid min-h-11 cursor-pointer list-none gap-1 px-3 py-2 text-sm sm:flex sm:items-center sm:justify-between sm:gap-3">
        <span className="flex min-w-0 items-center gap-2">
          {/*
            A dot: "พร้อมใช้งาน" / "กำลังเชื่อมต่อ" is about this app's own
            plumbing. An arrow would put a market direction on a row that is
            reporting whether a feed answered.
          */}
          <StatusLabel level={level} label={data.label} mark="dot" className="font-medium" />
        </span>
        <span className="pl-4 text-[10px] text-[var(--text-muted)] sm:shrink-0 sm:pl-0 sm:text-xs">
          ตรวจล่าสุด {formatBangkokDateTime(data.checkedAt)}
        </span>
      </summary>
      <div className="border-t border-[var(--border)] px-3 py-3 text-sm text-[var(--text-secondary)]">
        {data.affected.length ? (
          <>
            <p className="font-medium text-[var(--text)]">ส่วนที่ได้รับผลกระทบ</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {data.affected.map((item) => <li key={`${item.section}-${item.label}`}>{item.label}</li>)}
            </ul>
          </>
        ) : <p>ทุกส่วนที่รองรับตอบกลับตามปกติ</p>}
      </div>
    </details>
  );
}

export function IndustryRanking({
  industries,
  industryData,
  limitations,
  retrying,
  loading,
  onRetry,
}: {
  industries: IndustryGroup[];
  industryData: OverviewDashboardData['industryData'];
  limitations: string[];
  retrying: boolean;
  /**
   * A request is genuinely in flight. Deliberately not `state === 'refreshing'`:
   * that flag is set by the server and is never cleared by a request that fails,
   * so reading it directly is how a loader ends up spinning forever.
   */
  loading: boolean;
  onRetry: (section: RetriableOverviewSection) => void;
}) {
  const [order, setOrder] = useEntryState<IndustryRankingOrder>('industry-order', 'gainers');
  const ranked = useMemo(() => rankIndustries(industries, order, 8), [industries, order]);
  const tabs: Array<{ value: IndustryRankingOrder; label: string }> = [
    { value: 'gainers', label: 'ขึ้นมากสุด' },
    { value: 'losers', label: 'ลงมากสุด' },
    { value: 'all', label: 'ทั้งหมด' },
  ];
  const scale = Math.max(1, ...ranked.map((item) => Math.abs(item.returnPercent)));
  return (
    <section className="panel-quiet min-w-0">
      <SectionTitle
        title="อุตสาหกรรมเด่นวันนี้"
        action={(
          <span className="flex items-center gap-1">
            {/*
              The icon stays visually 18px and keeps its place in the header;
              the ≥44px tap target is a transparent `::after` overlay that adds
              no layout size, so the row is unchanged.
            */}
            <SectionInfo
              label="ข้อมูลอุตสาหกรรมเด่นวันนี้"
              testId="industry-info"
              iconSize={18}
              triggerClassName="relative inline-flex items-center justify-center text-[var(--text-muted)] outline-none after:absolute after:-inset-[13px] after:content-[''] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              เฉลี่ยแบบให้น้ำหนักเท่ากันจากหุ้นที่มีข้อมูลช่วงซื้อขายปกติถูกต้องอย่างน้อย 5 ตัวต่อกลุ่ม
            </SectionInfo>
            <RetryButton section="industries" loading={retrying} onRetry={onRetry} />
          </span>
        )}
      />
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-[var(--text-muted)]">
        <span>ข้อมูลกลุ่ม {formatBangkokDateTime(industryData.classificationUpdatedAt)}</span>
        <span>
          ราคา {industryData.quotesUpdatedAt
            ? formatBangkokDateTime(industryData.quotesUpdatedAt)
            : 'กำลังอัปเดต'}
        </span>
      </div>
      <div role="tablist" aria-label="เรียงอุตสาหกรรม" className="mb-4 flex gap-2 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={order === tab.value}
            onClick={() => setOrder(tab.value)}
            className={`min-h-11 whitespace-nowrap rounded-full px-4 text-xs font-semibold ${
              order === tab.value
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {/*
        * One loading presentation, not two: the four pulsing boxes that used to
        * stand here are gone, and Kheaw is the only thing shown while the
        * ranking is being gathered. `min-h` holds roughly the height the list
        * will occupy so the page does not jump when it arrives, and the
        * boundary's own grace keeps a fast refresh from flashing the mascot at
        * all. Success, empty and error all render `children`, so there is no
        * path on which the loader stays up.
        */}
      <div className="min-h-[176px]">
        <KheawLoadingBoundary
          loading={loading}
          ready={ranked.length > 0}
          message="กำลังรวบรวมราคาช่วงตลาดปกติ"
        >
          {ranked.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-5 text-center">
              <Gauge className="mx-auto text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-2 font-medium text-[var(--text)]">ข้อมูลยังไม่เพียงพอสำหรับจัดอันดับ</p>
              <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
                ระบบจะแสดงเฉพาะกลุ่มที่มีหุ้นผ่านเกณฑ์อย่างน้อย 5 ตัว และจะไม่แทนข้อมูลที่ขาดด้วย 0%
              </p>
              {limitations.map((item) => <p key={item} className="mt-2 text-xs text-[var(--warning)]">{item}</p>)}
            </div>
          ) : (
            <ol className="grid gap-2 lg:grid-cols-2">
              {ranked.map((industry, index) => (
                <li key={industry.slug}>
                  <Link
                    href={`/industry/${encodeURIComponent(industry.slug)}`}
                    className="grid min-h-[76px] grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-[var(--border)] p-3 hover:bg-[var(--surface-hover)]"
                  >
                    <span className="text-center text-sm font-bold text-[var(--accent)]">{index + 1}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[var(--text)]">
                        {industry.nameTh ?? industry.name}
                      </span>
                      {industry.nameTh && <span className="block truncate text-[10px] text-[var(--text-muted)]">{industry.name}</span>}
                      <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-selected)]">
                        <span
                          className={`block h-full rounded-full ${industry.returnPercent >= 0 ? 'bg-[var(--positive)]' : 'bg-[var(--negative)]'}`}
                          style={{ width: `${Math.max(4, Math.abs(industry.returnPercent) / scale * 100)}%` }}
                        />
                      </span>
                      <span className="mt-1 block text-[10px] text-[var(--text-muted)]">
                        {industry.advancing} จาก {industry.validCount} หุ้นปรับขึ้น
                      </span>
                    </span>
                    <span className={`flex items-center gap-1 text-sm font-bold tabular-nums ${tone(industry.returnPercent)}`}>
                      {signed(industry.returnPercent, '%')} <ChevronRight size={16} aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </KheawLoadingBoundary>
      </div>
    </section>
  );
}

export function BreadthSection({
  data,
  retrying,
  onRetry,
}: {
  data: OverviewDashboardData['breadth'];
  retrying: boolean;
  onRetry: (section: RetriableOverviewSection) => void;
}) {
  const total = data?.validCount ?? 0;
  const width = (value: number) => total ? `${value / total * 100}%` : '0%';
  return (
    <section className="panel-quiet min-w-0">
      <SectionTitle
        title="ภาพรวมแรงซื้อแรงขาย"
        action={<RetryButton section="breadth" loading={retrying} onRetry={onRetry} />}
      />
      {!data ? (
        /*
         * `ready` is false here by definition — there is no snapshot to protect
         * — so the boundary owns the wait, and the spinner that used to sit in
         * this slot is gone. That spinner had no exit: the auto-refresh below
         * fires once on mount, and if it failed the section spun forever with
         * no way to tell that it had stopped trying. Now a failed refresh falls
         * through to the message and its retry control.
         */
        <KheawLoadingBoundary loading={retrying} message="กำลังอ่าน breadth snapshot ล่าสุด">
          <div className="py-8 text-center">
            <p className="text-sm text-[var(--text-secondary)]">
              ยังอ่าน breadth snapshot ไม่ได้
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              กดปุ่มโหลดใหม่ด้านบนเพื่อลองอีกครั้ง ส่วนอื่นของหน้ายังใช้งานได้ตามปกติ
            </p>
          </div>
        </KheawLoadingBoundary>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[10px]">
            <span className={`rounded-full px-2 py-1 ${
              data.status === 'ready'
                ? 'bg-[var(--positive-soft)] text-[var(--positive)]'
                : 'bg-[var(--warning-soft)] text-[var(--warning)]'
            }`}>
              {data.status === 'ready' ? 'พร้อมใช้งาน' : data.status === 'stale' ? 'ข้อมูลบันทึกล่าสุด' : 'ข้อมูลตลาดยังไม่ครบ'}
            </span>
            <span className="rounded-full bg-[var(--surface-elevated)] px-2 py-1 text-[var(--text-muted)]">
              Regular session · delayed SIP
            </span>
            <SectionInfo
              label="ข้อมูลภาพรวมแรงซื้อแรงขาย"
              testId="breadth-info"
              iconSize={16}
              triggerClassName="inline-flex min-h-11 min-w-11 items-center justify-center text-[var(--text-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              {data.universeDescription} เปรียบเทียบ regular close/price กับ previous regular close ของ trading date เดียวกันเท่านั้น
            </SectionInfo>
          </div>
          <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-3">
            {[
              ['หุ้นปรับขึ้น', data.advancing, 'text-[var(--positive)]'],
              ['หุ้นปรับลง', data.declining, 'text-[var(--negative)]'],
              ['ไม่เปลี่ยนแปลง', data.unchanged, 'text-[var(--text-secondary)]'],
            ].map(([label, value, className]) => (
              <div key={String(label)} className="rounded-xl bg-[var(--surface-elevated)] p-3 text-center">
                <p className={`text-xl font-bold tabular-nums ${className}`}>{value}</p>
                <p className="mt-1 text-[10px] text-[var(--text-muted)]">{label}</p>
              </div>
            ))}
          </div>
          {/*
           * role="img" is what makes the aria-label legal here. A bare <div> is
           * role="generic", which prohibits a name, so axe flagged the label as
           * an ARIA attribute the element may not use — and screen readers threw
           * it away, leaving the bar silent. As an image it also gets to state
           * the counts it is drawing instead of only naming the categories.
           */}
          <div
            className="mt-4 flex h-3 overflow-hidden rounded-full bg-[var(--surface-selected)]"
            role="img"
            aria-label={`สัดส่วนหุ้น: ปรับขึ้น ${data.advancing.toLocaleString()} ตัว ปรับลง ${data.declining.toLocaleString()} ตัว ไม่เปลี่ยนแปลง ${data.unchanged.toLocaleString()} ตัว`}
          >
            <span className="bg-[var(--positive)]" style={{ width: width(data.advancing) }} />
            <span className="bg-[var(--negative)]" style={{ width: width(data.declining) }} />
          </div>
          <div className="mt-4 flex items-center justify-between text-sm">
            <span className="text-[var(--text-secondary)]">สัดส่วน Up / Down</span>
            <strong className="tabular-nums text-[var(--text)]">
              {data.upDownRatio === null ? 'ยังคำนวณไม่ได้' : data.upDownRatio.toFixed(2)}
            </strong>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm">
            <span className="text-[var(--text-secondary)]">% Breadth (Up)</span>
            <strong className="tabular-nums text-[var(--text)]">{data.breadthPercent.toFixed(1)}%</strong>
          </div>
          {data.aboveEma20Percent !== null && (
            <div className="mt-2 flex items-center justify-between text-sm">
              <span className="text-[var(--text-secondary)]">อยู่เหนือ EMA20</span>
              <strong className="tabular-nums text-[var(--text)]">{data.aboveEma20Percent.toFixed(1)}%</strong>
            </div>
          )}
          {/*
            The headline answers the only question most readers have — how much of
            the market this number actually covers, and how recent it is. The run's
            failure counts, stale counts and wall-clock duration are real and stay
            available, but they were reading as a debug panel on the home screen,
            so they moved one tap away into the same disclosure pattern the service
            status above already uses. Nothing about the health CALCULATION changed.
          */}
          <details
            data-testid="breadth-data-health"
            className="group mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]"
          >
            <summary className="grid min-h-11 cursor-pointer list-none gap-1 px-3 py-2 text-xs sm:flex sm:items-center sm:justify-between sm:gap-3">
              <span className="text-[var(--text-secondary)]">
                ข้อมูลพร้อมใช้ {data.coveragePercent.toFixed(1)}%
                {' · '}
                อัปเดตเมื่อ {formatBangkokDateTime(data.updatedAt ?? data.evaluatedAt)}
              </span>
              <span className="text-[10px] text-[var(--text-muted)] sm:shrink-0">
                รายละเอียดข้อมูล
              </span>
            </summary>
            <div className="space-y-1 border-t border-[var(--border)] px-3 py-3 text-[10px] leading-4 text-[var(--text-muted)]">
              <p>คำนวณจากหุ้นที่มีข้อมูลพร้อมใช้ {data.validCount.toLocaleString()} จากทั้งหมด {data.universeCount.toLocaleString()} ตัว ({data.coveragePercent.toFixed(1)}%)</p>
              <p>ดึงข้อมูลไม่สำเร็จ {data.failedCount.toLocaleString()} ตัว · ข้อมูลเก่ากว่ากำหนด {data.staleCount.toLocaleString()} ตัว · ใช้เวลาประมวลผล {(data.durationMs / 1_000).toFixed(1)} วินาที</p>
              <p>ประเมิน {formatBangkokDateTime(data.evaluatedAt)}{data.updatedAt ? ` · ราคาล่าสุด ${formatBangkokDateTime(data.updatedAt)}` : ''}</p>
            </div>
          </details>
          {data.validCount < 800 && (
            <p className="mt-3 rounded-xl bg-[var(--warning-soft)] p-3 text-xs leading-5 text-[var(--warning)]">
              ข้อมูลตลาดยังไม่ครบ: มีหุ้นพร้อมคำนวณน้อยกว่า 800 ตัว จึงยังไม่ถือว่าเป็นภาพรวมทั้งตลาด
            </p>
          )}
        </>
      )}
    </section>
  );
}


type IndustryData = OverviewDashboardData['industryData'];

/** Same two sentences `app/page.tsx` derived for the Home page, from the same fields. */
function industryLimitations(data: IndustryData | null): string[] {
  if (!data) return [];
  if (data.state === 'refreshing') {
    return ['กำลังรวบรวมราคาช่วงตลาดปกติ ระบบจะแสดงเฉพาะกลุ่มที่มีข้อมูลจริงอย่างน้อย 5 บริษัท'];
  }
  return data.candidateCount === 0 ? ['ข้อมูลราคายังไม่เพียงพอสำหรับจัดอันดับอุตสาหกรรม'] : [];
}

const EMPTY_INDUSTRY_DATA: IndustryData = {
  state: 'refreshing',
  classificationUpdatedAt: '',
  quotesUpdatedAt: null,
  candidateCount: 0,
  completedCount: 0,
  deadlineReached: false,
};

/**
 * The insights block as /tools draws it: it fetches on mount and on each
 * refresh, and owns its own loading state. A failed request leaves whatever was
 * last shown and lets the section's own empty state and refresh button speak.
 */
export function MarketInsightsPanel() {
  const [industries, setIndustries] = useState<IndustryGroup[]>([]);
  const [industryData, setIndustryData] = useState<IndustryData | null>(null);
  const [breadth, setBreadth] = useState<MarketBreadth | null>(null);
  const [loading, setLoading] = useState<Partial<Record<RetriableOverviewSection, boolean>>>({
    industries: true,
    breadth: true,
  });
  const started = useRef(false);

  const load = useCallback(async (section: RetriableOverviewSection) => {
    setLoading((current) => ({ ...current, [section]: true }));
    try {
      const response = await fetch(`/api/market/overview/section?section=${section}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json() as {
        data: { section: RetriableOverviewSection; value: unknown; related?: OverviewSectionRelated | null } | null;
      };
      if (!response.ok || !payload.data || payload.data.section !== section) return;
      if (section === 'industries') {
        setIndustries(payload.data.value as IndustryGroup[]);
        if (payload.data.related?.industryData) setIndustryData(payload.data.related.industryData);
      } else if (section === 'breadth') {
        setBreadth(payload.data.value as MarketBreadth | null);
      }
    } catch {
      // Keep what is on screen; the section's refresh button is the way back.
    } finally {
      setLoading((current) => ({ ...current, [section]: false }));
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load('industries');
    void load('breadth');
  }, [load]);

  return (
    <section className="min-w-0" data-testid="market-insights">
      <h2 className="section-eyebrow">ข้อมูลเชิงลึกของตลาด</h2>
      <div className="grid min-w-0 gap-8">
        <IndustryRanking
          industries={industries}
          industryData={industryData ?? EMPTY_INDUSTRY_DATA}
          limitations={industryLimitations(industryData)}
          retrying={Boolean(loading.industries)}
          loading={Boolean(loading.industries)}
          onRetry={load}
        />
        <BreadthSection data={breadth} retrying={Boolean(loading.breadth)} onRetry={load} />
      </div>
    </section>
  );
}

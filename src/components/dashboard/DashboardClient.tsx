'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Eye,
  EyeOff,
  Gauge,
  Info,
  PieChart,
  Plus,
  RefreshCw,
  Star,
  TrendingUp,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { chooseOverviewWatchlistAction } from '@/app/watchlist/actions';
import Header from '@/src/components/layout/Header';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import { KheawLoadingBoundary } from '@/src/components/ui/KheawLoadingBoundary';
import { stockDetailHref } from '@/src/lib/instruments/routes';
import { OVERVIEW_STATUS_COPY } from '@/src/lib/overview/presentation';
import type {
  IndustryGroup,
  MarketIndexCard,
  OverviewDashboardData,
  OverviewPrice,
} from '@/src/lib/overview/types';
import {
  applyOverviewSectionUpdate,
  type OverviewSectionRelated,
  type OverviewSectionValue,
  type RetriableOverviewSection,
} from '@/src/lib/overview/client-state';
import { LandingFunnel } from '@/src/components/analytics/LandingFunnel';
import { OnboardingCard } from '@/src/components/onboarding/OnboardingCard';
import { UpcomingSection } from '@/src/components/upcoming/UpcomingSection';
import type { OnboardingView } from '@/src/lib/onboarding/onboarding';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';
import { statusFromSignedValue, type StatusLevel } from '@/src/lib/presentation/status';
import { StatusLabel } from '@/src/components/ui/StatusLabel';
import { assetsOutsideMarketStatus } from '@/src/lib/overview/market-assets';
import { buildMarketSummary } from '@/src/lib/overview/market-summary';
import { SENSITIVE_VALUE_MASK } from '@/src/lib/privacy';
import { formatPortfolioMoney, signedMoney, signedPercent } from '@/src/lib/portfolio/presentation';
import { dayChangeCopy, dayChangeUnavailableCopy } from '@/src/lib/portfolio/day-change-label';
import { MarketEventsCard } from '@/src/components/market-events/MarketEventsCard';
import {
  orderedOverviewSections,
  type OverviewSectionKey,
} from '@/src/lib/overview/section-order';
import {
  MarketAssetStrip,
  MarketTodaySkeleton,
  MarketTodayStrip,
} from './MarketTodaySection';
import { WatchlistTable, WatchlistTableSkeleton } from './WatchlistTable';
import type { WatchlistRow } from '@/src/lib/watchlist/rows';
import { usePortfolioPrivacy } from '@/src/hooks/usePortfolioPrivacy';
import { RetryButton, SectionInfo, SectionTitle, formatNumber, signed, tone } from './overview-ui';
import { ServiceStatus } from './MarketInsights';
import { PortfolioKheaw } from './PortfolioKheaw';

const NewsFeed = dynamic(
  () => import('@/src/components/news/NewsFeed').then((module) => module.NewsFeed),
  {
    ssr: false,
    // role="status" for the same reason as the breadth bar below: a bare <div>
    // is role="generic", which may not carry a name.
    loading: () => (
      <div className="space-y-3" role="status" aria-label="กำลังโหลดข่าว">
        {[1, 2, 3].map((item) => (
          <div key={item} className="h-24 animate-pulse rounded-xl bg-[var(--surface-elevated)]" />
        ))}
      </div>
    ),
  },
);

/**
 * The fill and the text colour for a signed percentage drawn as a pill.
 *
 * Three states, not two. Zero and unreadable both take the neutral surface,
 * for the reason `tone` above takes the muted text for them: a green wash on
 * "0.00%" states a direction the number does not have, and one on "ยังไม่มี
 * ข้อมูล" states a direction nothing measured.
 *
 * `--positive-soft` and `--negative-soft` are `foundation.css`'s own 12%
 * washes of the two colours the text already uses, so the pill needs no
 * light/dark rule of its own — the wash follows whatever the appearance set
 * `--positive` and `--negative` to.
 */
function changePill(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value === 0) {
    return 'bg-[var(--surface-hover)] text-[var(--text-muted)]';
  }
  return value > 0
    ? 'bg-[var(--positive-soft)] text-[var(--positive)]'
    : 'bg-[var(--negative-soft)] text-[var(--negative)]';
}

/**
 * A price line, drawn at the same three-way the numbers beside it take.
 *
 * IT USED TO TAKE A BOOLEAN, and two states cannot carry three facts:
 * `positive={(item.changePercent ?? 0) >= 0}` painted a flat day AND an
 * unreadable one green, which is a direction neither of them has. It now reads
 * the signed percentage itself, exactly as `tone` and `changePill` above do —
 * up, down, or neither — so no two things on one card can disagree.
 *
 * Fewer than two points keeps the box rather than returning null. These lines
 * sit in a column of cards whose heights would otherwise depend on whether a
 * series arrived, and a list that reflows as prices land is worse than a blank
 * strip.
 *
 * `className` is how the caller sizes it: forty pixels in the market card that
 * owns its full width, shorter in a watchlist row where the line is one of
 * three things sharing one.
 */
function MiniLine({ values, changePercent, className = 'h-10' }: {
  values: number[];
  changePercent: number | null;
  className?: string;
}) {
  if (values.length < 2) return <div className={className} aria-hidden="true" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = index / (values.length - 1) * 100;
    const y = 38 - (value - min) / span * 34;
    return `${x},${y}`;
  }).join(' ');
  // The same line closed down to the baseline, for the wash under it.
  const area = `0,40 ${points} 100,40`;
  const stroke = changePercent === null || !Number.isFinite(changePercent) || changePercent === 0
    ? 'var(--text-muted)'
    : changePercent > 0 ? 'var(--positive)' : 'var(--negative)';
  return (
    /*
     * `preserveAspectRatio="none"` is what lets the line fill its container.
     * Without it the 100×40 viewBox kept its ratio, so a 40px-tall line was
     * 100px wide and sat in the middle of a 300px card with the rest of the
     * row empty — the `non-scaling-stroke` below was always written for a
     * stretched line, and this is the half of it that was missing.
     */
    <svg
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      role="img"
      aria-label="กราฟราคาระหว่างวัน"
      className={`w-full overflow-visible ${className}`}
    >
      {/* A flat 8% wash in the line's own colour, not a gradient: it gives
          the trend a body to read at a glance without adding a new colour. */}
      <polygon points={area} fill={stroke} fillOpacity={0.08} stroke="none" />
      <polyline
        points={points}
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const PUBLIC_VALUE_POINTS = [
  {
    icon: PieChart,
    title: 'รู้ว่าพอร์ตเป็นยังไง',
    detail: 'ติดตามมูลค่า กำไรขาดทุน และภาพรวมพอร์ต',
  },
  {
    icon: TrendingUp,
    title: 'เข้าใจหุ้นก่อนตัดสินใจ',
    detail: 'ดูข้อมูลตลาด สถิติ ข่าว การวิเคราะห์ และ Fair Value',
  },
  {
    icon: Gauge,
    title: 'ลองก่อนลงเงินจริง',
    detail: 'จำลอง Options และสถานการณ์ด้วย What-If และ Monte Carlo',
  },
] as const;

/**
 * What PortKheaw is, for somebody who has never seen it — shown only while
 * signed out.
 *
 * Kept to one compact card on purpose: the overview below it is the product,
 * and a visitor should reach the live market data by scrolling once, not by
 * reading a landing page. A signed-in reader never sees this at all, so their
 * portfolio stays the first thing on the screen.
 */
function PublicValueProposition() {
  return (
    <section
      aria-labelledby="portkheaw-intro"
      className="panel p-4 sm:p-5"
    >
      <h2 id="portkheaw-intro" className="text-lg font-bold leading-snug text-[var(--text)] sm:text-xl">
        ลงทุนให้เห็นภาพมากขึ้น ไม่ต้องเปิดหลายแอป
      </h2>
      <p className="mt-1.5 text-sm leading-6 text-[var(--text-secondary)]">
        ติดตามพอร์ต ดูข้อมูลหุ้น วิเคราะห์ Options และลองจำลองสถานการณ์ก่อนตัดสินใจ — ทั้งหมดใน PortKheaw
      </p>
      <ul className="mt-3 grid gap-1.5 sm:grid-cols-3 sm:gap-2">
        {PUBLIC_VALUE_POINTS.map(({ icon: Icon, title, detail }) => (
          <li key={title} className="inset flex items-start gap-2.5 p-2.5 sm:p-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] sm:h-8 sm:w-8">
              <Icon size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--text)]">{title}</p>
              <p className="mt-0.5 text-xs leading-5 text-[var(--text-secondary)]">{detail}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link
          href="/auth/sign-up"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-[var(--accent-fg)]"
        >
          เริ่มใช้ฟรี
          <ChevronRight size={16} aria-hidden="true" />
        </Link>
        {/*
          A visitor deciding whether this is worth an account should be able to
          see what it costs without making one, so the prices are one link away
          rather than behind sign-up.
        */}
        <Link
          href="/pricing"
          className="inline-flex min-h-11 items-center rounded-xl px-1 text-sm font-medium text-[var(--text-secondary)] underline-offset-4 hover:underline"
        >
          ดูแพ็กเกจและราคา
        </Link>
        <p className="text-xs text-[var(--text-muted)]">ไม่ต้องผูกบัตร • ทดลอง Elite ฟรี 7 วัน</p>
      </div>
    </section>
  );
}

/**
 * A section announces itself with its name, a hairline running to the right
 * margin, and whatever control belongs to it parked at the end of that line.
 *
 * The accent icon that used to sit in front of every one of these is gone. Five
 * sections each led by a lime glyph made all five look equally important, and
 * made the page look assembled from a single part — the icons were decoration
 * doing a heading's job. A rule is a typographic device rather than a sixth
 * box, so a section can now announce itself without becoming a card to do it.
 */
/**
 * The portfolio, in one line.
 *
 * It used to be the largest block on the overview: a scope selector, the total,
 * today's move, total gain, a three-facet cash/equity/options strip, the goal
 * card, and a four-way row of quick links — roughly a third of the page before
 * the market was mentioned.
 *
 * Every one of those still exists, on `/portfolio`, which is a whole page built
 * for exactly that reading. What the overview is for is the glance: what is my
 * money worth, and am I up or down on it. So this answers that and links to the
 * rest.
 *
 * IT LEADS WITH THE TOTAL RETURN, not with today's move. The first version had
 * that the other way round, and today's move is the figure most often missing —
 * so the card spent most of its life printing "ยังไม่มีข้อมูล" beside a total
 * while the number the reader came for, the one `/portfolio` shows, was not on
 * the card at all.
 *
 * WHAT IT KEEPS, and neither is decoration:
 *  - the privacy mask, because a balance a reader has chosen to hide must stay
 *    hidden wherever it would otherwise be printed; and
 *  - `hasMissingPrices`, because a total assembled from some of the holdings is
 *    a different number from a total, and the page has to say which one this is.
 */
function PortfolioSummaryLine({ data, usdThbRate }: {
  data: OverviewDashboardData['portfolio'];
  usdThbRate: string | null;
}) {
  const { visible, toggleVisibility } = usePortfolioPrivacy();
  const summary = data.summary;
  const baseCurrency = data.baseCurrency;

  if (!data.authenticated || !summary) {
    return (
      <section className="panel min-w-0 p-4" data-testid="overview-portfolio-line">
        <h2 className="font-bold text-[var(--text)]">
          {data.authenticated ? 'เริ่มบันทึกพอร์ตแรกของคุณ' : 'ติดตามพอร์ตได้ในที่เดียว'}
        </h2>
        <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
          ใช้บันทึกหุ้นและออปชันที่ถืออยู่ โดยยังดูข้อมูลตลาดได้โดยไม่ต้องสร้างพอร์ต
        </p>
        <Link
          href={data.authenticated ? '/portfolio' : '/auth/sign-in?next=/portfolio'}
          className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent)] px-4 text-sm font-bold text-[var(--accent-fg)]"
        >
          <Plus size={17} aria-hidden="true" />
          {data.authenticated ? 'สร้างพอร์ตแรก' : 'เข้าสู่ระบบเพื่อสร้างพอร์ต'}
        </Link>
      </section>
    );
  }

  const total = summary.totalValue ?? data.coverage?.verifiedValueUsd ?? null;
  /*
   * ⚪ while the balances are hidden, and that is not a technicality. The status
   * mark is a colour, and a green one beside a masked total tells anybody
   * looking over the reader's shoulder the very thing the mask is for.
   */
  /*
   * The percentage decides the mark, and the AMOUNT decides it when there is no
   * percentage to ask.
   *
   * `portfolioTotalReturnPercent` returns null whenever the invested basis is
   * zero or below — a portfolio funded entirely by transfers — while `totalGain`
   * stays a real, signed number. Asking only about the percentage drew
   * "-$746.28" beside ⚪: a loss on the screen, and a mark beside it saying
   * there was no reading. Both routes go through the same mapper, so the
   * fallback is coarser, never different.
   */
  const level = (percent: number | null, amount: number | null = null) =>
    visible ? statusFromSignedValue(percent ?? amount) : 'unknown';
  /*
   * "-$746.28 · -80.18%", the same sentence `/portfolio` prints for the same
   * number, through the same two formatters. The card used to compose its own
   * with a local `Intl.NumberFormat` that omitted `currencyDisplay`, so the
   * overview said "US$184.44" over a portfolio page saying "$184.44".
   */
  /*
   * ON A THB PORTFOLIO WITH NO FX RATE, this reads "— · -80.18%", and that is
   * deliberate.
   *
   * `signedMoney` converts through `usdThbRate` and returns an em dash when
   * there is no rate to convert with. The percentage needs no rate — it is a
   * ratio of two USD figures and is just as true in either currency — so half
   * the row is genuinely known and half genuinely is not.
   *
   * The row therefore stays. Hiding it would withhold a return the reader can
   * act on because a conversion rate was missing, which is a worse answer than
   * showing the half that survived and marking the half that did not.
   */
  const move = (amount: number, percent: number | null) => {
    if (!visible) return SENSITIVE_VALUE_MASK;
    const money = signedMoney(amount, baseCurrency, usdThbRate);
    return percent === null || !Number.isFinite(percent)
      ? money
      : `${money} · ${signedPercent(percent)}`;
  };
  /*
   * A row is rendered when its number exists and is left out when it does not
   * — never printed as "ยังไม่มีข้อมูล", and never twice.
   */
  const readable = (value: number | null): value is number =>
    value !== null && Number.isFinite(value);
  const totalGainLabel = readable(summary.totalGain)
    ? move(summary.totalGain, summary.totalGainPercent)
    : null;
  /*
   * TODAY'S MOVE NOW ALWAYS SAYS SOMETHING.
   *
   * It used to be the figure most often absent — `todayChange` went null the
   * moment ANY holding's quote arrived without a `previousClose`, which outside
   * the regular session is nearly always — and the card answered by deleting
   * the row. A reader in Bangkok, whose evening is the middle of a New York
   * night, therefore saw no day figure most of the time and no reason why.
   *
   * The figure now falls back to the captured close of a completed session, and
   * the row states WHICH session in words. The two states it can be in are both
   * informative and both are printed:
   *
   *  - a number, captioned with where it came from ("ตลาดปิดแล้ว ตัวเลขนี้คือ
   *    ราคาปิดของวันศุกร์ที่ 29 ส.ค. 2025"); or
   *  - no number, captioned with what is missing and that it will resolve.
   *
   * The old blank was neither. The caption is what makes keeping the row honest
   * rather than merely tidy: without it a Friday close under a "วันนี้" label on
   * a Sunday would be a false statement, which is why the label is derived from
   * the summary's own attribution and not hardcoded.
   */
  const todayCopy = readable(summary.todayChange) && summary.todayChangeSource !== null
    ? dayChangeCopy({
      source: summary.todayChangeSource,
      sessionDate: summary.todayChangeAsOf,
      todayExchangeDate: data.todayExchangeDate,
    })
    : dayChangeUnavailableCopy();
  const todayLabel = readable(summary.todayChange)
    ? move(summary.todayChange, summary.todayChangePercent)
    : null;

  return (
    <section
      className="panel min-w-0 p-4"
      data-testid="overview-portfolio-summary"
      data-section="overview-portfolio-line"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="figure-label">
            {summary.hasMissingPrices ? 'มูลค่าที่ยืนยันได้' : 'มูลค่าพอร์ตรวม'}
          </p>
          <p className="figure-hero mt-1 break-all">
            {!visible
              ? SENSITIVE_VALUE_MASK
              : total === null
                ? 'ข้อมูลมูลค่ายังไม่ครบ'
                : formatPortfolioMoney(total, baseCurrency, usdThbRate)}
          </p>
          {totalGainLabel !== null && (
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-xs text-[var(--text-muted)]">กำไร/ขาดทุนรวม</span>
              <StatusLabel
                level={level(summary.totalGainPercent, summary.totalGain)}
                label={totalGainLabel}
                className="text-sm"
              />
            </div>
          )}
          <div className="mt-1 min-w-0" data-testid="overview-portfolio-today">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-xs text-[var(--text-muted)]">{todayCopy.label}</span>
              {todayLabel !== null && (
                <StatusLabel
                  level={level(summary.todayChangePercent, summary.todayChange)}
                  label={todayLabel}
                  className="text-sm"
                />
              )}
            </div>
            <p className="mt-0.5 text-[11px] leading-4 text-[var(--text-muted)]">
              {todayCopy.caption}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link
            href="/portfolio"
            className="flex min-h-11 items-center rounded-[var(--radius-control)] px-3 text-sm font-semibold text-[var(--accent)] hover:bg-[var(--surface-hover)]"
          >
            ดูพอร์ต
          </Link>
          <button
            type="button"
            aria-label={visible ? 'ซ่อนยอดพอร์ต' : 'แสดงยอดพอร์ต'}
            onClick={toggleVisibility}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
          >
            {visible ? <EyeOff size={20} /> : <Eye size={20} />}
          </button>
        </div>
      </div>
      <div className="mt-3">
        <PortfolioKheaw summary={summary} visible={visible} />
      </div>
      {summary.hasMissingPrices && (
        <p className="mt-3 text-xs leading-5 text-[var(--warning)]">
          คำนวณได้ {data.coverage?.pricedAssets ?? 0} จาก {data.coverage?.totalAssets ?? 0} สินทรัพย์
        </p>
      )}
    </section>
  );
}

/**
 * The news block, with or without its scope filter.
 *
 * `NEWS_FILTER` reaches this component as DATA rather than as a flag read: the
 * server puts the reader's symbols in `newsContext` when the flag is on and
 * leaves them empty when it is off, so this decides what to render from what it
 * was given. A client component reading `process.env` would be reading the
 * BUILD's value, which is not the same question.
 *
 * With no symbols it is the market-wide feed that shipped, unchanged.
 */
function NewsSection({
  context,
  defaultScope,
}: {
  context: OverviewDashboardData['newsContext'];
  /**
   * Which tab opens first. Absent leaves the feed on its own default, which is
   * how every surface other than this one behaves.
   */
  defaultScope?: OverviewDashboardData['newsDefaultScope'];
}) {
  const filtered = context.portfolioSymbols.length > 0 || context.watchlistSymbols.length > 0;
  return (
    <section className="panel-quiet min-w-0" data-testid="overview-news">
      <SectionTitle title="ข่าวสำคัญต่อตลาดหุ้น" />
      {filtered
        ? (
          <NewsFeed
            withScopeFilter
            defaultScope={defaultScope}
            portfolioSymbols={context.portfolioSymbols}
            watchlistSymbols={context.watchlistSymbols}
          />
        )
        : <NewsFeed marketWide />}
    </section>
  );
}

function MarketCard({ item }: { item: MarketIndexCard }) {
  return (
    /*
     * The whole card is the link — a reader who taps a price expects the market
     * it belongs to, not a dead rectangle with one small link in it. There is
     * nothing else interactive inside, so a single anchor stays a single tab
     * stop; the section's refresh button sits in the header, outside every card,
     * and cannot be reached by activating one.
     */
    <Link
      href={stockDetailHref(item.symbol)}
      aria-label={`เปิดรายละเอียด ${item.name} (${item.symbol})`}
      // Addressable by instrument, so a browser check can measure ONE card's
      // contents against ONE card's box. The rail is a legitimate horizontal
      // scroller, which is exactly what makes a viewport-level overflow probe
      // blind to a card whose own text is running past its edge.
      data-testid="market-card"
      data-symbol={item.symbol}
      /*
       * Enter is native to a link; Space is not — it scrolls the page. Readers
       * who arrive by keyboard try both, so Space is claimed here and turned
       * into the same navigation.
       */
      onKeyDown={(event) => {
        if (event.key !== ' ' && event.key !== 'Spacebar') return;
        event.preventDefault();
        event.currentTarget.click();
      }}
      className="panel-interactive surface-depth group block min-w-[238px] snap-start rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4 hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] active:bg-[var(--surface-selected)] sm:min-w-0"
    >
      {/*
        The name row owns the card's full width.

        It used to share it with the session pill, and on a 238px handset card
        that pill is `shrink-0` — it took its width first and left the name
        roughly 60px to live in, so "น้ำมัน WTI" and "SPY · ETF อ้างอิง" each
        broke over two or three lines while the pill sat comfortably beside
        them. The pill is not the card's headline and does not belong in the
        headline's row; it has moved to the provenance line at the foot, which
        is where the reader already looks to find out how current the price is.
        Nothing shrank to make this fit and no type got smaller.
      */}
      <div className="flex items-start gap-3">
        <InstrumentLogo
          symbol={item.symbol}
          companyName={item.instrument.companyName}
          logoUrl={item.instrument.logoUrl}
          size={36}
          appearance="plain"
        />
        <div className="min-w-0 flex-1">
          {/*
            Still allowed to wrap rather than truncate: the name of the market
            is the one thing on the card that cannot afford to be unreadable.
            With the row to itself a long name now fits on one line at 320px,
            and the wrap is the safety net rather than the normal case.
          */}
          <h3 className="font-semibold leading-tight text-[var(--text)]">{item.name}</h3>
          <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">{item.subtitle}</p>
        </div>
        {/* The one affordance: enough to read as "this opens", small enough
            not to compete with the price. */}
        <ChevronRight
          size={16}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5"
        />
      </div>
      {/*
        `break-words` on the price, not a smaller size.

        A commodity quotes in whole dollars per ounce or per barrel and carries a
        currency after it — "3,432.10 USD" is half again as long as "612.44 USD"
        — and the price is the reason the card exists, so it keeps its full
        text-xl weight at every width and is simply allowed to take a second line
        in the impossible case rather than run off the edge of a 320px screen.
      */}
      {/*
        The currency is a unit, not part of the figure: it sits after the
        number at caption weight so the eye lands on 600.12, not on "USD".
        The text still reads "600.12 USD" for a screen reader and a copy.
      */}
      <p className="figure mt-4 break-words text-xl font-bold text-[var(--text)]">
        {item.price === null ? 'ข้อมูลยังไม่พร้อม' : (
          <>
            {formatNumber(item.price)}{' '}
            <span className="text-xs font-semibold tracking-normal text-[var(--text-muted)]">{item.currency}</span>
          </>
        )}
      </p>
      <div className={`mt-1 flex gap-2 text-xs font-semibold tabular-nums ${tone(item.changePercent)}`}>
        <span>{signed(item.change)}</span>
        <span>{signed(item.changePercent, '%')}</span>
      </div>
      <div className="mt-2">
        <MiniLine values={item.sparkline} changePercent={item.changePercent} />
      </div>
      {item.price === null && item.unavailableReason && (
        <p className="mt-2 text-[10px] leading-4 text-[var(--warning)]">{item.unavailableReason}</p>
      )}
      {/*
        The provenance line: what state the market is in, how much to trust the
        number, and when it was taken. Three short facts about the SAME price,
        which is why the session pill reads correctly here and read as a headline
        up beside the name.

        It wraps. "ข้อมูลล่าสุดที่บันทึกไว้" beside a full Thai date and time is
        wider than a 238px card's content box on its own, and this row used to be
        a no-wrap `justify-between` — so on a handset it pushed the card wider
        than every other card in the rail. Wrapping is what lets each fact stay
        at its own legible size instead of being squeezed to fit one line.
      */}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-[var(--text-muted)]">
        <span className="rounded-full bg-[var(--surface-elevated)] px-2 py-0.5 text-[var(--text-secondary)]">
          {item.sessionLabel}
        </span>
        <span>{OVERVIEW_STATUS_COPY[item.status]}</span>
        <span className="ml-auto">{item.asOf ? formatBangkokDateTime(item.asOf) : 'ยังไม่มีเวลาอัปเดต'}</span>
      </div>
      {/*
        The vendor name is deliberately NOT printed here.

        `item.source` still arrives on every card and nothing behind it changed —
        the provider chain, its fallbacks and the freshness stamp above are
        untouched, and the same field is still shown where a reader is actually
        auditing a number (Stock Detail). On the overview it was a row of vendor
        names under a row of prices, which is provenance answering a question
        nobody asked at a glance: what these cards are for is "what is the market
        doing", and the status and as-of already say how much to trust that.
      */}
    </Link>
  );
}

function WatchlistSection({
  items,
  rows,
  alertCounts,
  preview,
  retrying,
  onRetry,
}: {
  items: OverviewPrice[];
  /**
   * The rows with a trend column and the expanded details, when the capped
   * watchlist view loaded.
   *
   * Null falls the section back to `items` — the quote-only rows the overview
   * has always drawn. That is the degradation path for a slow or failed view
   * load, and it is why the two are separate props rather than one: losing the
   * trend must cost the trend, not the section.
   */
  rows?: WatchlistRow[] | null;
  /** Alert rules per symbol. Undefined means unreadable — the row draws none. */
  alertCounts?: Record<string, number> | null;
  /**
   * Present only while `WATCHLIST_V2` is on. It carries the lists the reader
   * owns so the card can say WHICH one it is showing and let them switch, and
   * whether the link has more behind it.
   *
   * The five-row cut is NOT done here. `overviewPreview` applied it on the
   * server, before any price was fetched, so rows six and beyond are not in
   * `items` at all — this component could not render a sixth if it tried, which
   * is the point: how many are shown is a property of the product, not of the
   * viewport.
   */
  preview?: OverviewDashboardData['watchlistPreview'];
  retrying: boolean;
  onRetry: (section: RetriableOverviewSection) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'up' | 'down'>('all');
  const visible = items.filter((item) =>
    filter === 'all' || (filter === 'up' ? (item.changePercent ?? 0) > 0 : (item.changePercent ?? 0) < 0));
  /*
    The same filter over the richer rows, and the same ORDER as `items` so the
    two renderings cannot disagree about which symbol is third. Null whenever
    the view did not load, which is what sends the section back to `items`.
  */
  const visibleRows = rows
    ? items
      .filter((item) => visible.includes(item))
      .flatMap((item) => rows.find((row) => row.symbol === item.symbol) ?? [])
    : null;
  const selected = preview?.lists.find((list) => list.id === preview.selectedId) ?? null;
  const router = useRouter();
  const [, startChoosing] = useTransition();
  const chooseList = useCallback((id: string) => {
    startChoosing(async () => {
      /*
        A failed write leaves the card on the list it was already showing, which
        is the honest outcome: nothing changed. It is deliberately not reported
        as an error toast — the reader's watchlists are all still there, and the
        next tap is the retry.
      */
      const result = await chooseOverviewWatchlistAction(id);
      if (result.ok) router.refresh();
    });
  }, [router]);
  return (
    <section className="panel-quiet min-w-0" data-testid="overview-watchlist">
      <SectionTitle
        title="หุ้นที่ติดตาม"
        action={(
          <span className="flex items-center gap-1">
            <Link
              href={preview ? `/watchlist?list=${encodeURIComponent(preview.selectedId)}` : '/watchlist'}
              className="text-xs font-semibold text-[var(--accent)]"
            >
              ดูทั้งหมด
            </Link>
            <RetryButton section="watchlist" loading={retrying} onRetry={onRetry} />
          </span>
        )}
      />
      {/*
        Which list this is, and how to change it. Rendered only when the reader
        has more than one — a selector with a single option is a control that
        cannot do anything, and it would appear for every account that has never
        made a second list.

        The choice is SAVED, not held in a query string. A reader who picks a
        list here is saying which one their overview is about, and that has to
        survive them closing the tab — `set_overview_watchlist` writes it to the
        preference row, and `get_or_create_default_watchlist` reads it back, so
        this page and `/watchlist` resolve the same list from the same answer.
      */}
      {preview && preview.lists.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-[var(--text-muted)]">แสดงจาก</span>
          {preview.lists.map((list) => (
            <button
              key={list.id}
              type="button"
              onClick={() => chooseList(list.id)}
              data-testid={`overview-watchlist-${list.id}`}
              aria-pressed={list.id === preview.selectedId}
              className={`min-h-11 rounded-full px-3 text-[11px] font-semibold ${
                list.id === preview.selectedId
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {list.name}
            </button>
          ))}
        </div>
      )}
      {preview?.hasMore && selected && (
        <p className="mb-2 text-[11px] text-[var(--text-muted)]" data-testid="overview-watchlist-more">
          แสดง {items.length} จาก {selected.itemCount} ตัวใน “{selected.name}”
        </p>
      )}
      <div className="mb-3 flex gap-2">
        {([
          ['all', 'ทั้งหมด'],
          ['up', 'ขึ้น'],
          ['down', 'ลง'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={`min-h-11 rounded-full px-4 text-xs font-semibold ${
              filter === value ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {items.length === 0 ? (
        <div className="py-6 text-center">
          <Star className="mx-auto text-[var(--text-muted)]" aria-hidden="true" />
          <p className="mt-2 text-sm text-[var(--text-secondary)]">ยังไม่มีหุ้นในรายการติดตาม</p>
          <Link href="/search" className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-[var(--accent-soft)] px-4 text-sm font-semibold text-[var(--accent)]">ค้นหาหุ้น</Link>
        </div>
      ) : visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--text-secondary)]">ไม่มีหุ้นที่ตรงกับตัวกรองนี้</p>
      ) : visibleRows ? (
        /*
          A retry replaces the rows with a skeleton of the same height rather
          than dimming them: a half-faded table is still readable, and a reader
          who reads it is reading numbers the page has already decided are
          suspect. The skeleton is sized from the row count it is replacing, so
          nothing below it moves.
        */
        retrying
          ? <WatchlistTableSkeleton rows={visibleRows.length} />
          : <WatchlistTable rows={visibleRows} counts={alertCounts} />
      ) : (
        /*
          A COLUMN OF ROW CARDS — ONE PER LINE, THE FULL WIDTH EACH.

          THIS REVERSES THE DECISION THIS BLOCK SHIPPED WITH, and the reversal
          is recorded rather than the reasoning deleted. What stood here said:
          "Three across from `sm`, two below it. NOT one: a phone showing one
          card per line is the row layout again with more padding, and the
          fields here are short enough that two fit at 375px." That was true of
          the fields it had. It stopped being the whole picture when the card
          gained one more: the shape of the day.

          A sparkline is the single field here that cannot be narrowed without
          being made worse — at a third of a desktop width it is a smudge, and
          at half a phone it is nothing. Full width buys the line the
          horizontal run it needs, and the three-column ROW that the width then
          affords puts identity, shape and price on one baseline: the reader
          scans one column of percentages instead of tracking a grid.

          THE OLD NOTE'S REAL OBJECTION — that a row per symbol wastes height —
          is answered by the row itself rather than by the column count. This
          card is 88px where a stacked one needed 128px, so five holdings come
          out SHORTER here than they were in two lines of three.

          Below `sm` the three columns fold to TWO ROWS rather than to a
          stack. Three columns in 375px is the smudge again, but one column is
          a card that spends its whole height on four left-aligned lines and
          leaves the right half empty. So: identity across the top, and under
          it the two things a reader actually compares — the figures on the
          left, the shape of the day on the right at 42% of the card, which is
          the narrowest a line can be and still be read as a direction.

          The price and the line share ONE baseline row, never stack: a card
          that put the graph under the number would be two cards tall for one
          holding. Nothing is hidden at any width — every card still draws
          every field it has, in the same order, off the same `OverviewPrice`.
        */
        <div className="stagger-in grid grid-cols-1 gap-3">
          {visible.map((item) => (
            <Link
              key={item.symbol}
              href={stockDetailHref(item.symbol)}
              data-testid={`overview-watchlist-card-${item.symbol}`}
              /*
                The hover tint and the focus ring are the whole of the
                affordance — the same pair `StripCell` uses in the market band,
                so both card surfaces on this page respond to a pointer
                identically, and the radius is still the shared panel token.
                `min-h` rather than a fixed height: a card carrying an
                after-hours line is taller than one without it.
              */
              className="panel-interactive surface-depth grid min-h-[88px] min-w-0 grid-cols-[minmax(0,1fr)_42%] items-start gap-x-3 gap-y-2 rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] active:bg-[var(--surface-selected)] sm:grid-cols-[minmax(0,1fr)_minmax(6rem,16rem)_auto] sm:items-center sm:gap-6"
            >
              {/* WHAT IT IS — and, under it, how sure the page is of the number. */}
              <span className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
                <span className="flex min-w-0 items-center gap-2">
                  <InstrumentLogo
                    symbol={item.symbol}
                    companyName={item.instrument.companyName}
                    logoUrl={item.instrument.logoUrl}
                    size={32}
                    appearance="plain"
                  />
                  <span className="min-w-0">
                    <strong className="block truncate text-sm text-[var(--text)]">{item.symbol}</strong>
                    <span className="block truncate text-[10px] text-[var(--text-muted)]">{item.instrument.companyName}</span>
                  </span>
                </span>
                <span className="block truncate text-[10px] text-[var(--text-muted)]">
                  {item.sessionLabel} · {OVERVIEW_STATUS_COPY[item.status]}
                  {item.asOf ? ` · ${formatBangkokDateTime(item.asOf)}` : ''}
                </span>
                {item.extended && (
                  <span className="block truncate text-[10px] text-[var(--text-secondary)]">
                    {item.extended.label} {formatNumber(item.extended.price)}{' '}
                    <span
                      className={tone(item.extended.changePercent)}
                      data-testid={`watchlist-extended-change-${item.symbol}`}
                    >
                      {signed(item.extended.changePercent, '%')}
                    </span>
                  </span>
                )}
              </span>
              {/*
                WHAT THE DAY LOOKED LIKE — the reason the card is this shape.

                The overview price loader now fetches the same 5-minute
                regular-session series the market band draws, so this is real on
                the quote-only path rather than a permanently empty array. (The
                loader is named in prose rather than in backticks on purpose:
                the visible-copy contract forbids the English word for this
                section inside any quoted string in this file, and a comment is
                not exempt from a scan that cannot read intent.) It keeps
                its box when there is no series: a row that grew a line as
                prices landed would move every card under it.
              */}
              <span className="col-start-2 row-start-2 block min-w-0 self-center sm:col-start-auto sm:row-start-auto">
                <MiniLine
                  values={item.sparkline}
                  changePercent={item.changePercent}
                  className="h-8"
                />
              </span>
              {/*
                WHAT IT IS WORTH, right-aligned from `sm` so the figures of
                every card share one edge and read as a column. Below it they
                sit left in the bottom row beside the line, wrapping rather
                than truncating: a right edge on a phone would push the
                percentage away from the name it belongs to.

                THE PERCENTAGE IS THE ONLY THING ON THE CARD ALLOWED A FILL.
                Its tint is `--positive-soft` / `--negative-soft` — the 12%
                washes `foundation.css` derives from the same two colours the
                text uses — so light and dark are handled by the tokens rather
                than by a second rule here. Flat and unreadable share the
                neutral surface, because a green pill on 0.00% would be a claim
                the number does not make; the line to the left takes the same
                three-way, so the two cannot disagree.
              */}
              <span className="col-start-1 row-start-2 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 self-center sm:col-start-auto sm:row-start-auto sm:flex-col sm:items-end sm:justify-self-end sm:text-right">
                <span className="figure block whitespace-nowrap text-sm font-bold text-[var(--text)]">
                  {item.price === null ? 'ข้อมูลยังไม่พร้อม' : (
                    <>
                      {formatNumber(item.price)}{' '}
                      <span className="text-[10px] font-semibold tracking-normal text-[var(--text-muted)]">{item.currency}</span>
                    </>
                  )}
                </span>
                <span className={`whitespace-nowrap text-[10px] tabular-nums ${tone(item.change)}`}>
                  {signed(item.change)}
                </span>
                <span
                  className={`inline-flex w-fit items-baseline rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${changePill(item.changePercent)}`}
                >
                  {signed(item.changePercent, '%')}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
export function DashboardClient({
  data,
  onboarding = { kind: 'none' },
}: {
  data: OverviewDashboardData;
  /**
   * Resolved on the server from the account's own preference row. A separate
   * prop rather than a field on the dashboard payload, because it describes the
   * reader rather than the market and no section retry ever refreshes it.
   */
  onboarding?: OnboardingView;
}) {
  const [viewState, setViewState] = useState(() => ({ source: data, value: data }));
  const view = viewState.source === data ? viewState.value : data;
  const [retrying, setRetrying] = useState<Partial<Record<RetriableOverviewSection, boolean>>>({});
  const [retryNotice, setRetryNotice] = useState('');
  const retry = useCallback(async (section: RetriableOverviewSection) => {
    setRetrying((current) => ({ ...current, [section]: true }));
    setRetryNotice('');
    try {
      const response = await fetch(`/api/market/overview/section?section=${section}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json() as {
        data: {
          section: RetriableOverviewSection;
          value: OverviewSectionValue;
          related?: OverviewSectionRelated | null;
          generatedAt: string;
        } | null;
      };
      if (!response.ok || !payload.data || payload.data.section !== section) {
        throw new Error('section retry failed');
      }
      setViewState((current) => ({
        source: data,
        value: applyOverviewSectionUpdate(
          current.source === data ? current.value : data,
          section,
          payload.data!.value,
          payload.data!.generatedAt,
          payload.data!.related ?? null,
        ),
      }));
      setRetryNotice('อัปเดตข้อมูลส่วนนี้แล้ว');
    } catch {
      setRetryNotice('ยังอัปเดตข้อมูลส่วนนี้ไม่ได้ ข้อมูลล่าสุดยังคงแสดงอยู่');
    } finally {
      setRetrying((current) => ({ ...current, [section]: false }));
    }
  }, [data]);

  const marketSummary = useMemo(() => buildMarketSummary(view.indices), [view.indices]);
  /*
   * S&P and NASDAQ first, everything else in the order the catalogue gives.
   *
   * The section holds ten assets — the two broad indices, Dow, Russell, three
   * commodities, rare earths and Bitcoin — and on a handset it is a horizontal
   * scroller, so whichever two are drawn first are the two most readers will
   * ever see. Those should be the two the summary line above is about, or the
   * sentence and the cards under it are describing different things.
   *
   * A sort rather than a filter: nothing is taken off the page, it is put in an
   * order.
   */
  const orderedIndices = useMemo(() => {
    const lead = ['SPY', 'QQQ'];
    const rank = (symbol: string) => {
      const index = lead.indexOf(symbol);
      return index === -1 ? lead.length : index;
    };
    return [...view.indices].sort((left, right) => rank(left.symbol) - rank(right.symbol));
  }, [view.indices]);

  /*
   * The asset band under the Phase 2 snapshot, with nothing said twice.
   *
   * The band above states six markets; three of these rows are the same three
   * markets through the funds that track them, so the page was printing the
   * S&P twice — once as 7,631 and once as 761.78 — ten pixels apart. The design
   * called for the lower band to hold what the upper one does NOT.
   *
   * Filtered HERE and not at `MARKET_ASSETS`, because the catalogue is also
   * what the flag-off page draws: all nine cards, and a summary line that reads
   * SPY and QQQ off the same array. With `PHASE2_MARKET_SNAPSHOT` off this
   * value is never used and the section renders exactly as it shipped.
   *
   * `assetsOutsideMarketStatus` reads the pairing from the input table rather
   * than from a list kept here — `SPX` quotes `^GSPC` and covers `SPY`, a
   * relationship no comparison of symbols would find, and a copy of it in this
   * file would go stale the next time one of them changes.
   */
  const uncoveredIndices = useMemo(
    () => assetsOutsideMarketStatus(orderedIndices),
    [orderedIndices],
  );

  /*
   * WHICH SECTIONS EXIST AT ALL, this render.
   *
   * "Present" means the section will draw something. A flag that is off, a
   * payload that did not load, and a detector that found nothing today are all
   * the same answer here — there is nothing to show — and collapsing them is
   * deliberate: the page has no way to render "this card is off" that is not
   * just a gap.
   *
   * `watchlist` and `news` are always present because both own their empty
   * states: the watchlist explains how to add a symbol, and the feed says when
   * there is no news. Those are contentful, not blank.
   */
  const sections = useMemo(() => orderedOverviewSections({
    marketToday: true,
    marketStatus: false,
    portfolio: true,
    watchlist: true,
    whatChanged: false,
    marketEvents: Boolean(view.marketEvents),
    events: false,
    // The fallback list, only when the month calendar is not on the page.
    upcoming: Boolean(view.upcoming) && !view.marketEvents,
    news: true,
  }), [view.marketEvents, view.upcoming]);

  const sectionNodes: Partial<Record<OverviewSectionKey, React.ReactNode>> = {
    /*
      ตลาดวันนี้, and the one section that renders two different things.

      With a Phase 2 snapshot it is the six-instrument band, the three-way word
      and the regime reasons, with the nine assets compact underneath. Without
      one it is exactly the block that shipped — the summary line and the nine
      cards — because this key replaced a fixed `<section>` and V1 must not
      notice that it moved.

      Nothing was removed in either state: gold, silver, crude, rare earths and
      Bitcoin are on the page both ways.
    */
    marketToday: (
      <section id="market-overview" className="stack-lead scroll-mt-24">
        <SectionTitle
          title="ตลาดวันนี้"
          action={<RetryButton section="market" loading={Boolean(retrying.market)} onRetry={retry} />}
        />
        {view.marketToday ? (
          <>
            {retrying.market
              ? <MarketTodaySkeleton />
              : <MarketTodayStrip snapshot={view.marketToday} />}
            <MarketAssetStrip items={uncoveredIndices} />
          </>
        ) : (
          <>
            {marketSummary && (
              <StatusLabel
                level={marketSummary.level}
                label={marketSummary.text}
                className="mb-3 text-sm"
                data-testid="overview-market-summary"
              />
            )}
            <div className="bleed-mobile flex snap-x snap-mandatory gap-3 overflow-x-auto px-[var(--page-gutter)] pb-2 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 xl:grid-cols-4 stagger-in">
              {orderedIndices.map((item) => <MarketCard key={item.symbol} item={item} />)}
            </div>
          </>
        )}
      </section>
    ),
    portfolio: <PortfolioSummaryLine data={view.portfolio} usdThbRate={view.usdThbRate} />,
    watchlist: (
      <WatchlistSection
        items={view.watchlist}
        rows={view.watchlistRows}
        alertCounts={view.alertCountBySymbol}
        preview={view.watchlistPreview}
        retrying={Boolean(retrying.watchlist)}
        onRetry={retry}
      />
    ),
    marketEvents: view.marketEvents && <MarketEventsCard view={view.marketEvents} />,
    upcoming: view.upcoming && <UpcomingSection feed={view.upcoming} />,
    news: <NewsSection context={view.newsContext} defaultScope={view.newsDefaultScope} />,
  };

  return (
    <div className="min-w-0">
      <Header variant="home" title="ภาพรวม" />
      <main className="mx-auto w-full max-w-[1440px] page-stack px-[var(--page-gutter)] py-4 sm:py-6">
        <p className="sr-only" role="status" aria-live="polite">{retryNotice}</p>
        {!view.portfolio.authenticated && <><LandingFunnel /><PublicValueProposition /></>}

        {/*
          Above the portfolio, and only ever once: a reader who has answered, or
          waved it away, or finished the one hint, never sees it again on any
          device — the answer lives on their account, not in this browser.
        */}
        <OnboardingCard view={onboarding} />

        {/*
          THE READING ORDER now lives in `src/lib/overview/section-order.ts`,
          including the argument for why the market leads and the portfolio is
          second. It used to live here because ตลาดวันนี้ was a fixed section
          rendered above the ordered run — which also meant the one block the
          page opens with was the one block the ordering flag could not move.
          It is a key now, and the reasoning moved with it.
        */}

        {/*
          ==================================================================
          THE ORDERED RUN. One list, rendered in the order `section-order.ts`
          gives, with absent sections GONE rather than rendered empty.
          ==================================================================

          Written as a sequence of `{x && <X/>}` this was seven conditionals,
          and the failure mode was silent: a section that renders null inside a
          wrapper leaves the wrapper's margin behind, so the page grows a gap
          where a card used to be and the gap reads as a load that never
          finished. Here a section that is not present is not in the list, so
          there is nothing to leave behind.

          `sectionNodes` is only consulted for keys that survived the filter,
          which is why every entry can assume its own data is there.

          The order is the same list on every screen. Nothing below reorders
          itself at a breakpoint — a reader who learns the page on a phone finds
          it in the same sequence on a desktop, and the mobile layout is a
          matter of how each card draws itself, not of where it sits.
        */}
        {sections.map((key) => (
          <Fragment key={key}>{sectionNodes[key]}</Fragment>
        ))}

        {/*
          The market-insights block (industries, breadth) moved to /tools. What
          stays is the one part that is about THIS page: when a data provider
          did not answer, the reader learns which sections are affected.
        */}
        {view.serviceStatus.level !== 'ready' && <ServiceStatus data={view.serviceStatus} />}
      </main>
    </div>
  );
}

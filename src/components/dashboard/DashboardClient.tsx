'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ChevronRight,
  Eye,
  EyeOff,
  Gauge,
  PieChart,
  Plus,
  Star,
  TrendingUp,
} from 'lucide-react';
import { Fragment, useCallback, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { chooseOverviewWatchlistAction } from '@/app/watchlist/actions';
import Header from '@/src/components/layout/Header';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import { stockDetailHref } from '@/src/lib/instruments/routes';
import type {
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
import { statusFromSignedValue } from '@/src/lib/presentation/status';
import { assetsOutsideMarketStatus } from '@/src/lib/overview/market-assets';
import { buildMarketSummary } from '@/src/lib/overview/market-summary';
import { SENSITIVE_VALUE_MASK } from '@/src/lib/privacy';
import { formatPortfolioMoney, signedMoney, signedPercent } from '@/src/lib/portfolio/presentation';
import { dayChangeCopy, dayChangeUnavailableCopy } from '@/src/lib/portfolio/day-change-label';
import { NextEventsCard } from '@/src/components/market-events/NextEventsCard';
import {
  orderedOverviewSections,
  type OverviewSectionKey,
} from '@/src/lib/overview/section-order';
import { MarketTodaySkeleton, MarketTodayStrip } from './MarketTodaySection';
import { usePortfolioPrivacy } from '@/src/hooks/usePortfolioPrivacy';
import { RetryButton, SeeAllLink, SectionTitle, formatNumber, percentTone, signed } from './overview-ui';
import { displayCompanyName } from '@/src/lib/instruments/display-name';
import { isStrongMove, moveOf } from '@/src/lib/presentation/move';
import { ServiceStatus } from './MarketInsights';
import { PortfolioKheaw } from './PortfolioKheaw';
import { portfolioAssetCount } from '@/src/lib/portfolio/goal-card';

const NewsFeed = dynamic(
  () => import('@/src/components/news/NewsFeed').then((module) => module.NewsFeed),
  {
    ssr: false,
    // role="status" for the same reason as the breadth bar below: a bare <div>
    // is role="generic", which may not carry a name.
    loading: () => (
      <div className="space-y-3" role="status" aria-label="กำลังโหลดข่าว">
        {[1, 2, 3].map((item) => (
          <div key={item} className="h-24 animate-pulse rounded-[var(--radius-panel)] bg-[var(--surface)] motion-reduce:animate-none" />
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
  const move = moveOf(value);
  if (move === 'flat' || move === 'unknown') {
    return 'bg-[var(--surface-hover)] text-[var(--text-muted)]';
  }
  return move === 'up'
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
  const move = moveOf(changePercent);
  const stroke = move === 'up' ? 'var(--positive)' : move === 'down' ? 'var(--negative)' : 'var(--text-muted)';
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
      className="home-card p-4 sm:p-5"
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
      <section className="home-card min-w-0 p-4" data-testid="overview-portfolio-line">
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

  const pricedAssets = data.coverage?.pricedAssets ?? 0;
  const totalAssets = data.coverage?.totalAssets ?? 0;

  return (
    <section
      className="home-card min-w-0 p-4"
      data-testid="overview-portfolio-summary"
      data-section="overview-portfolio-line"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <p className="home-caption">
          {summary.hasMissingPrices ? 'มูลค่าที่ยืนยันได้' : 'มูลค่าพอร์ตรวม'}
        </p>
        <div className="-my-2 -mr-2 flex shrink-0 items-center">
          <button
            type="button"
            aria-label={visible ? 'ซ่อนยอดพอร์ต' : 'แสดงยอดพอร์ต'}
            onClick={toggleVisibility}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
          >
            {visible ? <EyeOff size={20} /> : <Eye size={20} />}
          </button>
          <Link
            href="/portfolio"
            className="flex min-h-11 items-center gap-0.5 rounded-[var(--radius-control)] px-2 text-[length:var(--text-caption)] font-semibold text-[var(--text-secondary)] hover:text-[var(--text)]"
          >
            ดูพอร์ต
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
        <p className="home-display mt-1 break-words" data-testid="overview-portfolio-total">
          {!visible
            ? SENSITIVE_VALUE_MASK
            : total === null
              ? 'ข้อมูลมูลค่ายังไม่ครบ'
              : formatPortfolioMoney(total, baseCurrency, usdThbRate)}
        </p>
        <div className="mt-2 min-w-0" data-testid="overview-portfolio-today">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--text-muted)]">{todayCopy.label}</span>
            {todayLabel !== null && (
              <span
                className={`text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] tabular-nums ${
                  visible ? percentTone(summary.todayChangePercent ?? summary.todayChange) : 'text-[var(--text-muted)]'
                }`}
                data-status={level(summary.todayChangePercent, summary.todayChange)}
              >
                {todayLabel}
              </span>
            )}
          </p>
          {summary.hasMissingPrices ? (
            <p className="home-caption" data-testid="overview-portfolio-missing">
              รอราคาปิดบางตัว · คำนวณได้ {pricedAssets} จาก {totalAssets} สินทรัพย์
            </p>
          ) : portfolioAssetCount(summary) === 0 && !summary.totalValue ? null : (
            /* An empty portfolio has no close to wait for, so no caption. */
            <p className="home-caption">{todayCopy.caption}</p>
          )}
        </div>
        {totalGainLabel !== null && (
          <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
            <span className="text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--text-muted)]">{summary.cycleStartedAt ? 'กำไร/ขาดทุนรอบนี้' : 'กำไร/ขาดทุนรวม'}</span>
            <span
              className={`text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] tabular-nums ${
                visible ? percentTone(summary.totalGainPercent ?? summary.totalGain) : 'text-[var(--text-muted)]'
              }`}
              data-status={level(summary.totalGainPercent, summary.totalGain)}
            >
              {totalGainLabel}
            </span>
          </p>
        )}
        </div>
        <PortfolioKheaw summary={summary} visible={visible} />
      </div>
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
    <section className="min-w-0" data-testid="overview-news">
      <SectionTitle title="ข่าวล่าสุด" />
      {filtered
        ? (
          <NewsFeed
            home
            withScopeFilter
            defaultScope={defaultScope}
            portfolioSymbols={context.portfolioSymbols}
            watchlistSymbols={context.watchlistSymbols}
          />
        )
        : <NewsFeed home marketWide />}
    </section>
  );
}

function WatchlistSection({
  items,
  alertCounts,
  preview,
  retrying,
  onRetry,
}: {
  items: OverviewPrice[];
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
    The market state and the time, once for the whole list. Every row shares
    the session; the newest quote time is the one worth stating.
  */
  const latestAsOf = items.reduce<string | null>(
    (latest, item) => (item.asOf && (!latest || item.asOf > latest) ? item.asOf : latest),
    null,
  );
  const marketLine = items.length === 0
    ? null
    : [items[0].sessionLabel, latestAsOf ? `อัปเดต ${formatBangkokDateTime(latestAsOf)}` : null]
      .filter(Boolean)
      .join(' · ');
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
    <section className="min-w-0" data-testid="overview-watchlist">
      <SectionTitle
        title="หุ้นที่ติดตาม"
        action={(
          <span className="flex items-center gap-1">
            <SeeAllLink href={preview ? `/watchlist?list=${encodeURIComponent(preview.selectedId)}` : '/watchlist'} />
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
      <div className="home-card min-w-0 px-4 pb-1 pt-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex gap-1" role="group" aria-label="กรองหุ้นที่ติดตาม">
            {([
              ['all', 'ทั้งหมด'],
              ['up', 'ขึ้น'],
              ['down', 'ลง'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
                className={`min-h-11 rounded-full px-4 text-[length:var(--text-caption)] font-semibold ${
                  filter === value
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {marketLine && (
            <p className="home-caption" data-testid="overview-watchlist-market">{marketLine}</p>
          )}
        </div>
        {items.length === 0 ? (
          <div className="py-6 text-center">
            <Star className="mx-auto text-[var(--text-muted)]" aria-hidden="true" />
            <p className="mt-2 text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]">ยังไม่มีหุ้นในรายการติดตาม</p>
            <Link href="/search" className="mt-3 inline-flex min-h-11 items-center rounded-[var(--radius-control)] bg-[var(--accent)] px-4 text-[length:var(--text-body)] font-semibold text-[var(--accent-fg)]">ค้นหาหุ้น</Link>
          </div>
        ) : visible.length === 0 ? (
          <p className="py-6 text-center text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]">ไม่มีหุ้นที่ตรงกับตัวกรองนี้</p>
        ) : retrying ? (
          <WatchlistRowsSkeleton rows={visible.length} />
        ) : (
          <ul className="mt-1 divide-y divide-[var(--hairline)]" data-testid="overview-watchlist-rows">
            {visible.map((item) => (
              <li key={item.symbol}>
                <WatchlistRowLink item={item} alerts={alertCounts?.[item.symbol]} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * One holding, one 64px row: round logo, ticker and a cleaned company name,
 * the shape of the day, then price and percentage. The session and time are
 * printed once above the list rather than on every row.
 *
 * A strong mover (|%| ≥ STRONG_MOVE_PERCENT) gets a filled percentage, which
 * is how it stands out without a separate "ลงแรง" list. A move too small to
 * call is gray.
 */
function WatchlistRowLink({ item, alerts }: { item: OverviewPrice; alerts?: number }) {
  const strong = isStrongMove(item.changePercent);
  const name = displayCompanyName(item.instrument.companyName);
  return (
    <Link
      href={stockDetailHref(item.symbol)}
      data-testid={`overview-watchlist-card-${item.symbol}`}
      data-strong={strong ? 'true' : undefined}
      className="grid min-h-[var(--row-height)] min-w-0 grid-cols-[36px_minmax(0,1fr)_56px_auto] items-center gap-3 py-2 sm:grid-cols-[36px_minmax(0,1fr)_120px_auto] lg:grid-cols-[36px_minmax(0,1fr)_160px_7rem] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
    >
      <span className="block size-9 overflow-hidden rounded-full">
        <InstrumentLogo
          symbol={item.symbol}
          companyName={item.instrument.companyName}
          logoUrl={item.instrument.logoUrl}
          size={36}
          appearance="plain"
        />
      </span>
      <span className="min-w-0">
        <strong className="block text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]">
          {item.symbol}
        </strong>
        <span className="block truncate text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--text-muted)]" title={item.instrument.companyName}>
          {name}
          {typeof alerts === 'number' && alerts > 0 && (
            <span data-testid={`overview-watchlist-alerts-${item.symbol}`}> · {alerts} แจ้งเตือน</span>
          )}
        </span>
      </span>
      <span className="block min-w-0">
        <MiniLine values={item.sparkline} changePercent={item.changePercent} className="h-6" />
      </span>
      <span className="min-w-0 text-right">
        <span className="block whitespace-nowrap text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] tabular-nums text-[var(--text)]">
          {item.price === null ? 'ยังไม่มีราคา' : formatNumber(item.price)}
        </span>
        <span
          className={`inline-block whitespace-nowrap rounded-full text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] tabular-nums ${
            strong ? `px-2 ${changePill(item.changePercent)}` : percentTone(item.changePercent)
          }`}
          data-testid={`overview-watchlist-change-${item.symbol}`}
        >
          {signed(item.changePercent, '%')}
        </span>
      </span>
      {item.extended && (
        <span className="col-span-3 col-start-2 -mt-1 block text-right text-[length:var(--text-caption)] leading-[var(--leading-thai)] tabular-nums text-[var(--text-muted)]" data-testid={`overview-watchlist-extended-${item.symbol}`}>
          {item.extended.label === 'ก่อนตลาดเปิด' ? 'ก่อนเปิด' : 'หลังปิด'} {formatNumber(item.extended.price)}{' '}
          <span
            className={percentTone(item.extended.changePercent)}
            data-testid={`watchlist-extended-change-${item.symbol}`}
          >
            {signed(item.extended.changePercent, '%')}
          </span>
        </span>
      )}
    </Link>
  );
}

function WatchlistRowsSkeleton({ rows }: { rows: number }) {
  return (
    <div className="mt-1 divide-y divide-[var(--hairline)]" role="status" aria-label="กำลังโหลดรายการติดตาม">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex min-h-[var(--row-height)] items-center gap-3 py-2">
          <div className="size-9 animate-pulse rounded-full bg-[var(--surface-elevated)] motion-reduce:animate-none" />
          <div className="h-8 flex-1 animate-pulse rounded-[var(--radius-mark)] bg-[var(--surface-elevated)] motion-reduce:animate-none" />
        </div>
      ))}
    </div>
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
      <section id="market-overview" className="min-w-0 scroll-mt-24">
        <SectionTitle
          title="ตลาดวันนี้"
          action={<RetryButton section="market" loading={Boolean(retrying.market)} onRetry={retry} />}
        />
        {/* Without a snapshot the line is built from the index quotes instead. */}
        {!view.marketToday && marketSummary && (
          <p
            className="mb-3 text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]"
            data-testid="overview-market-summary"
            data-status={marketSummary.level}
          >
            {marketSummary.text}
          </p>
        )}
        {retrying.market
          ? <MarketTodaySkeleton />
          : (
            <MarketTodayStrip
              snapshot={view.marketToday ?? null}
              assets={view.marketToday ? uncoveredIndices : orderedIndices}
            />
          )}
      </section>
    ),
    portfolio: <PortfolioSummaryLine data={view.portfolio} usdThbRate={view.usdThbRate} />,
    watchlist: (
      <WatchlistSection
        items={view.watchlist}
        alertCounts={view.alertCountBySymbol}
        preview={view.watchlistPreview}
        retrying={Boolean(retrying.watchlist)}
        onRetry={retry}
      />
    ),
    marketEvents: view.marketEvents && <NextEventsCard view={view.marketEvents} />,
    upcoming: view.upcoming && <UpcomingSection feed={view.upcoming} />,
    news: <NewsSection context={view.newsContext} defaultScope={view.newsDefaultScope} />,
  };

  return (
    <div className="min-w-0">
      <Header variant="home" title="ภาพรวม" />
      {/* A <div>: the app shell already provides the page's one <main>. */}
      <div className="home-stack mx-auto w-full max-w-[1440px] px-[var(--page-gutter)] py-4 sm:py-6" data-testid="home-stack">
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
      </div>
    </div>
  );
}

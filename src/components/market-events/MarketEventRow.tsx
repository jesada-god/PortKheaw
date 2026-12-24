import type { FeedItem } from '@/src/lib/market-events/feed';
import type { EventFigureView } from '@/src/lib/market-events/figures';
import type { EventReactionView } from '@/src/lib/market-events/reactions';
import type { ReactNode } from 'react';
import type { ComparisonLabel } from '@/src/lib/market-events/release-figures';
import type {
  Leans,
  ReleaseOutlook,
  ReleaseView,
} from '@/src/lib/market-events/release-outlook';
import { IMPORTANCE_LABEL_TH, type MarketEventImportance } from '@/src/lib/market-events/types';

/**
 * ONE RELEASE, AS A READER MEETS IT — the card the feed and the day panel share.
 *
 * ===========================================================================
 * WHY IT IS ONE COMPONENT AND NOT TWO THAT LOOK ALIKE
 * ===========================================================================
 * The calendar page shows the same release twice: once in the panel under the
 * grid, once in the feed of everything upcoming. The facts are identical, and
 * three of them are ones this feature is bad at noticing it has got wrong — the
 * Bangkok clock time, the importance WORDING, and the ET note that appears only
 * where the two datelines disagree. A second copy of this markup would drift on
 * exactly those three and look completely fine while doing it.
 *
 * `toFeedItem` in `feed.ts` is the other half of the same argument: one builder
 * for the data, one component for the pixels.
 *
 * ===========================================================================
 * THE IMPORTANCE CHIP IS A WORD, NOT A SCORE
 * ===========================================================================
 * It is an editorial note about how widely a release is watched — nothing here
 * measured anything — so it is labelled in Thai words rather than as a number
 * or a count of stars, both of which read as something that was computed.
 *
 * The card's colours come from `.event-card` in `foundation.css`, picked by
 * `data-importance`. No colour is named here.
 */

/**
 * The three ranks as a solid mark, for the grid cell that has no room for a
 * word: red, amber and gray, as on the card.
 */
export const IMPORTANCE_MARK_STYLE: Record<MarketEventImportance, string> = {
  high: 'bg-[var(--negative)]',
  medium: 'bg-[var(--warning)]',
  low: 'bg-[var(--text-muted)]',
};

/**
 * The same three ranks as a WASH behind a whole calendar cell.
 *
 * Both are `color-mix(… 12–14%, transparent)` — a wash, not a fill. That is
 * what keeps the day number at full contrast on top of it, and it is why the
 * cell underneath has to stay opaque: these composite over the surface.
 *
 * `low` gets `--surface-elevated` rather than `--surface-hover`, which is the
 * hovered and the selected background. A low-importance day painted in the
 * hover colour would be a day that looks permanently pointed at.
 */
export const IMPORTANCE_WASH_STYLE: Record<MarketEventImportance, string> = {
  high: 'bg-[var(--negative-soft)]',
  medium: 'bg-[var(--warning-soft)]',
  low: 'bg-[var(--surface-elevated)]',
};

export function MarketEventRow({
  item,
  reaction = null,
  figure = null,
  release = null,
  testIdPrefix = 'market-events',
}: {
  item: FeedItem;
  /**
   * What the index did the last few times this release was published, or null.
   *
   * NULL RENDERS NOTHING — not a heading, not a dash, not an empty row. A
   * "ไม่มีข้อมูล" line would be a permanent apology on every row until somebody
   * backfills the calendar, and it would invite a reader to wonder what is
   * broken when the answer is that nothing is. Today the shipped history file
   * is empty, so this is null everywhere and the block appears nowhere.
   *
   * The feed below the calendar never passes it. The feed answers "what is
   * still coming"; past percentages under a future release would be answering a
   * question nobody on that list asked.
   */
  reaction?: EventReactionView | null;
  /**
   * What this release actually published, and what it published the month
   * before — or null.
   *
   * NULL RENDERS NOTHING, for the same reason `reaction` does, and it is the
   * common case rather than an edge one: the calendar runs months ahead of what
   * BLS has published, so a release that has not happened has no figure. A dash
   * there would read as a failure instead of as a future date.
   *
   * Only CPI, PPI and NFP can ever carry one, and it is drawn only when
   * `release` has no source for this row — see `docs/market-events-figures.md`.
   */
  figure?: EventFigureView | null;
  /** Actual, forecast and previous. The feed passes it without the outlook. */
  release?: ReleaseView | null;
  /**
   * Why this is a prop: the panel and the feed can both be on screen showing
   * the same day, and two elements answering to `market-events-item-cpi` would
   * make every `querySelector` in a test or a QA probe find whichever came
   * first. The prefix keeps the two addressable apart.
   */
  testIdPrefix?: string;
}) {
  // Two sets of numbers under one release would read as a disagreement.
  const showBlsFigure = figure !== null && !release?.hasSource;
  const meta = [item.timeLabel, item.metricLabel, item.periodTh].filter(Boolean).join(' · ');
  return (
    <li
      className="event-card"
      data-importance={item.importance}
      data-testid={`${testIdPrefix}-item-${item.id}`}
    >
      <div className="min-w-0">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <p className="min-w-0 flex-1 text-[16px] font-semibold leading-6 text-[var(--text)]">
            {item.titleTh}
          </p>
          <span className="event-card__chip" data-testid={`${testIdPrefix}-importance-${item.id}`}>
            {item.importanceLabelTh ?? IMPORTANCE_LABEL_TH.low}
          </span>
        </div>
        <p className="mt-1 text-[13px] leading-5 text-[var(--text-secondary)]">
          <span data-testid={`${testIdPrefix}-meta-${item.id}`}>{meta}</span>
          {item.etNoteTh && (
            <>
              {' · '}
              <span data-testid={`${testIdPrefix}-et-${item.id}`}>{item.etNoteTh}</span>
            </>
          )}
        </p>
      </div>
      {showBlsFigure && <FigureBlock figure={figure} testId={`${testIdPrefix}-figure-${item.id}`} />}
      {reaction && <ReactionBlock reaction={reaction} testId={`${testIdPrefix}-reaction-${item.id}`} />}
      {release && !showBlsFigure && (
        <ReleaseBlock release={release} testId={`${testIdPrefix}-release-${item.id}`} />
      )}
    </li>
  );
}

/**
 * Where the number landed against consensus, in the owner's three phrases. Green
 * is above and red is below, even for inflation: it says where the number
 * landed, not whether that is good. The arrow and the words say the same without
 * the colour. "เล็กน้อย" is left to the folded detail: the
 * column is about 90px on a 360px phone.
 */
const COMPARISON: Record<ComparisonLabel, { arrow: string | null; text: string; tone: string }> = {
  สูงกว่าคาด: { arrow: '▲', text: 'สูงกว่าคาด', tone: 'text-[var(--positive)]' },
  สูงกว่าคาดเล็กน้อย: { arrow: '▲', text: 'สูงกว่าคาด', tone: 'text-[var(--positive)]' },
  ตามคาด: { arrow: null, text: 'ตามคาด', tone: 'text-[var(--text)]' },
  ต่ำกว่าคาดเล็กน้อย: { arrow: '▼', text: 'ต่ำกว่าคาด', tone: 'text-[var(--negative)]' },
  ต่ำกว่าคาด: { arrow: '▼', text: 'ต่ำกว่าคาด', tone: 'text-[var(--negative)]' },
};

/** ตัวเลขจริง | ตลาดคาด | ครั้งก่อน, in three equal columns. */
function ReleaseBlock({ release, testId }: { release: ReleaseView; testId: string }) {
  const comparison = release.comparisonTh ? COMPARISON[release.comparisonTh] : null;
  const tone = comparison?.tone ?? 'text-[var(--text)]';
  const label = 'text-[12px] leading-5 text-[var(--text-secondary)]';
  const history = release.history?.length
    ? <HistoryList rows={release.history} testId={`${testId}-history`} />
    : null;
  const side = 'text-[17px] font-medium leading-8 tabular-nums text-[var(--text)]';
  return (
    <div className="flex min-w-0 flex-col gap-[14px]" data-testid={testId}>
      <dl className="grid grid-cols-3 gap-2">
        <div className="min-w-0" data-testid={`${testId}-actual`}>
          <dt className={label}>ตัวเลขจริง</dt>
          {/* "รอประกาศ" is a word, not a number, and at 24px it outgrows its column. */}
          <dd className={release.actualPending ? side : `text-[24px] font-bold leading-8 tabular-nums ${tone}`}>
            {release.actualLabel}
          </dd>
          {comparison && (
            <dd
              className={`whitespace-nowrap text-[12px] font-medium leading-5 ${tone}`}
              data-testid={`${testId}-comparison`}
            >
              {comparison.arrow && <span aria-hidden="true">{comparison.arrow} </span>}
              {comparison.text}
            </dd>
          )}
        </div>
        <div className="min-w-0" data-testid={`${testId}-forecast`}>
          <dt className={label}>ตลาดคาด</dt>
          <dd className={side}>{release.forecastLabel}</dd>
        </div>
        <div className="min-w-0" data-testid={`${testId}-previous`}>
          <dt className={label}>ครั้งก่อน</dt>
          <dd className={side}>{release.previousLabel}</dd>
          {release.previousRevised && <dd className={label}>ปรับแล้ว</dd>}
        </div>
      </dl>
      {release.outlook
        ? <OutlookBlock outlook={release.outlook} testId={`${testId}-outlook`}>{history}</OutlookBlock>
        : history && <MoreDetail testId={`${testId}-more`}>{history}</MoreDetail>}
    </div>
  );
}

/** The same series, earlier periods, newest first. */
function HistoryList({ rows, testId }: { rows: NonNullable<ReleaseView['history']>; testId: string }) {
  return (
    <div className="pt-1" data-testid={testId}>
      <p className="font-medium text-[var(--text)]">ตัวเลขย้อนหลัง</p>
      <dl className="mt-1 space-y-1">
        {rows.map((row) => (
          <div key={row.periodTh} className="flex justify-between gap-3">
            <dt className="min-w-0">{row.periodTh}</dt>
            <dd className="shrink-0 font-medium tabular-nums text-[var(--text)]">{row.valueLabel}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-[12px]">เป็นค่าหลังปรับแก้ อาจต่างจากวันที่ประกาศ</p>
    </div>
  );
}

/**
 * What the number tends to mean for US stocks and gold: the directions at a
 * glance, and the reasons behind one tap.
 *
 * The leans are words in neutral chips, never green or red. The disclaimer is printed once for the whole day, by the panel.
 */
function OutlookBlock({ outlook, testId, children }: {
  outlook: ReleaseOutlook;
  testId: string;
  /** Goes last, inside the fold. */
  children?: ReactNode;
}) {
  const { cases, summary } = outlook;
  return (
    <div
      className="flex min-w-0 flex-col gap-[14px] text-[13px] leading-5 text-[var(--text-secondary)]"
      data-testid={testId}
    >
      {outlook.statusTh && <p className="font-medium text-[var(--text)]">{outlook.statusTh}</p>}
      {summary && <LeanChips stocks={summary.stocks} gold={summary.gold} />}
      {cases.length > 0 && (
        <div>
          <h4 className="font-semibold text-[var(--text)]">{outlook.headingTh}</h4>
          <ul className="mt-2 space-y-3">
            {cases.map((item) => (
              <li key={item.id} data-testid={`${testId}-${item.id}`}>
                <p className="mb-1.5 font-medium text-[var(--text)]">{item.titleTh}</p>
                <LeanChips stocks={item.stocks} gold={item.gold} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <MoreDetail testId={`${testId}-more`}>
        {cases.length === 0 && <p className="font-semibold text-[var(--text)]">{outlook.headingTh}</p>}
        {outlook.introTh && <p>{outlook.introTh}</p>}
        {cases.map((item) => (
          <p key={item.id}>
            <span className="font-medium text-[var(--text)]">{item.titleTh}:</span> {item.bodyTh}
          </p>
        ))}
        {summary && <p>{summary.bodyTh}</p>}
        {outlook.revisionTh && <p>{outlook.revisionTh}</p>}
        {summary && (
          <p>
            <span className="font-medium text-[var(--text)]">ดูต่อ:</span> {summary.watchTh}
          </p>
        )}
        {children}
      </MoreDetail>
    </div>
  );
}

/** Closed until asked for. Native, so it opens without any script. */
export function MoreDetail({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <details className="group text-[13px] leading-5 text-[var(--text-secondary)]" data-testid={testId}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-[var(--text)] [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">ดูรายละเอียด</span>
        <span className="hidden group-open:inline">ย่อรายละเอียด</span>
        <span aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none">▾</span>
      </summary>
      <div className="space-y-1.5 pb-3">{children}</div>
    </details>
  );
}

export function LeanChips({ stocks, gold }: Leans) {
  return (
    <p className="flex flex-wrap gap-1.5">
      <LeanChip asset="หุ้น" lean={stocks} />
      <LeanChip asset="ทอง" lean={gold} />
    </p>
  );
}

function LeanChip({ asset, lean }: { asset: string; lean: string }) {
  return (
    <span className="whitespace-nowrap rounded-full border border-[var(--border)] px-2.5 py-1 text-[12px] leading-4 text-[var(--text-secondary)]">
      {asset}: <span className="font-medium text-[var(--text)]">{lean}</span>
    </span>
  );
}

/**
 * WHAT THE RELEASE PUBLISHED, AND WHAT IT PUBLISHED THE MONTH BEFORE.
 *
 * ===========================================================================
 * EVERY NUMBER CARRIES ITS MONTH AND ITS UNIT
 * ===========================================================================
 * "332.813" is a digit string. "ส.ค. 2569 · ดัชนี 332.813" is a fact somebody
 * can check against the agency. Both readings print both, because the whole
 * point of putting two months side by side is that a reader can tell which is
 * which — and the change between them prints its own unit too, since an index
 * moves in points and a headcount moves in people.
 *
 * ===========================================================================
 * A NUMBER THAT WILL BE REVISED SAYS SO, ON THE ROW
 * ===========================================================================
 * BLS marks NFP "preliminary" and PPI "subject to monthly revisions up to four
 * months after original publication". A reader who writes today's figure down
 * and checks the same cell in December will find a different number, so the
 * warning is rendered rather than tucked into a tooltip — and the agency's own
 * wording is kept underneath it, because "preliminary" and "revisable for four
 * months" are different promises.
 *
 * ===========================================================================
 * NO FORECAST IN THIS BLOCK
 * ===========================================================================
 * This block prints BLS levels only and has no estimate for them, so there is
 * nothing here to beat or miss. Forecasts belong to `ReleaseBlock`. `EVENT_FIGURE_MUST_NOT_SAY` bans the vocabulary that would
 * imply otherwise and the tests assert it over what this renders.
 */
function FigureBlock({ figure, testId }: { figure: EventFigureView; testId: string }) {
  return (
    <span className="block min-w-0" data-testid={testId}>
      <span className="block text-[11px] font-medium leading-4 text-[var(--text-secondary)]">
        {figure.headingTh}
      </span>
      <span className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <Reading reading={figure.latest} strong testId={`${testId}-latest`} />
        {figure.previous && (
          <>
            <span aria-hidden="true" className="text-[10px] text-[var(--text-muted)]">·</span>
            <Reading reading={figure.previous} testId={`${testId}-previous`} />
          </>
        )}
        {figure.changeLabel && (
          <span
            className="text-[11px] tabular-nums text-[var(--text-secondary)]"
            data-testid={`${testId}-change`}
          >
            ({figure.changeLabel})
          </span>
        )}
      </span>
      {figure.preliminaryNoteTh && (
        <span className="mt-1 block" data-testid={`${testId}-preliminary`}>
          <span className="inline-block rounded-full bg-[var(--event-chip)] px-2 py-0.5 text-[10px] leading-4 text-[var(--event-chip-ink)]">
            {figure.preliminaryNoteTh}
          </span>
          {/*
            BLS's own sentence, under the short warning. The badge is what a
            reader takes in at a glance; this is what tells them for how long.
          */}
          {figure.latest.footnotesTh.length > 0 && (
            <span className="mt-0.5 block text-[10px] leading-4 text-[var(--text-muted)]">
              {figure.latest.footnotesTh.join(' · ')}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

/** One month: its label, then its value with the unit that makes it readable. */
function Reading({
  reading,
  strong = false,
  testId,
}: {
  reading: EventFigureView['latest'];
  strong?: boolean;
  testId: string;
}) {
  return (
    <span className="whitespace-nowrap text-[11px] leading-4" data-testid={testId}>
      <span className="text-[var(--text-muted)]">{reading.periodLabelTh}</span>
      {' · '}
      <span className="text-[var(--text-muted)]">{reading.unitLabelTh}</span>{' '}
      <span
        className={`tabular-nums ${strong ? 'font-semibold text-[var(--text)]' : 'text-[var(--text-secondary)]'}`}
      >
        {reading.valueLabel}
      </span>
    </span>
  );
}

/**
 * WHAT THE INDEX DID, THE LAST FEW TIMES THIS RELEASE WAS PUBLISHED.
 *
 * ===========================================================================
 * EACH NUMBER KEEPS ITS DATE
 * ===========================================================================
 * The brief's line is `ครั้งก่อน ๆ — S&P 500 วันนั้น: +0.4% / -1.1% / +0.2%`,
 * and `reactionSentenceTh` is exactly that. What is rendered adds one thing to
 * it: the session each number came from, under the number.
 *
 * That is not decoration. Every figure in this product is meant to be traceable
 * to something a reader can go and look at — it is why the calendar carries a
 * `_provenance` block and why the page names four agencies at the bottom — and
 * "+0.42%" with no date attached is a number nobody can check. Three dated
 * closes are three facts; three undated percentages are an assertion.
 *
 * ===========================================================================
 * THE COLOUR IS NEVER THE CLAIM
 * ===========================================================================
 * Green and red say up and down, and so does the sign, which is printed. A
 * reader who cannot separate the two hues loses nothing.
 *
 * And neither the colour nor the copy says WHY. That the index fell on a day
 * CPI was published is a fact; "because of CPI" is a claim nobody here
 * computed. The vocabulary that would cross the line is banned by eslint over
 * this folder — see `EVENT_REACTION_MUST_NOT_SAY`.
 */
const DIRECTION_STYLE: Record<EventReactionView['samples'][number]['direction'], string> = {
  up: 'text-[var(--positive)]',
  down: 'text-[var(--negative)]',
  flat: 'text-[var(--text-secondary)]',
};

function ReactionBlock({ reaction, testId }: { reaction: EventReactionView; testId: string }) {
  return (
    <span className="block min-w-0" data-testid={testId}>
      <span className="block text-[10px] leading-4 text-[var(--text-muted)]">
        {reaction.headingTh} — {reaction.measureLabelTh}
      </span>
      <span className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        {reaction.samples.map((sample) => (
          <span key={sample.eventId} className="inline-flex min-w-0 flex-col">
            <span className={`font-mono text-[11px] leading-4 tabular-nums ${DIRECTION_STYLE[sample.direction]}`}>
              {sample.changeLabel}
            </span>
            <span className="text-[10px] leading-3 text-[var(--text-muted)]">
              {sample.dayLabelTh}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}

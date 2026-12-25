import 'server-only';

import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/src/types/database';
import { loadPortfolioPrices, mapWithConcurrency } from '@/src/lib/overview/service';
import { loadEarningsSchedule } from '@/src/lib/analytics/earnings/service';
import { calculatePortfolio } from '@/src/lib/portfolio/calculations';
import { aggregatePortfolioSummaries } from '@/src/lib/portfolio/aggregate';
import { loadPortfoliosForUser } from '@/src/lib/portfolio/repository';
import { calculateOptionLedger } from '@/src/lib/portfolio/options/calculations';
import { loadPortfolioOptionQuotes } from '@/src/lib/portfolio/options/quote-pipeline';
import { getOptionsMarketDataService } from '@/src/lib/market-data/options';
import { isDailySummaryDue, zonedClock } from '@/src/lib/notifications/schedule';
import { runPromptPayRenewalReminders } from '@/src/lib/billing/promptpay-reminders';
import { runEntitlementExpiryNotices } from '@/src/lib/billing/entitlement-expiry';
import { runBillingReconciliation } from '@/src/lib/billing/reconciliation-run';
import { adminReconciliationFailedNotification } from '@/src/lib/notifications/account-events';
import { notifyAdmins } from '@/src/lib/notifications/dispatch';
import { scrubText } from '@/src/lib/observability/error-report';
import { captureServerError } from '@/src/lib/monitoring/report';
import { canEvaluateAlert, targetObservation, type TargetObservation } from './observation';
import { describeCondition } from './logic';

const ALERT_BATCH_SIZE = 20;
/** Matches the concurrency the rest of the earnings loading uses. */
const EARNINGS_CONCURRENCY = 3;
const SUMMARY_BATCH_SIZE = 50;
/** Rows read per page while looking for due summaries, and the page cap per tick. */
const SUMMARY_SCAN_PAGE_SIZE = 500;
const SUMMARY_SCAN_PAGES = 20;
const MIN_EVALUATION_INTERVAL_MS = 15 * 60_000;
const SCHEDULE_WINDOW_MS = 15 * 60_000;

function windowStart(now: Date): string {
  return new Date(Math.floor(now.getTime() / SCHEDULE_WINDOW_MS) * SCHEDULE_WINDOW_MS).toISOString();
}

function crossingKey(alertId: string, observedAt: string, session: string): string {
  return createHash('sha256').update(`${alertId}:${observedAt}:${session}`).digest('hex');
}

/** Why something failed, without whose it was. */
const failureReason = (cause: unknown) => scrubText((cause as { message?: unknown } | null)?.message ?? 'unknown', 200);

type PriceAlertRow = Database['public']['Tables']['price_alerts']['Row'];

/**
 * Days to the next scheduled report, for the symbols an `earnings` alert names.
 *
 * ONLY FOR THOSE SYMBOLS. The calendar is a provider call per symbol and the
 * primary provider's key allows twenty-five requests a day in total, so a tick
 * where nobody holds an earnings alert must cost nothing — which is why this
 * reads the ALERTS rather than taking the symbol list the prices were loaded
 * with. `loadEarningsSchedule` serves a date fetched within the last 24 hours
 * without calling anybody, so a steady state of a few earnings alerts costs one
 * request a day each.
 *
 * A symbol the calendar cannot answer for maps to NULL, and
 * `trigger_price_alert_service` reads null as silence rather than as "not soon".
 * Never absent-means-zero: a missing key and a null are the same answer here,
 * and both of them are "we do not know".
 */
async function loadAlertEarningsDays(
  alerts: readonly PriceAlertRow[],
): Promise<Map<string, number | null>> {
  const wanted = [...new Set(
    alerts.filter((alert) => alert.condition === 'earnings').map((alert) => alert.symbol),
  )];
  const days = new Map<string, number | null>();
  if (wanted.length === 0) return days;
  const loaded = await mapWithConcurrency(wanted, EARNINGS_CONCURRENCY, async (symbol) => {
    try {
      const schedule = await loadEarningsSchedule(symbol);
      return [
        symbol,
        schedule.status === 'available' ? schedule.daysToEarnings : null,
      ] as const;
    } catch {
      /* A calendar that could not answer is silence, not a distant date. */
      return [symbol, null] as const;
    }
  });
  for (const [symbol, value] of loaded) days.set(symbol, value);
  return days;
}

/**
 * What the Inbox item says.
 *
 * Split on the condition because "ถึงราคาเป้าหมายแล้ว" is a lie about an
 * earnings alert — that one crossed a DATE, and the price beside it is
 * incidental. Both forms state the rule first and the reading second, so a
 * reader can check one against the other.
 */
function alertNotification(
  alert: PriceAlertRow,
  observation: TargetObservation,
  earningsDays: number | null,
): { title: string; message: string } {
  const condition = describeCondition(alert.condition, Number(alert.target_value));
  if (alert.condition === 'earnings') {
    const left = earningsDays === null
      ? 'ยังไม่ทราบวันประกาศ'
      : earningsDays === 0 ? 'ประกาศวันนี้' : `อีก ${earningsDays} วัน`;
    return {
      title: `${alert.symbol} ใกล้ประกาศผลประกอบการ`,
      message: `${condition} · ${left}`,
    };
  }
  return {
    title: `${alert.symbol} ถึงราคาเป้าหมายแล้ว`,
    message: `${condition} · ราคาที่ตรวจพบ ${observation.price.toLocaleString('th-TH')}`,
  };
}

function money(value: number): string {
  return new Intl.NumberFormat('th-TH', {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function signedMoney(value: number): string {
  return `${value > 0 ? '+' : value < 0 ? '-' : ''}${money(Math.abs(value))}`;
}

function signedPercent(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function latestTime(values: Array<string | null | undefined>): string | null {
  return values.filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
}

interface DailySummaryResult {
  generated: number;
  unavailable: number;
}

async function createDailySummary(
  client: SupabaseClient<Database>,
  setting: Database['public']['Tables']['user_settings']['Row'],
  now: Date,
): Promise<boolean> {
  const clock = zonedClock(now, setting.timezone);
  const portfolios = await loadPortfoliosForUser(client, setting.user_id);
  const idempotencyKey = `daily-summary:${clock.date}:daily_summary`;
  const observedAt = now.toISOString();

  const title = 'สรุปพอร์ตรายวัน';
  let message = 'วันนี้ยังไม่มีข้อมูลพอร์ตเพียงพอสำหรับทำสรุป';
  let metadata: Json = {
    status: 'insufficient',
    localDate: clock.date,
    timezone: setting.timezone,
    href: '/portfolio',
  };

  if (portfolios.some((portfolio) => portfolio.transactions.length > 0)) {
    const stockSymbols = [...new Set(portfolios.flatMap((portfolio) => portfolio.transactions)
      .filter((transaction) =>
        transaction.type === 'acquisition'
        || transaction.type === 'disposal'
        || transaction.type === 'initial_position')
      .map((transaction) => transaction.symbol)
      .filter((symbol): symbol is string => Boolean(symbol)))];
    const canonicalPrices = await loadPortfolioPrices(stockSymbols, now);
    const marketPrices = Object.fromEntries(stockSymbols.flatMap((symbol) => {
      const display = canonicalPrices.get(symbol)?.display;
      if (
        !display
        || display.price === null
        || display.freshness?.status === 'stale'
        || display.freshness?.status === 'unavailable'
      ) return [];
      return [[symbol, {
        price: display.price,
        previousClose: display.change === null ? null : display.price - display.change,
        cached: display.status === 'saved',
        stale: false,
        source: display.source ?? 'canonical-market-snapshot',
        asOf: display.asOf,
      }]];
    }));

    const optionPreviews = new Map(portfolios.map((portfolio) => [
      portfolio.id,
      calculateOptionLedger(portfolio.transactions),
    ]));
    let optionService: ReturnType<typeof getOptionsMarketDataService> | null = null;
    try { optionService = getOptionsMarketDataService(); } catch { optionService = null; }
    const optionQuotes = await loadPortfolioOptionQuotes(
      [...optionPreviews.values()]
        .flatMap((preview) => preview.positions.filter((position) => position.status === 'open')),
      optionService
        ? async (underlying, expiration) => (await optionService!.getChain(underlying, expiration)).data
        : undefined,
    );
    const summaries = portfolios.map((portfolio) =>
      calculatePortfolio(portfolio.transactions, marketPrices, optionQuotes));
    const summary = aggregatePortfolioSummaries(summaries);
    const contributors = [
      ...summary.holdings.flatMap((holding) => holding.todayChange === null ? [] : [{
        symbol: holding.symbol,
        amount: holding.todayChange,
      }]),
      ...summary.optionPositions.flatMap((position) => position.todayChange === null ? [] : [{
        symbol: `${position.underlyingSymbol} ออปชัน`,
        amount: position.todayChange,
      }]),
    ].sort((left, right) => Math.abs(right.amount) - Math.abs(left.amount));
    const top = contributors[0] ?? null;
    const valuedAt = latestTime([
      ...summary.holdings.map((holding) => holding.priceAsOf),
      ...summary.optionPositions.map((position) => position.quoteAsOf),
    ]);

    if (
      summary.totalValue !== null
      && summary.todayChange !== null
      && summary.todayChangePercent !== null
      && valuedAt
    ) {
      const updated = new Intl.DateTimeFormat('th-TH', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: setting.timezone,
      }).format(new Date(valuedAt));
      message = [
        `มูลค่าพอร์ตรวม ${money(summary.totalValue)}`,
        `วันนี้ ${signedMoney(summary.todayChange)} (${signedPercent(summary.todayChangePercent)})`,
        top ? `ส่งผลมากที่สุด ${top.symbol} ${signedMoney(top.amount)}` : 'วันนี้ยังไม่มีสินทรัพย์ที่เปลี่ยนแปลง',
        `ข้อมูลล่าสุด ${updated}`,
      ].join(' · ');
      metadata = {
        status: 'ready',
        localDate: clock.date,
        timezone: setting.timezone,
        totalValue: summary.totalValue,
        todayChange: summary.todayChange,
        todayChangePercent: summary.todayChangePercent,
        topContributor: top ? { symbol: top.symbol, amount: top.amount } : null,
        valuedAt,
        href: '/portfolio',
      };
    } else {
      message = 'ข้อมูลราคาหรือราคาปิดวันก่อนยังไม่ครบ จึงยังสรุปมูลค่าและผลของวันนี้ไม่ได้';
      metadata = {
        status: 'insufficient',
        localDate: clock.date,
        timezone: setting.timezone,
        valuedAt,
        href: '/portfolio',
      };
    }
  }

  const { error } = await client.rpc('enqueue_account_notification_service', {
    input_user_id: setting.user_id,
    input_type: 'daily_summary',
    input_title: title,
    input_message: message,
    input_metadata: metadata,
    input_idempotency_key: idempotencyKey,
    input_observed_at: observedAt,
  });
  if (error) throw error;
  const { error: updateError } = await client.from('user_settings')
    .update({
      daily_summary_last_local_date: clock.date,
      updated_at: observedAt,
    })
    .eq('user_id', setting.user_id);
  if (updateError) throw updateError;
  return true;
}

export async function runDailySummaries(
  client: SupabaseClient<Database>,
  now = new Date(),
): Promise<DailySummaryResult> {
  const result: DailySummaryResult = { generated: 0, unavailable: 0 };
  /*
   * Scan by a stable key (user_id) and decide "due" per row, rather than taking
   * the first N rows and filtering afterwards. The old shape let N accounts that
   * were not due yet — or whose timezone was unusable — occupy the whole batch
   * every tick, so accounts behind them never received a summary.
   *
   * The work budget counts attempts on DUE rows only, so not-due rows cost a
   * read and nothing else, and a poison row cannot crowd out the rest.
   */
  const attemptBudget = SUMMARY_BATCH_SIZE * 2;
  let attempts = 0;
  let cursor: string | null = null;
  for (let page = 0; page < SUMMARY_SCAN_PAGES && attempts < attemptBudget; page += 1) {
    let query = client.from('user_settings').select('*')
      .eq('daily_summary_enabled', true)
      .order('user_id', { ascending: true })
      .limit(SUMMARY_SCAN_PAGE_SIZE);
    if (cursor) query = query.gt('user_id', cursor);
    const { data: settings, error } = await query;
    if (error) throw error;
    if (!settings || settings.length === 0) break;
    cursor = settings[settings.length - 1].user_id;

    for (const setting of settings) {
      if (attempts >= attemptBudget || result.generated >= SUMMARY_BATCH_SIZE) break;
      let due = false;
      try {
        due = isDailySummaryDue({
          now,
          timeZone: setting.timezone,
          summaryTime: setting.daily_summary_time,
          lastLocalDate: setting.daily_summary_last_local_date,
        });
      } catch {
        result.unavailable += 1;
        continue;
      }
      if (!due) continue;
      attempts += 1;
      try {
        if (await createDailySummary(client, setting, now)) result.generated += 1;
      } catch (cause) {
        result.unavailable += 1;
        console.warn(JSON.stringify({ event: 'daily_summary_failed', reason: failureReason(cause) }));
      }
    }
    if (settings.length < SUMMARY_SCAN_PAGE_SIZE) break;
  }
  return result;
}

export interface BackgroundAlertSummary {
  duplicateRun: boolean;
  evaluated: number;
  triggered: number;
  unavailable: number;
  dailySummaries: number;
  dailySummaryUnavailable: number;
  promptPayRenewalReminders: number;
  promptPayRenewalUnavailable: number;
  /** Phase 5. Lapse notices sent, and the daily billing reconciliation. */
  entitlementExpiryNotices: number;
  entitlementExpiryUnavailable: number;
  reconciliationRan: boolean;
  reconciliationIssues: number;
  reconciliationUnavailable: number;
  quietItemsReleased: number;
  /** More alerts were due than one run evaluates; the rest wait for the next. */
  moreWaiting?: boolean;
}

export async function runBackgroundAlerts(
  client: SupabaseClient<Database>,
  now = new Date(),
): Promise<BackgroundAlertSummary> {
  const scheduleWindow = windowStart(now);
  const empty: BackgroundAlertSummary = {
    duplicateRun: false,
    evaluated: 0,
    triggered: 0,
    unavailable: 0,
    dailySummaries: 0,
    dailySummaryUnavailable: 0,
    promptPayRenewalReminders: 0,
    promptPayRenewalUnavailable: 0,
    entitlementExpiryNotices: 0,
    entitlementExpiryUnavailable: 0,
    reconciliationRan: false,
    reconciliationIssues: 0,
    reconciliationUnavailable: 0,
    quietItemsReleased: 0,
  };
  let { data: run, error: runError } = await client.from('alert_evaluation_runs')
    .insert({ schedule_window: scheduleWindow }).select('id').maybeSingle();
  if (runError?.code === '23505') {
    const { data: existing, error: existingError } = await client.from('alert_evaluation_runs')
      .select('id, status').eq('schedule_window', scheduleWindow).maybeSingle();
    if (existingError || !existing) throw existingError ?? new Error('Could not inspect alert run');
    if (existing.status !== 'failed') return { ...empty, duplicateRun: true };
    const { data: resumed, error: resumeError } = await client.from('alert_evaluation_runs')
      .update({ status: 'running', error_code: null, started_at: now.toISOString(), completed_at: null })
      .eq('id', existing.id).eq('status', 'failed').select('id').maybeSingle();
    if (resumeError || !resumed) return { ...empty, duplicateRun: true };
    run = resumed;
    runError = null;
  }
  if (runError || !run) throw runError ?? new Error('Could not start alert run');

  try {
    const { data: quietReleased, error: quietError } = await client.rpc(
      'flush_queued_notifications_service',
      { input_now: now.toISOString() },
    );
    if (quietError) throw quietError;
    empty.quietItemsReleased = quietReleased ?? 0;

    const cutoff = new Date(now.getTime() - MIN_EVALUATION_INTERVAL_MS).toISOString();
    // One more than a run takes, only to learn whether any are left waiting.
    const { data: due, error } = await client.from('price_alerts').select('*')
      .eq('enabled', true)
      .or(`last_evaluated_at.is.null,last_evaluated_at.lt.${cutoff}`)
      .order('last_evaluated_at', { ascending: true, nullsFirst: true })
      .limit(ALERT_BATCH_SIZE + 1);
    if (error) throw error;
    const alerts = (due ?? []).slice(0, ALERT_BATCH_SIZE);
    if ((due?.length ?? 0) > ALERT_BATCH_SIZE) empty.moreWaiting = true;

    const symbols = [...new Set((alerts ?? []).map((alert) => alert.symbol))];
    const canonicalPrices = await loadPortfolioPrices(symbols, now);
    /*
      Read once for the whole batch, not once per alert: two readers watching
      NVDA's report date are one calendar lookup, and the alternative would make
      the provider bill scale with how many people happen to watch the same
      stock. Costs nothing at all when no earnings alert is in the batch.
    */
    const earningsDays = await loadAlertEarningsDays(alerts ?? []);
    for (const alert of alerts ?? []) {
      const display = canonicalPrices.get(alert.symbol)?.display;
      const observation = display ? targetObservation(display) : null;
      if (!canEvaluateAlert(alert.condition, observation)) {
        empty.unavailable += 1;
        await client.from('price_alerts')
          .update({ last_evaluated_at: now.toISOString(), updated_at: now.toISOString() })
          .eq('id', alert.id);
        continue;
      }
      const observedEarningsDays = alert.condition === 'earnings'
        ? earningsDays.get(alert.symbol) ?? null
        : null;
      const wording = alertNotification(alert, observation, observedEarningsDays);
      const { data: notificationId, error: triggerError } = await client.rpc(
        'trigger_price_alert_service',
        {
          alert_id: alert.id,
          observed_price: observation.price,
          observed_change_percent: observation.changePercent,
          /*
            A READING, not a decision. Whether this count satisfies the alert is
            settled in SQL, under the row lock, in the same transaction that
            stamps `was_matching` — deciding it here would make this a second
            evaluator over a table that already has one.
          */
          observed_earnings_days: observedEarningsDays,
          observed_at: observation.observedAt,
          observed_session: observation.session,
          observed_source: observation.source,
          notification_title: wording.title,
          notification_message: wording.message,
          input_idempotency_key: crossingKey(
            alert.id,
            observation.observedAt,
            observation.session,
          ),
        },
      );
      if (triggerError) throw triggerError;
      empty.evaluated += 1;
      if (notificationId) empty.triggered += 1;
    }

    const daily = await runDailySummaries(client, now);
    empty.dailySummaries = daily.generated;
    empty.dailySummaryUnavailable = daily.unavailable;
    const promptPay = await runPromptPayRenewalReminders(client, now);
    empty.promptPayRenewalReminders = promptPay.due;
    empty.promptPayRenewalUnavailable = promptPay.unavailable;

    /*
     * Phase 5 rides this same tick rather than adding a second scheduled route.
     *
     * Both are wrapped: a lapse notice or a reconciliation pass that fails must
     * not take the price alerts down with it, because alerts are the part of
     * this run somebody is watching a market for. Each failure is counted, and
     * the reconciliation failure additionally pages operators — it is the check
     * that would otherwise fail quietly and forever.
     */
    try {
      const expiry = await runEntitlementExpiryNotices(client, now);
      empty.entitlementExpiryNotices = expiry.notified;
      empty.entitlementExpiryUnavailable = expiry.unavailable;
    } catch (cause) {
      empty.entitlementExpiryUnavailable += 1;
      console.warn(JSON.stringify({ event: 'entitlement_expiry_failed', reason: failureReason(cause) }));
    }

    try {
      const reconciliation = await runBillingReconciliation(client, now);
      empty.reconciliationRan = reconciliation.ran;
      empty.reconciliationIssues = reconciliation.issues;
      if (reconciliation.critical > 0) {
        // A disagreement between what was billed and what is granted. Reported
        // as a warning rather than an error: nothing threw, and somebody has to
        // decide what the right repair is — see `reconciliation.ts` on why this
        // is never fixed automatically.
        captureServerError({
          scope: 'billing.reconciliation.issues',
          message: 'reconciliation found critical disagreements',
          level: 'warning',
          context: { outcome: reconciliation.outcome, attempt: reconciliation.critical },
        });
      }
    } catch (cause) {
      empty.reconciliationUnavailable += 1;
      captureServerError({ scope: 'billing.reconciliation', cause });
      await notifyAdmins(adminReconciliationFailedNotification({
        localDate: zonedClock(now, 'Asia/Bangkok').date,
        providerMode: 'unknown',
        errorCode: 'reconciliation-failed',
        observedAt: now.toISOString(),
      }), client);
    }

    const status = empty.unavailable
      || empty.dailySummaryUnavailable
      || empty.promptPayRenewalUnavailable
      || empty.entitlementExpiryUnavailable
      || empty.reconciliationUnavailable
      ? 'partial'
      : 'completed';
    // A run whose completion did not persist is not complete: the health check
    // reads this row, so an unchecked failure here reported a healthy scheduler
    // that was in fact stuck in `running`. Throwing lands in the catch below,
    // which records the run as failed so the next tick resumes it.
    const { error: finalizeError } = await client.from('alert_evaluation_runs').update({
      status,
      evaluated_count: empty.evaluated,
      triggered_count: empty.triggered,
      unavailable_count: empty.unavailable
        + empty.dailySummaryUnavailable
        + empty.promptPayRenewalUnavailable
        + empty.entitlementExpiryUnavailable
        + empty.reconciliationUnavailable,
      completed_at: new Date().toISOString(),
    }).eq('id', run.id);
    if (finalizeError) throw finalizeError;
    console.info('background-notifications', {
      status,
      evaluated: empty.evaluated,
      triggered: empty.triggered,
      unavailable: empty.unavailable,
      dailySummaries: empty.dailySummaries,
      promptPayRenewalReminders: empty.promptPayRenewalReminders,
      entitlementExpiryNotices: empty.entitlementExpiryNotices,
      reconciliationRan: empty.reconciliationRan,
      reconciliationIssues: empty.reconciliationIssues,
      quietItemsReleased: empty.quietItemsReleased,
    });
    return empty;
  } catch (cause) {
    await client.from('alert_evaluation_runs').update({
      status: 'failed',
      error_code: 'run-failed',
      completed_at: new Date().toISOString(),
    }).eq('id', run.id);
    console.error('background-notifications', { status: 'failed', code: 'run-failed' });
    /*
     * The scheduler tick itself died. Everything this run owes somebody — price
     * alerts, daily summaries, renewal reminders, entitlement expiry notices and
     * the reconciliation pass — did not happen, and unlike a per-item failure
     * there is nobody left in this process to notice.
     */
    captureServerError({
      scope: 'scheduler.background-run',
      cause,
      context: { operation: 'run_background_alerts', code: 'run-failed' },
    });
    throw cause;
  }
}

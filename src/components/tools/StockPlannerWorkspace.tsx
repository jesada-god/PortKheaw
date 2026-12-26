'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, TriangleAlert } from 'lucide-react';
import Header from '@/src/components/layout/Header';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import { SymbolPreview } from '@/src/components/portfolio/SymbolPreview';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { InfoHint } from '@/src/components/ui/InfoHint';
import { StatusRow } from '@/src/components/ui/StatusLabel';
import { Skeleton } from '@/src/components/ui/Skeleton';
import { Tabs } from '@/src/components/ui/Tabs';
import { useToast } from '@/src/components/ui/Toast';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import type { SymbolSearchResult } from '@/src/lib/market-data/types';
import { hasToolHandoff, parseEquityToolHandoff, type EquityToolContext } from '@/src/lib/tools/handoff';
import { SavedStockPlans, type SavedPlanView } from './SavedStockPlans';
import { PlanDetails } from './PlanDetails';
import type { GlossaryTermId } from '@/src/lib/analytics/glossary';
import {
  evaluateStockPlan,
  formatPlanMoney,
  formatPlanPercent,
  formatPlanShares,
  formatRiskRewardRatio,
  stockPlanStatus,
  STOCK_PLAN_STATUS_LABEL,
  parsePlanNumber,
  type StockPlanEvaluation,
  type StockPlanSizingMode,
} from '@/src/lib/tools/stock-plan';
import {
  DEFAULT_HORIZON_PRESET,
  HORIZON_PRESETS,
  HORIZON_PRESET_LABEL,
  OUTLOOK_NOT_PROBABILITY_NOTICE,
  evaluatePlanOutlook,
  formatRewardRisk,
  horizonDateForPreset,
  planToday,
  type PlanHorizonPreset,
  type PlanOutlookField,
} from '@/src/lib/tools/stock-plan-outlook';

/**
 * วางแผนหุ้นรายตัว (Stock Planner).
 *
 * The first screen asks four things and nothing else: which stock, where the
 * reader thinks it is going, the level at which they would accept it did not work
 * out, and by when. The current price is on the page but is not one of the four —
 * it is read-only, and it arrives from `/api/tools/planner-price`, which runs the
 * same loader and the same canonical resolver the Stock Detail header runs. That
 * is what makes the baseline the header's own number rather than a second opinion
 * about a quote.
 *
 * Everything the tool then says is one of those four restated. There is no
 * signal, no rating, no confidence and no recommendation anywhere in this file,
 * and the one number a reader is most likely to misread — "โอกาสขึ้น" — carries
 * {@link OUTLOOK_NOT_PROBABILITY_NOTICE} beside it saying in plain Thai that it
 * is a distance and not a probability.
 *
 * What was here before is not gone. The entry/stop/size planner this tool
 * shipped with still exists, in full, inside ดูรายละเอียด — a reader who used it
 * to size a position can still do that, and the portfolio handoff that fills it
 * in still works. It moved because the first screen answers a smaller question
 * and should look like it.
 *
 * ผลตอบแทนจำลอง adds one more optional answer to the form — how much money the
 * reader would put in — and restates the plan they already stated as the money it
 * would move. It is a simulation and only a simulation: nothing here writes a
 * transaction, a position, a balance or a portfolio row, and the amount is not
 * part of a saved plan, because a plan is three prices and a date and the size a
 * reader is imagining today is not one of them. The arithmetic is
 * `evaluateStockPlan` — the same module ดูรายละเอียด has always sized positions
 * with — measured from the reader's own ราคาเข้า and never from the baseline,
 * because money is committed at the price they intend to pay.
 *
 * The reader's entitlement is decided on the server before this component is ever
 * sent (see `app/tools/stock-planner/page.tsx`), and every write goes to a route
 * that checks the same capability again. There is no client gate here, because a
 * client gate is not what keeps a locked reader out.
 */

/*
 * The three shared classes, on tokens.
 *
 * `card` used to carry `bg-[var(--surface)]` and a `shadow-xl`. The hex was a
 * dark-appearance value the light theme had to rescue, and the shadow made
 * every step of the form claim the elevation `foundation.css` reserves for one
 * block per page — five heroes on one screen is no hero at all.
 */
const card = 'rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4 md:p-6';
const stepHeading = 'text-base font-bold text-[var(--text)]';
const fieldLabel = 'flex items-center gap-1 text-sm font-medium text-[var(--text-secondary)]';

interface PlannerPricePayload {
  symbol: string;
  name: string | null;
  assetType: string;
  exchange: string | null;
  currency: string;
  acceptedPrice: number | null;
  session: string;
  asOf: string | null;
  unsupported: string | null;
}

type PriceState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; price: PlannerPricePayload }
  | { status: 'unsupported'; price: PlannerPricePayload }
  | { status: 'unavailable' };

/** The plan being edited, when the reader is editing a saved one rather than making one. */
interface EditingPlan { id: string; baselinePrice: number; symbol: string }

export function StockPlannerWorkspace() {
  const { addToast } = useToast();
  const [symbolDraft, setSymbolDraft] = useState('');
  const [asset, setAsset] = useState<SymbolSearchResult | null>(null);
  const [priceState, setPriceState] = useState<PriceState>({ status: 'idle' });
  const [targetDraft, setTargetDraft] = useState('');
  const [invalidationDraft, setInvalidationDraft] = useState('');
  const [preset, setPreset] = useState<PlanHorizonPreset>(DEFAULT_HORIZON_PRESET);
  const [customDate, setCustomDate] = useState('');
  const [analyzed, setAnalyzed] = useState(false);
  const [editing, setEditing] = useState<EditingPlan | null>(null);

  /*
    The shipped entry/size planner. Its entry price is asked for on the form now,
    because ผลตอบแทนจำลอง is measured from it and a number the simulation depends
    on cannot live behind a collapsed section.

    Budget and share count are two drafts rather than one box that changes
    meaning, so the money the reader typed above is the same money ดูรายละเอียด
    sizes with — never a second amount that disagrees with it — and switching the
    mode down there cannot silently discard it.
  */
  const [entryDraft, setEntryDraft] = useState('');
  const [sizingMode, setSizingMode] = useState<StockPlanSizingMode>('budget');
  const [investmentDraft, setInvestmentDraft] = useState('');
  const [sharesDraft, setSharesDraft] = useState('');
  const [holding, setHolding] = useState<EquityToolContext | null>(null);

  const [plans, setPlans] = useState<SavedPlanView[]>([]);
  const [planPrices, setPlanPrices] = useState<Record<string, number | null>>({});
  const [saving, setSaving] = useState(false);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);

  const request = useRef(0);
  // Resolved once per mount: a plan's horizon is a calendar date, and it must not
  // change under the reader because a render happened after midnight.
  const today = useMemo(() => planToday(), []);

  useEffect(() => () => { request.current += 1; }, []);

  /*
    A new stock is a new plan. Carrying the previous stock's target and
    invalidation over would leave two prices from one company sitting under
    another company's name, and every figure on the page would be about neither.
  */
  const selectAsset = useCallback(async (result: SymbolSearchResult, entryOverride?: string) => {
    const requestId = ++request.current;
    setAsset(result);
    setTargetDraft(''); setInvalidationDraft(''); setAnalyzed(false); setEditing(null);
    setEntryDraft(entryOverride ?? ''); setInvestmentDraft(''); setSharesDraft('');
    setPriceState({ status: 'loading' });
    let payload: { data?: PlannerPricePayload } | null = null;
    try {
      const response = await fetch(`/api/tools/planner-price/${encodeURIComponent(result.symbol)}`);
      payload = await response.json() as { data?: PlannerPricePayload };
    } catch { payload = null; }
    if (requestId !== request.current) return;
    const price = payload?.data ?? null;
    if (!price) { setPriceState({ status: 'unavailable' }); return; }
    if (price.unsupported) { setPriceState({ status: 'unsupported', price }); return; }
    if (price.acceptedPrice === null) { setPriceState({ status: 'unavailable' }); return; }
    setPriceState({ status: 'ready', price });
    if (entryOverride === undefined) setEntryDraft(String(price.acceptedPrice));
  }, []);

  /* One handoff, applied once, at mount. Later edits belong to the reader. */
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const context = parseEquityToolHandoff(params);
      if (context) {
        setHolding(context);
        setSymbolDraft(context.symbol);
        setSizingMode('shares');
        void selectAsset(plannerSearchResult(context.symbol, context.type), context.price === null ? '' : String(context.price));
        setSharesDraft(String(context.quantity));
        return;
      }
      /*
        The Stock Detail CTA, which carries a symbol and nothing else. It is a
        different arrival from the portfolio handoff: there is no position behind
        it, so nothing is prefilled but the stock itself.

        `hasToolHandoff` guards it, and that guard is the point. A portfolio
        handoff that `parseEquityToolHandoff` REFUSED — an option contract — still
        has a `symbol` in its URL, and without this the refusal would be undone
        one line later by planning the contract's underlying as if the reader had
        asked for it. A refused handoff must open an empty workspace.
      */
      if (hasToolHandoff(window.location.search)) return;
      const symbol = params.get('symbol')?.trim().toUpperCase() ?? '';
      if (/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol)) {
        setSymbolDraft(symbol);
        void selectAsset(plannerSearchResult(symbol, 'stock'));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectAsset]);

  /*
    Fetching and storing are kept apart on purpose: this returns the plans and
    touches no state, so the mount effect below can own its own cancellation and
    the mutation handlers can reuse the same request without either of them
    setting state from inside an effect body.
  */
  const fetchPlans = useCallback(async (): Promise<SavedPlanView[] | null> => {
    try {
      const response = await fetch('/api/stock-plans');
      if (!response.ok) return null;
      const payload = await response.json() as { data?: SavedPlanView[] };
      return payload.data ?? [];
    } catch { return null; }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = await fetchPlans();
      if (!cancelled && next) setPlans(next);
    })();
    return () => { cancelled = true; };
  }, [fetchPlans]);

  /** Re-read after a write. A failed refresh leaves the list as it was. */
  async function refreshPlans() {
    const next = await fetchPlans();
    if (next) setPlans(next);
  }

  /*
    One accepted price per distinct saved symbol, fetched from the same route the
    form uses. Saved cards show "% เทียบราคาตั้งต้น", which is only meaningful
    against the same canonical price the plan was made from.
  */
  useEffect(() => {
    const symbols = [...new Set(plans.map((plan) => plan.symbol))];
    const missing = symbols.filter((symbol) => !(symbol in planPrices));
    if (missing.length === 0) return;
    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(missing.map(async (symbol) => {
        try {
          const response = await fetch(`/api/tools/planner-price/${encodeURIComponent(symbol)}`);
          const payload = await response.json() as { data?: PlannerPricePayload };
          return [symbol, payload?.data?.acceptedPrice ?? null] as const;
        } catch { return [symbol, null] as const; }
      }));
      if (!cancelled) setPlanPrices((current) => ({ ...current, ...Object.fromEntries(entries) }));
    })();
    return () => { cancelled = true; };
  }, [plans, planPrices]);

  const currency = priceState.status === 'ready' || priceState.status === 'unsupported'
    ? priceState.price.currency
    : asset?.currency ?? 'USD';

  /*
    The baseline. While editing a saved plan it is the plan's OWN stored baseline,
    not today's price: the plan's percentages have always been measured from where
    the price was when it was made, and an edit changes the plan, never its past.
  */
  const baselinePrice = editing
    ? editing.baselinePrice
    : priceState.status === 'ready' ? priceState.price.acceptedPrice : null;

  const horizonDate = preset === 'custom' ? (customDate || null) : horizonDateForPreset(preset, today);

  const evaluation = useMemo(() => evaluatePlanOutlook({
    baselinePrice,
    targetPrice: parsePlanNumber(targetDraft),
    invalidationPrice: parsePlanNumber(invalidationDraft),
    horizonDate,
    today,
  }), [baselinePrice, targetDraft, invalidationDraft, horizonDate, today]);

  /* The shipped sizing planner's own evaluation, for the details section. */
  const sizingEvaluation = useMemo(() => evaluateStockPlan({
    entry: parsePlanNumber(entryDraft),
    stopLoss: parsePlanNumber(invalidationDraft),
    target: parsePlanNumber(targetDraft),
    sizing: {
      mode: sizingMode,
      amount: parsePlanNumber(sizingMode === 'budget' ? investmentDraft : sharesDraft),
    },
  }), [entryDraft, invalidationDraft, targetDraft, sizingMode, investmentDraft, sharesDraft]);

  /*
    ผลตอบแทนจำลอง. The same evaluation, pinned to money regardless of which mode
    ดูรายละเอียด is on, so the simulation always answers the question the form
    asked — "ลงเท่านี้แล้วเป็นเงินเท่าไร" — and never quietly becomes an answer
    about a share count the reader typed somewhere else.

    Pure arithmetic on values already in hand: changing the amount re-runs this
    and nothing else. No request is made to compute it.
  */
  const investmentAmount = parsePlanNumber(investmentDraft);
  const simulation = useMemo(() => evaluateStockPlan({
    entry: parsePlanNumber(entryDraft),
    stopLoss: parsePlanNumber(invalidationDraft),
    target: parsePlanNumber(targetDraft),
    sizing: { mode: 'budget', amount: parsePlanNumber(investmentDraft) },
  }), [entryDraft, invalidationDraft, targetDraft, investmentDraft]);

  /*
    Messages are held back until the reader has asked for the analysis. An empty
    box is not a mistake they have made yet, and a form that starts life covered
    in red is telling somebody off for not having typed yet.
  */
  const started = analyzed || [targetDraft, invalidationDraft].some((draft) => draft.trim() !== '');
  function issueFor(field: PlanOutlookField): string | null {
    const issue = evaluation.issues.find((item) => item.field === field);
    if (!issue) return null;
    if (!started && issue.message.startsWith('กรอก')) return null;
    if (!analyzed && issue.message.startsWith('เลือก')) return null;
    return issue.message;
  }

  /*
    The sizing module's own messages, each shown where the reader can act on it,
    and the entry one held back while its box is untouched — an empty optional
    field is not a mistake somebody has made.
  */
  const entryIssue = entryDraft.trim() === ''
    ? null
    : simulation.issues.find((item) => item.field === 'entry')?.message ?? null;
  const investmentIssue = simulation.issues.find((item) => item.field === 'size')?.message ?? null;

  const { outlook, scenarios } = evaluation;
  const showResult = analyzed && outlook !== null && scenarios !== null;
  /* Asked for, and only then answered — an empty amount means no section at all. */
  const showSimulation = showResult && investmentDraft.trim() !== '';

  async function savePlan() {
    if (!asset || baselinePrice === null || !outlook || !horizonDate) return;
    setSaving(true);
    const body = {
      targetPrice: parsePlanNumber(targetDraft),
      invalidationPrice: parsePlanNumber(invalidationDraft),
      horizonDate,
    };
    try {
      const response = editing
        ? await fetch(`/api/stock-plans/${editing.id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })
        : await fetch('/api/stock-plans', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // `baselinePrice` travels only on create. There is no field for it on
          // the edit path, which is how an edit cannot move a baseline.
          body: JSON.stringify({ ...body, symbol: asset.symbol, baselinePrice }),
        });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        addToast({ title: payload?.error ?? 'ยังบันทึกแผนไม่ได้', type: 'error' });
        return;
      }
      addToast({ title: editing ? 'แก้ไขแผนแล้ว' : 'บันทึกแผนแล้ว', type: 'success' });
      setEditing(null);
      await refreshPlans();
    } catch {
      addToast({ title: 'ยังบันทึกแผนไม่ได้', type: 'error' });
    } finally { setSaving(false); }
  }

  function editPlan(plan: SavedPlanView) {
    setEditing({ id: plan.id, baselinePrice: plan.baselinePrice, symbol: plan.symbol });
    setSymbolDraft(plan.symbol);
    setTargetDraft(String(plan.targetPrice));
    setInvalidationDraft(String(plan.invalidationPrice));
    setPreset('custom');
    setCustomDate(plan.horizonDate);
    setAnalyzed(true);
    /*
      The edited plan's own numbers, and nothing left over from the stock that
      was on the form a moment ago: an entry price belonging to another company
      would price a simulation of this plan from a price it never had. The
      amount is cleared for the same reason — it was sized against that entry.
    */
    setEntryDraft(String(plan.baselinePrice));
    setInvestmentDraft(''); setSharesDraft('');
    if (asset?.symbol !== plan.symbol) setAsset(plannerSearchResult(plan.symbol, 'stock'));
    // Guarded: jsdom and older embedded webviews do not implement it.
    if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deletePlan(plan: SavedPlanView) {
    setBusyPlanId(plan.id);
    try {
      const response = await fetch(`/api/stock-plans/${plan.id}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 204) {
        addToast({ title: 'ยังลบแผนไม่ได้', type: 'error' });
        return;
      }
      if (editing?.id === plan.id) setEditing(null);
      addToast({ title: 'ลบแผนแล้ว', type: 'success' });
      /*
        Removed from the list the moment the server confirms it, rather than
        after a second round trip to re-read the list. The delete has already
        succeeded at this point, so waiting for the refetch only leaves the row
        the reader just deleted sitting on screen for as long as the network
        takes — which on a cold serverless function is long enough to look
        broken, and did on the first production smoke run. The refresh still
        follows, to pick up anything else that changed.
      */
      setPlans((current) => current.filter((saved) => saved.id !== plan.id));
      await refreshPlans();
    } catch {
      addToast({ title: 'ยังลบแผนไม่ได้', type: 'error' });
    } finally { setBusyPlanId(null); }
  }

  return (
    <div className="min-w-0">
      <Header
        title="วางแผนหุ้น"
        subtitle="กรอกจุดเข้า จุดตัดขาดทุน และราคาเป้าหมาย"
        back
      />

      <div className="w-full min-w-0 max-w-full space-y-6 p-4 md:p-8">
        <section className={card} aria-labelledby="stock-planner-plan">
          <h2 id="stock-planner-plan" className={stepHeading}>แผนของคุณ</h2>
          <p className="mt-1 break-words text-xs text-[var(--text-muted)]">
            ราคาเป้าหมายและจุดตัดขาดทุนเป็นค่าที่คุณกำหนดเอง ระบบไม่ได้คาดการณ์ราคาให้
          </p>

          <div className="mt-4 min-w-0">
            <SymbolPreview
              label="หุ้น"
              placeholder="เช่น AAPL หรือ Apple"
              value={symbolDraft}
              onChange={(value) => {
                setSymbolDraft(value);
                if (asset && value !== asset.symbol) {
                  setAsset(null); setPriceState({ status: 'idle' }); setAnalyzed(false); setEditing(null);
                }
              }}
              onSelect={(result) => { void selectAsset(result); }}
            />
          </div>

          {asset && (
            <div data-testid="stock-planner-asset" className="mt-4 flex min-w-0 items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
              <InstrumentLogo symbol={asset.symbol} companyName={asset.name} logoUrl={asset.logoUrl ?? null} size={40} />
              <div className="min-w-0 flex-1">
                <p className="min-w-0 break-words text-sm font-bold text-[var(--text)]">{asset.symbol}</p>
                <p className="min-w-0 break-words text-xs text-[var(--text-secondary)]">
                  {priceState.status === 'ready' ? priceState.price.name ?? asset.name : asset.name}
                </p>
              </div>
              <div className="min-w-0 shrink-0 text-right">
                {priceState.status === 'loading' && <Skeleton className="h-9 w-24" />}
                {priceState.status === 'ready' && (
                  <>
                    <p data-testid="stock-planner-current-price" className="break-words font-mono text-sm font-bold text-[var(--text)]">
                      {formatPlanMoney(priceState.price.acceptedPrice as number, currency)}
                    </p>
                    <p className="break-words text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      {priceState.price.session}
                    </p>
                  </>
                )}
              </div>
            </div>
          )}

          {/*
            The fail-safe. A refused instrument gets a sentence naming what the
            planner does not do, and no plan form at all — never a baseline for
            something it will not plan.
          */}
          {priceState.status === 'unsupported' && (
            <p data-testid="stock-planner-unsupported" role="status" className="mt-3 min-w-0 break-words rounded-xl border border-[var(--warning-line)] bg-[var(--warning-soft)] p-3 text-xs leading-5 text-[var(--warning)]">
              {priceState.price.unsupported}
            </p>
          )}
          {priceState.status === 'unavailable' && (
            <p data-testid="stock-planner-price-unavailable" role="status" className="mt-3 min-w-0 break-words text-xs text-[var(--warning)]">
              ยังดึงราคาล่าสุดของหุ้นตัวนี้ไม่ได้ จึงยังวางแผนต่อไม่ได้ ลองใหม่อีกครั้งภายหลัง
            </p>
          )}

          {(priceState.status === 'ready' || editing) && (
            <>
              <div className="mt-5 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <span className={fieldLabel}>
                    <span className="min-w-0 break-words">ราคาปัจจุบัน</span>
                    <InfoHint term="planCurrentPrice" />
                  </span>
                  {/*
                    Read-only by design, not disabled: a disabled input is skipped
                    by the keyboard and unreadable to a screen reader, and this
                    value is the one the whole plan is measured from.
                  */}
                  <input
                    id="stock-planner-current" data-testid="stock-planner-baseline"
                    className="form-input mt-1.5 cursor-not-allowed text-[var(--text-secondary)]"
                    readOnly value={baselinePrice === null ? '' : formatPlanMoney(baselinePrice, currency)}
                    aria-describedby="stock-planner-current-note"
                  />
                  <p id="stock-planner-current-note" className="mt-1 break-words text-[11px] text-[var(--text-muted)]">
                    {editing ? 'ราคาตั้งต้นของแผนเดิม แก้ไขไม่ได้' : 'ดึงจากแหล่งเดียวกับหน้ารายละเอียดหุ้น'}
                  </p>
                </div>

                {/*
                  ราคาเข้า. Prefilled with the accepted price and the reader's to
                  change: the plan's percentages are measured from the baseline,
                  but money is committed at the price they intend to pay, so
                  ผลตอบแทนจำลอง measures from this box and never from the one
                  above it.
                */}
                <PriceField
                  id="stock-planner-entry" term="planEntry" label="ราคาเข้า"
                  value={entryDraft} onChange={setEntryDraft}
                  error={entryIssue} currency={currency} align="end"
                />
              </div>

              <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                <PriceField
                  id="stock-planner-target" term="planTarget" label="ราคาเป้าหมาย"
                  value={targetDraft} onChange={(value) => { setTargetDraft(value); setAnalyzed(false); }}
                  error={issueFor('target')} currency={currency}
                />
                <PriceField
                  id="stock-planner-invalidation" term="planInvalidation" label="จุดตัดขาดทุน"
                  value={invalidationDraft} onChange={(value) => { setInvalidationDraft(value); setAnalyzed(false); }}
                  error={issueFor('invalidation')} currency={currency} align="end"
                />
              </div>

              <div className="mt-5 min-w-0">
                <span className={fieldLabel}><span className="min-w-0 break-words">ระยะเวลา</span></span>
                <div className="mt-2 flex min-w-0 flex-wrap gap-2" role="group" aria-label="ระยะเวลาของแผน">
                  {HORIZON_PRESETS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      data-testid={`stock-planner-horizon-${option}`}
                      aria-pressed={preset === option}
                      onClick={() => { setPreset(option); setAnalyzed(false); }}
                      className={`min-h-[44px] shrink-0 rounded-lg border px-3 text-sm transition-colors ${
                        preset === option
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                          : 'border-[var(--border)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {HORIZON_PRESET_LABEL[option]}
                    </button>
                  ))}
                </div>
                {preset === 'custom' && (
                  <input
                    type="date" id="stock-planner-custom-date" data-testid="stock-planner-custom-date"
                    className="form-input mt-3 sm:max-w-xs" min={today}
                    value={customDate} onChange={(event) => { setCustomDate(event.target.value); setAnalyzed(false); }}
                  />
                )}
                <p className="mt-2 break-words text-[11px] text-[var(--text-muted)]">
                  {horizonDate ? `แผนนี้มีระยะเวลาถึง ${formatThaiDateOnly(horizonDate)}` : 'เลือกวันสิ้นสุดของแผน'}
                </p>
                {issueFor('horizon') && (
                  <p role="alert" className="mt-1 break-words text-xs text-[var(--warning)]">{issueFor('horizon')}</p>
                )}
              </div>

              {/*
                The one optional answer on the form, and last because the plan is
                complete without it. Typing here does not un-analyse the plan:
                the amount is not one of the four things the analysis is about,
                so changing it must not take the result off the screen.
              */}
              <div className="mt-5 min-w-0 sm:max-w-[calc(50%-0.5rem)]">
                <label className="block min-w-0" htmlFor="stock-planner-investment">
                  <span className={fieldLabel}>
                    <span className="min-w-0 break-words">จำนวนเงินที่ต้องการลงทุน (ไม่บังคับ)</span>
                  </span>
                  <input
                    id="stock-planner-investment" data-testid="stock-planner-investment"
                    className="form-input mt-1.5" inputMode="decimal" autoComplete="off"
                    placeholder={`เช่น 10,000 (${currency})`}
                    value={investmentDraft} onChange={(event) => setInvestmentDraft(event.target.value)}
                    aria-invalid={investmentIssue ? true : undefined}
                    aria-describedby={investmentIssue ? 'stock-planner-investment-error' : 'stock-planner-investment-note'}
                  />
                </label>
                <p id="stock-planner-investment-note" className="mt-1 break-words text-[11px] leading-5 text-[var(--text-muted)]">
                  ใช้สำหรับคำนวณผลลัพธ์จำลองของแผนนี้ ไม่ได้บันทึกลงพอร์ตและไม่ได้ถูกเก็บไว้กับแผน
                </p>
                {investmentIssue && (
                  <p id="stock-planner-investment-error" role="alert" className="mt-1 break-words text-xs text-[var(--warning)]">
                    {investmentIssue}
                  </p>
                )}
              </div>

              <button
                type="button"
                data-testid="stock-planner-analyze"
                onClick={() => setAnalyzed(true)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-[var(--accent-fg)] sm:w-auto sm:px-8"
              >
                วิเคราะห์แผน
              </button>
            </>
          )}
        </section>

        {!asset && priceState.status === 'idle' && (
          <EmptyState
            className="panel"
            icon={Search}
            title="ยังไม่ได้เลือกหุ้น"
            description="เลือกหุ้นที่สนใจก่อน แล้วกำหนดราคาเป้าหมาย จุดตัดขาดทุน และระยะเวลา เพื่อดู Risk : Reward ของแผน"
          />
        )}

        {showResult && (
          <section className={card} aria-labelledby="stock-planner-result-heading" data-testid="stock-planner-result">
            <h2 id="stock-planner-result-heading" className={stepHeading}>ผลของแผนนี้</h2>

            <dl className="mt-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
              <Figure
                label="โอกาสขึ้น" term="planUpside" tone="positive"
                value={`+${formatPlanPercent(outlook.upsidePercent)}`}
                testId="stock-planner-upside"
              />
              <Figure
                label="ความเสี่ยงลง" term="planDownside" tone="negative"
                value={`-${formatPlanPercent(outlook.downsidePercent)}`}
                testId="stock-planner-downside"
              />
              <Figure
                label="Risk : Reward" term="planRiskReward" termAlign="end"
                value={formatRewardRisk(outlook.rewardRisk)}
                testId="stock-planner-reward-risk"
              />
            </dl>

            {/*
              The sentence that keeps the number honest, next to the number rather
              than at the foot of the page where it would be read by nobody.
            */}
            <p data-testid="stock-planner-not-probability" className="mt-4 flex min-w-0 gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs leading-5 text-[var(--text-muted)]">
              <TriangleAlert aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{OUTLOOK_NOT_PROBABILITY_NOTICE}</span>
            </p>

            <h3 className="mt-6 text-sm font-bold text-[var(--text)]">ถ้าราคาไปถึงระดับที่คุณกำหนด</h3>
            <p className="mt-1 break-words text-[11px] leading-5 text-[var(--text-muted)]">
              ทั้งสามกรณีนี้คือระดับราคาที่คุณกำหนดไว้เอง ไม่ใช่การคาดการณ์ว่าราคาจะไปทางไหน
            </p>
            <ul data-testid="stock-planner-scenarios" className="mt-3 min-w-0 space-y-2">
              {scenarios.map((scenario) => (
                <li
                  key={scenario.kind}
                  data-testid={`stock-planner-scenario-${scenario.kind}`}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3"
                >
                  <span className="min-w-0 break-words text-sm text-[var(--text-secondary)]">{scenario.label}</span>
                  <span className="flex shrink-0 items-baseline gap-2">
                    <span className="font-mono text-sm text-[var(--text)]">{formatPlanMoney(scenario.price, currency)}</span>
                    <span className={`font-mono text-xs ${
                      scenario.changePercent < 0 ? 'text-[var(--negative)]'
                        : scenario.changePercent > 0 ? 'text-[var(--positive)]' : 'text-[var(--text-muted)]'
                    }`}>
                      {scenario.changePercent > 0 ? '+' : ''}{formatPlanPercent(scenario.changePercent)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            <PlanDetails
              key={asset?.symbol ?? ''}
              symbol={asset?.symbol ?? ''}
              currency={currency}
              horizonDate={horizonDate}
              sizingMode={sizingMode}
              onSizingModeChange={setSizingMode}
              sizeDraft={sizingMode === 'budget' ? investmentDraft : sharesDraft}
              onSizeChange={sizingMode === 'budget' ? setInvestmentDraft : setSharesDraft}
              evaluation={sizingEvaluation}
              holding={holding}
            />

            <button
              type="button"
              data-testid="stock-planner-save"
              disabled={saving}
              onClick={() => { void savePlan(); }}
              className="mt-6 min-h-[44px] w-full rounded-xl border border-[var(--accent)] px-4 text-sm font-bold text-[var(--accent)] disabled:opacity-60 sm:w-auto sm:px-8"
            >
              {saving ? 'กำลังบันทึก…' : editing ? 'บันทึกการแก้ไข' : 'บันทึกแผน'}
            </button>
            {editing && (
              <button
                type="button"
                onClick={() => { setEditing(null); setAnalyzed(false); }}
                className="ml-0 mt-3 min-h-[44px] w-full rounded-xl border border-[var(--border)] px-4 text-sm text-[var(--text-secondary)] sm:ml-3 sm:mt-6 sm:w-auto sm:px-6"
              >
                ยกเลิกการแก้ไข
              </button>
            )}
          </section>
        )}

        {showResult && investmentDraft.trim() === '' && (
          <p data-testid="stock-planner-simulation-hint" className="min-w-0 break-words px-1 text-xs leading-5 text-[var(--text-muted)]">
            กรอกจำนวนเงินที่ต้องการลงทุนในแบบฟอร์มด้านบน เพื่อดูผลลัพธ์จำลองเป็นจำนวนเงิน
          </p>
        )}

        {showSimulation && (
          <PlanSimulation
            currency={currency}
            investment={investmentAmount}
            entry={parsePlanNumber(entryDraft)}
            target={parsePlanNumber(targetDraft)}
            invalidation={parsePlanNumber(invalidationDraft)}
            evaluation={simulation}
          />
        )}

        <section className={card} aria-labelledby="stock-planner-saved">
          <h2 id="stock-planner-saved" className={stepHeading}>แผนที่บันทึกไว้</h2>
          <p className="mt-1 break-words text-xs text-[var(--text-muted)]">
            เปอร์เซ็นต์ในแต่ละแผนวัดจากราคาตั้งต้นของแผนนั้น เทียบกับราคาล่าสุด
          </p>
          <div className="mt-4 min-w-0">
            <SavedStockPlans
              plans={plans} prices={planPrices} today={today} currency={currency}
              busyId={busyPlanId} onEdit={editPlan} onDelete={(plan) => { void deletePlan(plan); }}
            />
          </div>
        </section>

        <section className="min-w-0 rounded-xl border border-[var(--border)] p-4" data-testid="stock-planner-disclaimer">
          <p className="flex min-w-0 gap-2 text-xs leading-5 text-[var(--text-muted)]">
            <TriangleAlert aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">
              เครื่องมือนี้ใช้สำหรับช่วยวางแผนและประเมินสถานการณ์ ไม่ใช่คำแนะนำการลงทุน
              ผลลัพธ์เป็นการคำนวณจากค่าที่คุณกำหนดเอง และไม่รับประกันผลตอบแทน
            </span>
          </p>
        </section>
      </div>
    </div>
  );
}

/**
 * A minimal search result for a symbol the reader did not pick from the list.
 *
 * Both the portfolio handoff and the Stock Detail CTA arrive with a symbol
 * already decided, so there is nobody to choose from a dropdown. The real name,
 * exchange and currency arrive with the price a moment later; this is the shape
 * the card renders from until they do.
 */
function plannerSearchResult(symbol: string, type: 'stock' | 'etf'): SymbolSearchResult {
  return {
    symbol, name: symbol,
    assetType: type === 'etf' ? 'ETF' : 'Stock',
    exchange: null, status: 'active', currency: 'USD',
    marketOpen: null, marketClose: null, timezone: null, matchScore: null,
  };
}

/** One price box: a label, its explanation, the input, and any message about it. */
function PriceField({
  id, term, label, value, onChange, error, currency, align,
}: {
  id: string;
  term: 'planTarget' | 'planInvalidation' | 'planEntry';
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  currency: string;
  align?: 'start' | 'end';
}) {
  return (
    <div className="min-w-0">
      <label className="block min-w-0" htmlFor={id}>
        <span className={fieldLabel}>
          <span className="min-w-0 break-words">{label}</span>
          <InfoHint term={term} align={align} />
        </span>
        <input
          id={id} data-testid={id} className="form-input mt-1.5" inputMode="decimal" autoComplete="off"
          placeholder={`ราคาต่อหุ้น (${currency})`}
          value={value} onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
      </label>
      {error && <p id={`${id}-error`} role="alert" className="mt-1 break-words text-xs text-[var(--warning)]">{error}</p>}
    </div>
  );
}

/** One derived figure, with the glossary explanation attached to its label. */
function Figure({
  label, value, sub, term, termAlign, tone, testId,
}: {
  label: string;
  value: string;
  /** A second reading of the same figure — the percentage beside the money. */
  sub?: string;
  term: GlossaryTermId;
  termAlign?: 'start' | 'end';
  tone?: 'positive' | 'negative';
  testId: string;
}) {
  const toneClass = tone === 'positive'
    ? 'text-[var(--positive)]'
    : tone === 'negative' ? 'text-[var(--negative)]' : 'text-[var(--text)]';
  return (
    <div className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
      <dt className="flex min-w-0 items-center gap-1 text-xs text-[var(--text-muted)]">
        <span className="min-w-0 break-words">{label}</span>
        <InfoHint term={term} align={termAlign} />
      </dt>
      <dd data-testid={testId} className={`mt-1 break-words font-mono text-lg font-bold ${toneClass}`}>
        {value}
        {/* A real space, so the figure reads as one phrase when it is copied or spoken. */}
        {sub && <> <span className="break-words text-xs font-semibold opacity-80">{sub}</span></>}
      </dd>
    </div>
  );
}

/**
 * ผลตอบแทนจำลอง — the plan the reader already stated, restated as money.
 *
 * Every figure here comes from `evaluateStockPlan`, the module ดูรายละเอียด has
 * always sized positions with. There is no second formula in this file: the
 * percentages ARE the module's risk and reward per share as a share of the entry
 * price, and the ratio is its own `rewardToRisk` — so the money, the percentages
 * and the Risk / Reward can never tell three different stories about one plan.
 *
 * Two honesties the section is built around:
 *
 *  - **Whole shares.** A budget that buys 2.8 shares buys 2, and every figure is
 *    quoted for the 2 the reader would actually own. เงินที่ใช้จริง is printed
 *    next to เงินลงทุน rather than hidden, because the difference between them is
 *    money that was never in the plan.
 *  - **Nothing is forced.** When the amount cannot be turned into a position —
 *    no entry price yet, or a budget short of one share — the figures are `—` and
 *    the module's own sentence says why. A placeholder is not a number.
 *
 * It writes nothing. There is no transaction, no position, no balance and no
 * saved field behind any of this.
 */
function PlanSimulation({
  currency, investment, entry, target, invalidation, evaluation,
}: {
  currency: string;
  investment: number | null;
  entry: number | null;
  target: number | null;
  invalidation: number | null;
  evaluation: StockPlanEvaluation;
}) {
  const { levels, position, issues } = evaluation;
  /* The first thing standing in the way, in the module's own words. */
  const blocked = position === null ? issues[0]?.message ?? null : null;
  const money = (value: number | null) => (
    value !== null && Number.isFinite(value) ? formatPlanMoney(value, currency) : '—'
  );

  return (
    <section className={card} aria-labelledby="stock-planner-simulation-heading" data-testid="stock-planner-simulation">
      <h2 id="stock-planner-simulation-heading" className={stepHeading}>ผลตอบแทนจำลอง</h2>
      <p className="mt-1 break-words text-xs leading-5 text-[var(--text-muted)]">
        คิดจากราคาเข้าที่คุณกรอก และซื้อเป็นจำนวนหุ้นเต็มจำนวน เงินส่วนที่ซื้อไม่ถึงหนึ่งหุ้นจึงไม่ถูกนำมาคำนวณ
      </p>

      <h3 className="mt-4 text-sm font-bold text-[var(--text)]">สรุปการลงทุนจำลอง</h3>
      <dl className="mt-3 grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3" data-testid="stock-planner-simulation-summary">
        <SimulationStat label="เงินลงทุน" value={money(investment)} testId="stock-planner-sim-investment" />
        <SimulationStat label="ราคาเข้า" value={money(entry)} testId="stock-planner-sim-entry" />
        <SimulationStat
          label="ซื้อได้"
          value={position === null ? '—' : formatPlanShares(position.shares)}
          testId="stock-planner-sim-shares"
        />
        <SimulationStat
          label="เงินที่ใช้จริง"
          value={position === null ? '—' : formatPlanMoney(position.cost, currency)}
          testId="stock-planner-sim-cost"
        />
        <SimulationStat label="เป้าหมาย" value={money(target)} testId="stock-planner-sim-target" />
        <SimulationStat label="จุดผิดแผน" value={money(invalidation)} testId="stock-planner-sim-invalidation" />
      </dl>

      <h3 className="mt-6 text-sm font-bold text-[var(--text)]">ผลลัพธ์จำลอง</h3>
      <dl className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
        <Figure
          label="กำไรหากถึงเป้า" term="planRewardPercent" tone="positive" testId="stock-planner-sim-profit"
          value={position === null ? '—' : `+${formatPlanMoney(position.profitAtTarget, currency)}`}
          sub={position === null || levels === null ? undefined : `+${formatPlanPercent(levels.rewardPercent)}`}
        />
        <Figure
          label="ขาดทุนหากผิดแผน" term="planRiskPercent" tone="negative" testId="stock-planner-sim-loss"
          value={position === null ? '—' : formatPlanMoney(position.lossAtStop, currency)}
          sub={position === null || levels === null ? undefined : `-${formatPlanPercent(levels.riskPercent)}`}
        />
        <Figure
          label="Risk / Reward" term="planRiskReward" termAlign="end" testId="stock-planner-sim-reward-risk"
          value={levels === null ? '—' : formatRiskRewardRatio(levels.rewardToRisk)}
        />
      </dl>

      {/*
        THE PLAN'S STATUS, and strictly not its prospects.
        
        It reads the ratio directly above it and says nothing the three figures
        do not already contain — which is the point: a reader who cannot parse
        "1 : 2.4" gets the same fact in words, at the same moment, from the same
        `evaluateStockPlan` result.
        
        It is a status rather than a grade because a grade would be a verdict.
        A 1:3 plan on a stock in freefall is 🟢 here, and that is correct: the
        ratio is a fact about three prices the reader chose, and nothing in this
        tool has ever looked at a chart. `stockPlanStatus` is ⚪ until all three
        are stated, so an unfinished form is never told its plan is a bad one.
      */}
      <StatusRow
        name="สถานะแผน"
        level={stockPlanStatus(levels)}
        label={STOCK_PLAN_STATUS_LABEL[stockPlanStatus(levels)]}
        /*
          A dot, for the same reason the paragraph above gives: this row reads a
          ratio between three prices the reader typed and has never looked at a
          chart. A rising arrow on a 1:3 plan would say the stock is going up,
          which is precisely the verdict this row refuses to give.
        */
        mark="dot"
        className="mt-3"
      />

      {blocked && (
        <p data-testid="stock-planner-sim-blocked" role="status" className="mt-3 min-w-0 break-words text-xs text-[var(--warning)]">
          {blocked}
        </p>
      )}

      <p data-testid="stock-planner-sim-note" className="mt-4 flex min-w-0 gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs leading-5 text-[var(--text-muted)]">
        <TriangleAlert aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
        <span className="min-w-0 break-words">
          ผลลัพธ์เป็นการจำลองจากราคาในแผน ไม่ใช่การรับประกันผลตอบแทน และไม่ได้สร้างรายการซื้อขายในพอร์ตของคุณ
        </span>
      </p>
    </section>
  );
}

/** One line of the simulation summary: a label, and the figure it names. */
function SimulationStat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
      <dt className="min-w-0 break-words text-[11px] leading-4 text-[var(--text-muted)]">{label}</dt>
      <dd data-testid={testId} className="mt-1 break-words font-mono text-sm font-semibold text-[var(--text)]">{value}</dd>
    </div>
  );
}

export default StockPlannerWorkspace;

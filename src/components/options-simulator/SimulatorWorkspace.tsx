'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, FolderOpen, LoaderCircle, Minus, Pencil, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import Header from '@/src/components/layout/Header';
import { LockedNotice } from '@/src/components/subscription/EntitlementGate';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { LockedFeatureButton } from '@/src/components/subscription/LockedFeatureButton';
import { Button } from '@/src/components/ui/Button';
import { Input } from '@/src/components/ui/Input';
import { Modal } from '@/src/components/ui/Modal';
import { Tabs } from '@/src/components/ui/Tabs';
import { useToast } from '@/src/components/ui/Toast';
import { fetchFxRate } from '@/src/lib/market-data/fx/client';
import type { FxQuote } from '@/src/lib/market-data/fx/types';
import { gatedOptionsChainSchema, normalizeGatedOptionsChain, type OptionsChain } from '@/src/lib/market-data/options/contracts';
import { findChainContract, importOptionContract, providerContractGaps } from '@/src/lib/options-simulator/contract-import';
import { clearDraft, DRAFT_CHANGED_EVENT, DRAFT_STORAGE_KEY, sendDraft } from '@/src/lib/options-simulator/draft';
import { fetchLatestQuote } from '@/src/lib/options-simulator/latest-quote';
import { bringToToday, contractLife, marketClock, positionLife, withLatestPrice, type MarketClock } from '@/src/lib/options-simulator/reopen';
import { heldOptionContext, type HeldOption } from '@/src/lib/options-simulator/held-options';
import { applyPortfolioOptionHandoff } from '@/src/lib/options-simulator/portfolio-handoff';
import { hasToolHandoff, parseOptionToolHandoff } from '@/src/lib/tools/handoff';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { detectStrategy } from '@/src/lib/options-simulator/portfolio-inputs';
import type { MonteCarloDisplayResult, WhatIfDecomposition } from '@/src/lib/options-simulator/compute-dto';
import type { CallPutScenarioScore } from '@/src/lib/options-simulator/scenario-score';
import type { DataStatus, MonteCarloResult, OptionLeg, ScenarioInput, SimulationType, SimulationWorkspace, WhatIfResult } from '@/src/lib/options-simulator/types';
import { isMonteCarloDisplayResult, isWhatIfResult, normalizeStoredMonteCarloResult, normalizeStoredWhatIfResult } from '@/src/lib/options-simulator/stored-result-contract';
import { calculationValidationMessages, prepareMonteCarloCalculationInput, prepareWhatIfCalculationInput } from '@/src/lib/options-simulator/validation';
import { CompareContracts } from './CompareContracts';
import { HeldOptions } from './HeldOptions';
import { ContractPicker, dataStatusLabels, type PickedAsset, type PickedQuote } from './ContractPicker';
import { presentError } from './error-presentation';
import { runExclusiveSave, type SaveFeedbackStatus } from './save-feedback';
import { MetricDisclosure } from './MetricDisclosure';
import { Choice, Field, FieldLabel, GreekInput, Numeric, PercentInput, PremiumInput, select } from './SimulatorFields';
import { chip, chipOff, chipOn, Fold, outlineButton, panel, primaryButton, RangeSlider } from './SimulatorParts';
import { driftModeHelp, MonteCarloResults, PayoffChart, WhatIfAnswer, WhatIfDetails } from './SimulatorResults';
import { acceptTargetDate, addCalendarDays, aggregatePortfolioSensitivity, BASIC_PATH_OPTIONS, calendarDaysBetween, clampTargetDate, displayValidationMessage, engineVolatilityToPercent, formatResultMoney, formatTimestamp, isBasicPathOption, percentVolatilityToEngine, targetDateBounds, targetDateError, todayCalendarDate, validationMessageParts, validationPathUnit, type ResultCurrency } from './simulator-ux';

type Saved = SimulationWorkspace & { id: string; createdAt: string; updatedAt: string; version: number };
function recordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function calculationPayloadData(payload: unknown): unknown {
  return recordValue(payload) ? payload.data : null;
}

function calculationPayloadMessage(payload: unknown, fallback: string): string {
  const error = recordValue(payload) && recordValue(payload.error) ? payload.error : null;
  return error && typeof error.message === 'string' ? error.message : fallback;
}

function retryAfterSeconds(payload: unknown): number {
  const error = recordValue(payload) && recordValue(payload.error) ? payload.error : null;
  return error && typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0 ? Math.min(60, error.retryAfterSeconds) : DEFAULT_RETRY_SECONDS;
}

function calculationPayloadIssues(payload: unknown): string[] {
  const error = recordValue(payload) && recordValue(payload.error) ? payload.error : null;
  return error && Array.isArray(error.issues) ? error.issues.filter((issue): issue is string => typeof issue === 'string') : [];
}

function isWhatIfDecomposition(value: unknown): value is WhatIfDecomposition {
  return recordValue(value) && ['priceImpact', 'timeImpact', 'ivImpact'].every((key) => finiteValue(value[key]));
}

function isCallPutScenarioScore(value: unknown): value is CallPutScenarioScore {
  if (!recordValue(value) || (value.status !== 'available' && value.status !== 'unavailable')) return false;
  if (value.status === 'unavailable') return typeof value.reason === 'string';
  return Array.isArray(value.strategies) && recordValue(value.pathSet) && recordValue(value.assumptions);
}

function monteCarloSnapshot(result: MonteCarloDisplayResult): MonteCarloResult {
  const snapshot = { ...result };
  delete snapshot.validPaths;
  delete snapshot.discardedPaths;
  delete snapshot.terminalPriceHistogram;
  return snapshot;
}

/*
  Three questions, in the order a reader asks them: what do I make at this price,
  how likely is that, and where do the numbers come from. The contract form is not
  one of them; it opens over the views and hands back to the one it came from.
*/
type View = 'What-If Analysis' | 'Monte Carlo Simulation' | 'Details' | 'Inputs';
const tabLabels: Record<Exclude<View, 'Inputs'>, string> = { 'What-If Analysis': 'ลองราคา', 'Monte Carlo Simulation': 'โอกาส', Details: 'รายละเอียด' };
const viewKeys = Object.keys(tabLabels) as Array<Exclude<View, 'Inputs'>>;
/** Long enough that dragging a slider asks once, short enough to feel immediate. */
const AUTO_CALCULATE_DELAY_MS = 300;
/** How long to wait when the server says calculations are arriving too fast but not for how long. */
const DEFAULT_RETRY_SECONDS = 5;
const REMEMBERED_RESULTS = 60;

const simulationTypeLabels: Record<string, string> = { 'what-if': 'ทดลองสถานการณ์', 'monte-carlo': 'จำลองความเป็นไปได้' };
/* Display names for the engine's stress-scenario ids; the ids themselves never change. */
/*
  Printed wherever a calendar value is still the undated seed. Both simulator
  routes are prerendered, so the first paint has no calendar day yet; a fixed
  dash keeps that one frame stable instead of showing a build-time date.
*/
const UNDATED_TEXT = '—';

const day = (offset = 0) => addCalendarDays(todayCalendarDate(), offset);
/** How long a reopened simulation waits for the latest share price before showing the saved one. */
const PRICE_TIMEOUT_MS = 8_000;
/** What a reopened simulation was saved with, and whether a newer share price has replaced it. */
interface Reopened { price: number | null; at: string | null; volatility: Record<string, number>; state: 'loading' | 'latest' | 'failed' }
const uid = () => crypto.randomUUID();

function focusFirstValidationField(messages: string[]) {
  const path = validationMessageParts(messages[0] ?? '').path;
  if (!path) return;
  window.requestAnimationFrame(() => {
    const field = [...document.querySelectorAll<HTMLElement>('[data-validation-path]')]
      .find((element) => element.dataset.validationPath === path);
    field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    field?.focus({ preventScroll: true });
  });
}

function newLeg(): OptionLeg {
  return { id: uid(), kind: 'call', side: 'buy', quantity: 1, strike: 0, expiration: day(30), entryPremium: 0,
    impliedVolatility: 0, multiplier: 100, fees: 0, style: 'european' };
}
function newScenario(): ScenarioInput {
  return { id: uid(), name: 'Base', targetPrice: 0, valuationDate: day(1), volatilityShift: 0, rate: 0, dividendYield: 0 };
}

/** Days are counted from today in New York, never from the day the simulation was saved. */
function expiryText(expiration: string, clock: MarketClock): string {
  const life = contractLife(expiration, clock);
  if (life === 'expired') return `หมดอายุแล้วเมื่อ ${formatThaiDateOnly(expiration)}`;
  if (life === 'last-day') return `หมดอายุวันนี้ ${formatThaiDateOnly(expiration)}`;
  return `หมดอายุ ${formatThaiDateOnly(expiration)} · อีก ${calendarDaysBetween(clock.today, expiration)} วัน`;
}

function optionQuoteValue(value: number | null | undefined): string {
  return value === null || value === undefined ? 'ไม่มีข้อมูล' : `$${value.toFixed(2)}`;
}

/** The settings a Monte Carlo run uses: the workspace's own, ended on the target date. */
function monteCarloRunSettings(workspace: SimulationWorkspace) {
  const targetDte = Math.max(1, calendarDaysBetween(workspace.valuationDate, workspace.scenarios[0]?.valuationDate ?? ''));
  return { ...workspace.monteCarlo, horizonDays: targetDte, steps: Math.min(workspace.monteCarlo.steps, targetDte) };
}
/*
  A fingerprint of exactly what a calculation would send. A result is current
  while the fingerprint it was made from still matches, which no edit path has to
  remember to flag. `null` means the inputs cannot be calculated yet.
*/
function whatIfFingerprint(scoped: SimulationWorkspace): { key: string | null; issues: string[] } {
  const issues = calculationValidationMessages(scoped);
  if (issues.length > 0) return { key: null, issues };
  const prepared = prepareWhatIfCalculationInput(scoped);
  return prepared.success ? { key: JSON.stringify(prepared.data), issues: [] } : { key: null, issues: prepared.issues };
}
function monteCarloFingerprint(scoped: SimulationWorkspace, workspace: SimulationWorkspace): string | null {
  if (calculationValidationMessages(scoped).length > 0) return null;
  const prepared = prepareMonteCarloCalculationInput(scoped, workspace, monteCarloRunSettings(workspace));
  return prepared.success ? JSON.stringify(prepared.data) : null;
}
const hasChosenContract = (workspace: SimulationWorkspace) => Boolean(workspace.symbol) && workspace.legs.every((leg) => leg.strike > 0 && Boolean(leg.expiration));
/** The two numbers a real contract can still arrive without. */
const missingContractNumbers = (workspace: SimulationWorkspace) => providerContractGaps({ legs: workspace.legs.map((leg) => ({ ...leg, contractSymbol: leg.contractSymbol || leg.id })) });
const roundPrice = (value: number) => Math.round(value * 100) / 100;

/*
  `/tools/what-if` and `/tools/monte-carlo` are statically prerendered, so whatever
  the first render returns is frozen into build-time HTML that every later visit
  hydrates against. `new Date()` here would bake the build day into the date
  inputs and the "วันหมดอายุ … DTE …" line — the exact text mismatch that raised
  React #418 on every day after a deploy — and `crypto.randomUUID()` would bake in
  a leg id no client workspace owns, leaving the contract selector pointing at a
  contract that is not there. The seed is therefore a pure constant, and the
  current market day is applied by `withCalendarDates` from a mount effect.
*/
const SEED_LEG_ID = 'leg-1';
const SEED_SCENARIO_ID = 'scenario-1';
function seedLeg(): OptionLeg {
  return { id: SEED_LEG_ID, kind: 'call', side: 'buy', quantity: 1, strike: 0, expiration: '', entryPremium: 0,
    impliedVolatility: 0, multiplier: 100, fees: 0, style: 'european' };
}
function seedScenario(): ScenarioInput {
  return { id: SEED_SCENARIO_ID, name: 'Base', targetPrice: 0, valuationDate: '', volatilityShift: 0, rate: 0, dividendYield: 0 };
}
export function seedWorkspace(type: SimulationType): SimulationWorkspace {
  return { name: 'Options Simulation ใหม่', description: '', symbol: '', companyName: '', exchange: null, currency: 'USD',
    simulationType: type, strategyType: 'Custom Multi-Leg', underlyingPrice: null, stockQuantity: 0, cashPosition: 0,
    entryDate: '', valuationDate: '', legs: [seedLeg()], scenarios: [seedScenario()],
    monteCarlo: { paths: 10_000, seed: 42, horizonDays: 30, steps: 30, drift: 0, volatility: 0.2, rate: 0, dividendYield: 0 },
    dataSource: null, dataTimestamp: null, dataStatus: 'unavailable', resultSnapshot: null, methodologyVersion: 'options-simulator-v1' };
}
/** Fills only the seed's still-undated fields, so a restored draft keeps its own dates. */
export function withCalendarDates(workspace: SimulationWorkspace, today: string): SimulationWorkspace {
  return {
    ...workspace,
    entryDate: workspace.entryDate || today,
    valuationDate: workspace.valuationDate || today,
    legs: workspace.legs.map((leg) => leg.expiration ? leg : { ...leg, expiration: addCalendarDays(today, 30) }),
    scenarios: workspace.scenarios.map((scenario) => scenario.valuationDate
      ? scenario
      : { ...scenario, valuationDate: addCalendarDays(today, 1) }),
  };
}
function fresh(type: SimulationType): SimulationWorkspace {
  return withCalendarDates(seedWorkspace(type), day());
}
/*
  The one funnel every restored workspace goes through: a saved simulation, a
  localStorage draft and the "ทำสำเนา" button all land here.

  The Target Date is clamped rather than trusted. A simulation saved before its
  contract rolled — or one whose expiration was edited and saved — can carry a
  target date past expiration, and the calculation schema now refuses that. Left
  alone it would open into a workspace that cannot be calculated; clamped, it
  opens on the last valid day with the field already inside its window.
*/
function normalizeUiWorkspace(value: SimulationWorkspace, today = ''): SimulationWorkspace {
  const defaultMonteCarlo = seedWorkspace(value.simulationType ?? 'what-if').monteCarlo;
  const legacyMonteCarlo = value.monteCarlo ?? defaultMonteCarlo;
  const rawScenarios = value.scenarios?.length ? value.scenarios : [newScenario()];
  const earliestExpiration = (value.legs ?? []).map((leg) => leg.expiration).filter(Boolean).sort()[0] ?? '';
  const scenarios = earliestExpiration && value.valuationDate
    ? rawScenarios.map((scenario, index) => index === 0
      ? { ...scenario, valuationDate: clampTargetDate(scenario.valuationDate, value.valuationDate, earliestExpiration, today) }
      : scenario)
    : rawScenarios;
  return {
    ...value,
    stockQuantity: Number.isFinite(value.stockQuantity) ? value.stockQuantity : 0,
    cashPosition: Number.isFinite(value.cashPosition) ? value.cashPosition : 0,
    legs: (value.legs?.length ? value.legs : [newLeg()]).map((leg) => ({ ...leg, fees: Number.isFinite(leg.fees) ? leg.fees : 0, style: leg.style ?? 'european' })),
    scenarios: scenarios.map((scenario) => ({
      ...scenario,
      volatilityShift: Number.isFinite(scenario.volatilityShift) ? scenario.volatilityShift : 0,
      rate: Number.isFinite(scenario.rate) ? scenario.rate : 0,
      dividendYield: Number.isFinite(scenario.dividendYield) ? scenario.dividendYield : 0,
    })),
    monteCarlo: { ...defaultMonteCarlo, ...legacyMonteCarlo, paths: isBasicPathOption(legacyMonteCarlo.paths) ? legacyMonteCarlo.paths : 10_000 },
  };
}

function legSensitivity(leg: OptionLeg) {
  const delta = typeof leg.delta === 'number' && Number.isFinite(leg.delta) ? leg.delta : null;
  const theta = typeof leg.theta === 'number' && Number.isFinite(leg.theta) ? leg.theta : null;
  return {
    delta,
    theta,
    deltaSource: delta === null ? 'model' : leg.deltaSource ?? 'manual',
    thetaSource: theta === null ? 'model' : leg.thetaSource ?? 'manual',
  } as const;
}

function aggregateSensitivity(workspace: SimulationWorkspace) {
  return aggregatePortfolioSensitivity(workspace.legs.map((leg) => {
    const sensitivity = legSensitivity(leg);
    return {
      side: leg.side,
      quantity: leg.quantity,
      multiplier: leg.multiplier,
      delta: sensitivity.delta,
      theta: sensitivity.theta,
    };
  }));
}

/** The draft this browser kept, or null when there is none it can calculate. */
function readStoredDraft(today: string): SimulationWorkspace | null {
  try {
    const draft = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!draft) return null;
    const parsed = bringToToday(withCalendarDates(normalizeUiWorkspace(JSON.parse(draft) as SimulationWorkspace, today), today), today);
    return calculationValidationMessages(parsed).length ? null : parsed;
  } catch { return null; /* invalid drafts are ignored */ }
}

export default function SimulatorWorkspace({ initialType }: { initialType: SimulationType }) {
  const { addToast } = useToast();
  const { can } = useEntitlement();
  const whatIfEntitled = can('simulator.what_if');
  const monteCarloEntitled = can('simulator.monte_carlo');
  const [workspace, setWorkspace] = useState(() => seedWorkspace(initialType));
  const homeView: View = initialType === 'monte-carlo' ? 'Monte Carlo Simulation' : 'What-If Analysis';
  const [tab, setTab] = useState<View>(homeView);
  const [returnView, setReturnView] = useState<View>(homeView);
  const [picking, setPicking] = useState(false);
  /** False until the mount effects have applied whatever the reader arrived with. */
  const [ready, setReady] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [valuation, setValuation] = useState<WhatIfResult | null>(null);
  const [whatIfDecomposition, setWhatIfDecomposition] = useState<WhatIfDecomposition | null>(null);
  const [mc, setMc] = useState<MonteCarloDisplayResult | null>(null);
  const [callPutScore, setCallPutScore] = useState<CallPutScenarioScore | null>(null);
  const [running, setRunning] = useState(false);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [savedState, setSavedState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [savedQuery, setSavedQuery] = useState('');
  const [saveStatus, setSaveStatus] = useState<SaveFeedbackStatus | 'Offline draft'>('Unsaved');
  const [savingMode, setSavingMode] = useState<'save' | 'copy' | null>(null);
  const [selectedLegId, setSelectedLegId] = useState('portfolio');
  const [whatIfResultKey, setWhatIfResultKey] = useState<string | null>(null);
  const [monteCarloResultKey, setMonteCarloResultKey] = useState<string | null>(null);
  const [resultCurrency, setResultCurrency] = useState<ResultCurrency>('USD');
  const [fxQuote, setFxQuote] = useState<FxQuote | null>(null);
  const [fxState, setFxState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  /*
    The market's calendar day, empty until the mount effect supplies it.
    Both simulator routes are prerendered, so reading a clock during render would
    freeze the build date into the markup and mismatch on hydration; the empty
    string is the "no day yet" signal every date helper here already accepts.
  */
  const [clock, setClock] = useState<MarketClock>({ today: '', closed: false });
  const { today } = clock;
  const [reopened, setReopened] = useState<Reopened | null>(null);
  const priceRequest = useRef<AbortController | null>(null);
  const calculationController = useRef<AbortController | null>(null);
  const calculationRunId = useRef(0);
  const resultsRef = useRef<HTMLDivElement>(null);
  const saveInFlight = useRef(false);
  const lastSaveMode = useRef<'save' | 'copy'>('save');
  const hydrated = useRef(false);
  const contractImportHandled = useRef(false);
  const pendingSavedScoreRefresh = useRef<string | null>(null);
  const requestedSavedId = useRef<string | null>(null);
  /** Results already received, so going back to a number does not ask for it again. */
  const whatIfResults = useRef(new Map<string, { valuation: WhatIfResult; decomposition: WhatIfDecomposition }>());
  const [retryAt, setRetryAt] = useState(0);
  const analyzeLatest = useRef<(automatic?: boolean) => void>(() => undefined);
  /** The draft as the account last had it from this page. */
  const draftOnAccount = useRef<string | null>(null);
  const adoptDraftLatest = useRef<() => void>(() => undefined);
  const openSavedLatest = useRef<(item: Saved, asked?: boolean) => void>(() => undefined);
  const analysisWorkspaceValue = useMemo(() => (
    selectedLegId === 'portfolio' || !workspace.legs.some((leg) => leg.id === selectedLegId)
      ? workspace
      : { ...workspace, legs: workspace.legs.filter((leg) => leg.id === selectedLegId) }
  ), [selectedLegId, workspace]);

  const cancelCalculation = useCallback(() => {
    calculationRunId.current += 1;
    calculationController.current?.abort();
    calculationController.current = null;
    setRunning(false);
  }, []);
  const change = useCallback((patch: Partial<SimulationWorkspace>) => {
    if (calculationController.current) cancelCalculation();
    setWorkspace((current) => ({ ...current, ...patch }));
    setValidationErrors([]);
    setOperationError(null);
    setSaveStatus('Unsaved');
  }, [cancelCalculation]);
  const forgetReopened = useCallback(() => {
    priceRequest.current?.abort();
    priceRequest.current = null;
    setReopened(null);
  }, []);
  /** What the page itself fills in is not the reader's edit, so an untouched draft stays untouched. */
  const settleWorkspace = useCallback((update: (current: SimulationWorkspace) => SimulationWorkspace) => {
    setWorkspace((current) => {
      const next = update(current);
      if (JSON.stringify(current) === draftOnAccount.current) draftOnAccount.current = JSON.stringify(next);
      return next;
    });
  }, []);
  /** Replaces the share price a simulation was kept with by the latest one, or says it could not. */
  const refreshPrice = useCallback((kept: SimulationWorkspace) => {
    priceRequest.current?.abort();
    const controller = new AbortController();
    priceRequest.current = controller;
    const before = { price: kept.underlyingPrice, at: kept.dataTimestamp ?? kept.updatedAt ?? null, volatility: Object.fromEntries(kept.legs.map((leg) => [leg.id, leg.impliedVolatility])) };
    setReopened({ ...before, state: 'loading' });
    const timer = window.setTimeout(() => controller.abort(), PRICE_TIMEOUT_MS);
    void fetchLatestQuote(kept.symbol, controller.signal).catch(() => null).then((quote) => {
      window.clearTimeout(timer);
      // Another simulation, or a price typed by the reader, has taken over since.
      if (priceRequest.current !== controller) return;
      priceRequest.current = null;
      if (quote?.price) settleWorkspace((current) => withLatestPrice(current, quote));
      setReopened({ ...before, state: quote?.price ? 'latest' : 'failed' });
    });
  }, [settleWorkspace]);
  const clearResults = useCallback(() => {
    cancelCalculation();
    forgetReopened();
    setValuation(null); setWhatIfDecomposition(null); setMc(null); setCallPutScore(null);
    setWhatIfResultKey(null); setMonteCarloResultKey(null);
    setValidationErrors([]); setOperationError(null);
  }, [cancelCalculation, forgetReopened]);
  const loadSaved = useCallback(async () => {
    if (!whatIfEntitled) {
      setSaved([]);
      setSavedState('ready');
      return;
    }
    setSavedState('loading');
    try {
      const response = await fetch('/api/option-simulations?page=1&pageSize=50');
      if (response.status === 401) { setSaved([]); setSavedState('ready'); return; }
      if (!response.ok) throw new Error();
      const payload = await response.json() as { data: { items: Saved[] } }; setSaved(payload.data.items); setSavedState('ready');
    } catch { setSavedState('error'); }
  }, [whatIfEntitled]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadSaved(), 0);
    return () => window.clearTimeout(timer);
  }, [loadSaved]);
  useEffect(() => {
    let active = true;
    void fetchFxRate().then((result) => {
      if (!active) return;
      setFxQuote(result.quote);
      setFxState(result.quote ? 'ready' : 'unavailable');
    }).catch(() => {
      if (!active) return;
      setFxQuote(null);
      setFxState('unavailable');
      setResultCurrency('USD');
    });
    return () => { active = false; };
  }, []);
  /*
    Everything the prerendered seed could not know is applied here, once hydration
    has committed: the market's calendar day first, then whatever draft they
    left behind. Reading either during render would put a build-time value back
    into the markup and mismatch again. `withCalendarDates` fills only still-empty
    fields, so a restored draft always keeps the dates it was saved with.
  */
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = marketClock();
      const { today } = now;
      setClock(now);
      const search = window.location.search;
      /*
        A handoff always wins over the saved draft. Somebody who tapped
        "จำลองสถานการณ์" on a position asked for THAT contract; restoring the
        workspace they left behind last week would answer a different question
        under the position's own name.
      */
      const params = new URLSearchParams(search);
      const importing = params.has('contract') || params.has('saved') || hasToolHandoff(search);
      requestedSavedId.current = params.get('saved');
      const restored = importing ? null : readStoredDraft(today);
      if (restored) draftOnAccount.current = JSON.stringify(restored);
      /*
        The portfolio handoff, applied here and not over the network.

        Every field it needs — strike, expiry, side, contracts, the reader's own
        average premium, the IV and mark the quote pipeline already resolved — is
        on the position summary the portfolio computed, so there is nothing to
        fetch and nothing to wait for. `parseOptionToolHandoff` re-validates all
        of it and returns null on anything malformed, and a null simply leaves
        the reader in the empty workspace they would have got by opening the tool
        directly. It cannot unlock anything: the compute routes decide
        entitlement, and these parameters only fill inputs.
      */
      const handoff = parseOptionToolHandoff(new URLSearchParams(search));
      setWorkspace((current) => {
        const base = withCalendarDates(restored ?? current, today);
        if (!handoff) return base;
        const prefilled = applyPortfolioOptionHandoff(base, handoff, today);
        return prefilled ? normalizeUiWorkspace(prefilled, today) : base;
      });
      if (handoff) setSelectedLegId('portfolio');
      else if (restored && positionLife(restored.legs, now) === 'open') refreshPrice(restored);
      hydrated.current = true;
      // The chain import and a saved simulation finish loading before the page settles.
      if (!params.has('contract') && !params.has('saved')) setReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshPrice]);
  /* An installed app stays open for days: read the clock again whenever it is looked at. */
  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      const now = marketClock();
      setClock((current) => !current.today || (current.today === now.today && current.closed === now.closed) ? current : now);
    };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  /*
    Whatever brought an old date here (a page left open overnight, an expired leg
    removed from a saved position), the screen counts from today with today's
    price. The form is left alone while its dates are being typed.
  */
  useEffect(() => {
    if (!ready || picking || tab === 'Inputs' || !workspace.symbol) return;
    const current = bringToToday(workspace, today);
    if (current === workspace) return;
    const timer = window.setTimeout(() => {
      settleWorkspace((latest) => bringToToday(latest, today));
      refreshPrice(workspace);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [picking, ready, refreshPrice, settleWorkspace, tab, today, workspace]);
  useEffect(() => {
    if (contractImportHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    const symbol = params.get('symbol');
    const expiration = params.get('expiration');
    const contractSymbol = params.get('contract');
    const acceptedPrice = Number(params.get('underlyingPrice'));
    const acceptedAsOf = params.get('underlyingAsOf');
    const acceptedMode = params.get('underlyingMode');
    const hasAcceptedPrice = Number.isFinite(acceptedPrice) && acceptedPrice > 0;
    const acceptedStatus: DataStatus | null = acceptedMode === 'REAL-TIME' ? 'live'
      : acceptedMode === 'STALE' || acceptedMode === 'CACHED' ? 'stale'
        : acceptedMode === 'DELAYED' || acceptedMode === 'END-OF-DAY' ? 'delayed'
          : null;
    if (!symbol || !expiration || !contractSymbol) {
      if (contractSymbol) queueMicrotask(() => setReady(true));
      return;
    }
    contractImportHandled.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const query = new URLSearchParams({ symbol, expiration });
        const response = await fetch(`/api/market/options/chain?${query.toString()}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
        const payload = await response.json() as { data: unknown; error?: { code?: string } };
        if (!response.ok) throw new Error(`นำเข้าสัญญาไม่ได้ (${payload.error?.code ?? response.status})`);
        const parsed = gatedOptionsChainSchema.safeParse(payload.data);
        if (!parsed.success) throw new Error('Options chain response ไม่ผ่าน schema validation');
        const chain = normalizeGatedOptionsChain(parsed.data);
        /*
          Both failure modes are decided here, from the snapshot alone. Reading a
          flag that `setWorkspace`'s updater assigns would report every import as
          failed: React applies the updater after this line runs, so the error
          banner replaced the success toast and the reader never landed on the
          inputs step. Once the identity resolves and the snapshot predates the
          expiration, `importOptionContract` cannot return null.
        */
        const contract = findChainContract(chain, contractSymbol);
        if (!contract) throw new Error('ไม่พบ contract identity ที่เลือกใน chain snapshot นี้');
        if (todayCalendarDate(new Date(chain.asOf)) >= contract.expiration) throw new Error('สัญญาที่เลือกหมดอายุแล้วใน chain snapshot นี้');
        setWorkspace((current) => {
          const next = importOptionContract(current, chain, contractSymbol);
          if (!next) return current;
          const canonicalUnderlying = hasAcceptedPrice && acceptedStatus ? {
            ...next,
            underlyingPrice: acceptedPrice,
            dataTimestamp: acceptedAsOf && Number.isFinite(Date.parse(acceptedAsOf)) ? acceptedAsOf : next.dataTimestamp,
            dataStatus: acceptedStatus,
            scenarios: next.scenarios.map((scenario, index) => index === 0
              ? { ...scenario, targetPrice: acceptedPrice }
              : scenario),
          } : next;
          return normalizeUiWorkspace(canonicalUnderlying);
        });
        setSelectedLegId('portfolio');
        clearResults();
        setSaveStatus('Unsaved');
        addToast({ title: 'นำเข้าสัญญาจริงแล้ว', message: contractSymbol, type: 'success' });
      } catch (cause) {
        if (controller.signal.aborted) return;
        setOperationError(presentError(cause).message);
      } finally {
        if (!controller.signal.aborted) setReady(true);
      }
    })();
    return () => controller.abort();
  }, [addToast, clearResults]);
  useEffect(() => {
    if (!requestedSavedId.current || savedState === 'loading') return;
    const timer = window.setTimeout(() => {
      const item = saved.find((candidate) => candidate.id === requestedSavedId.current);
      requestedSavedId.current = null;
      if (item) openSavedLatest.current(item, false);
      setReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [saved, savedState]);
  useEffect(() => {
    if (!hydrated.current || saveStatus !== 'Unsaved' || !workspace.symbol) return;
    const timer = setTimeout(() => {
      const draft = JSON.stringify(workspace);
      /*
        A draft only restored, not changed, must not replace a newer one from
        another device, and keeps the price and day it was really left with.
      */
      if (draft !== draftOnAccount.current) { localStorage.setItem(DRAFT_STORAGE_KEY, draft); draftOnAccount.current = draft; sendDraft(workspace); }
      if (!navigator.onLine) setSaveStatus('Offline draft');
    }, 800);
    return () => clearTimeout(timer);
  }, [workspace, saveStatus]);
  /** Another device's draft takes over here only while nothing on this screen would be lost. */
  adoptDraftLatest.current = () => {
    const untouched = !workspace.symbol || JSON.stringify(workspace) === draftOnAccount.current;
    if (!ready || !untouched || picking) return;
    const now = marketClock();
    const restored = readStoredDraft(now.today);
    if (!restored) return;
    draftOnAccount.current = JSON.stringify(restored);
    clearResults();
    setClock(now);
    setWorkspace(restored);
    if (positionLife(restored.legs, now) === 'open') refreshPrice(restored);
    setSelectedLegId('portfolio'); setSaveStatus('Unsaved');
  };
  useEffect(() => {
    const adopt = () => adoptDraftLatest.current();
    window.addEventListener(DRAFT_CHANGED_EVENT, adopt);
    return () => window.removeEventListener(DRAFT_CHANGED_EVENT, adopt);
  }, []);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (workspace.symbol && saveStatus !== 'Saved') event.preventDefault(); };
    window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard);
  }, [saveStatus, workspace.symbol]);
  useEffect(() => () => { calculationController.current?.abort(); priceRequest.current?.abort(); priceRequest.current = null; }, []);
  useEffect(() => {
    if (whatIfEntitled && monteCarloEntitled) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!whatIfEntitled) {
        setValuation(null);
        setWhatIfDecomposition(null);
      }
      if (!monteCarloEntitled) {
        setMc(null);
        setCallPutScore(null);
      }
    });
    return () => { cancelled = true; };
  }, [monteCarloEntitled, whatIfEntitled]);
  function pickContract({ asset, chain, contractSymbol, side }: { asset: PickedAsset; chain: OptionsChain; contractSymbol: string; side: OptionLeg['side'] }) {
    const blank = fresh(initialType);
    const next = importOptionContract({ ...blank, symbol: asset.symbol, companyName: asset.name, exchange: asset.exchange, legs: [{ ...newLeg(), side }] }, chain, contractSymbol);
    if (!next) { addToast({ title: 'สัญญานี้หมดอายุแล้ว เลือกสัญญาอื่น', type: 'error' }); return; }
    // The same stock keeps the scenario being tried, so contracts can be compared on it.
    const current = workspace.scenarios[0];
    const keepScenario = life === 'open' && workspace.symbol === asset.symbol && hasChosenContract(workspace) && current.targetPrice > 0;
    openContract(normalizeUiWorkspace(keepScenario ? { ...next, scenarios: next.scenarios.map((scenario, index) => index === 0
      ? { ...scenario, targetPrice: current.targetPrice, valuationDate: clampTargetDate(current.valuationDate, next.valuationDate, next.legs[0].expiration, today) }
      : scenario) } : next, today));
  }
  /** A contract the reader owns, at the cost they paid; today's chain only fills in the market side. */
  function pickHeld(held: HeldOption, chain: OptionsChain | null) {
    const next = applyPortfolioOptionHandoff(fresh(initialType), heldOptionContext(held, chain), today);
    if (!next) { addToast({ title: contractLife(held.expiration, clock) === 'last-day' ? 'สัญญานี้หมดอายุวันนี้ เลือกสัญญาอื่น' : 'สัญญานี้หมดอายุแล้ว เลือกสัญญาอื่น', type: 'error' }); return; }
    openContract(normalizeUiWorkspace(chain ? { ...next, dataTimestamp: chain.asOf, dataStatus: chain.status === 'live' ? 'live' : chain.status === 'stale' ? 'stale' : 'delayed' } : next, today));
  }
  function openContract(next: SimulationWorkspace) {
    clearResults();
    setWorkspace(next);
    setSelectedLegId('portfolio'); setSaveStatus('Unsaved'); setPicking(false);
    window.scrollTo?.({ top: 0 });
  }
  function enterManually(asset: PickedAsset, quote: PickedQuote | null) {
    if (workspace.symbol !== asset.symbol) {
      const blank = fresh(initialType);
      clearResults();
      setWorkspace({ ...blank, name: `${asset.symbol} ใหม่`, symbol: asset.symbol, companyName: asset.name, exchange: asset.exchange, currency: asset.currency ?? 'USD',
        underlyingPrice: quote?.price ?? null, scenarios: blank.scenarios.map((item) => ({ ...item, targetPrice: quote?.price ?? 0 })),
        dataSource: quote?.provider ?? null, dataTimestamp: quote?.asOf ?? null, dataStatus: quote?.status ?? 'unavailable' });
      setSelectedLegId('portfolio'); setSaveStatus('Unsaved');
    }
    openForm();
  }
  function openForm() {
    setPicking(false);
    if (tab !== 'Inputs') setReturnView(tab);
    setTab('Inputs');
    window.scrollTo?.({ top: 0 });
  }
  function closeForm() {
    if (!validate()) return;
    setTab(returnView);
    window.scrollTo?.({ top: 0 });
  }
  /** One way to begin again: the inputs, the results made from them and the draft all go together. */
  function startNew() {
    if (workspace.symbol && saveStatus !== 'Saved' && !confirm('ข้อมูลที่ยังไม่ได้บันทึกจะหายไป ต้องการทำต่อหรือไม่?')) return;
    clearResults();
    clearDraft();
    setWorkspace(fresh(initialType));
    setSelectedLegId('portfolio'); setSaveStatus('Unsaved'); setPicking(false); setSavedOpen(false); setTab(homeView);
    window.scrollTo?.({ top: 0 });
  }
  function legChange(index: number, patch: Partial<OptionLeg>) {
    const legs = workspace.legs.map((item, itemIndex) => itemIndex === index ? {
      ...item,
      ...patch,
      ...(item.inputMode === 'provider' ? { inputMode: 'custom' as const } : {}),
      ...('entryPremium' in patch ? { premiumSource: 'manual' as const } : {}),
    } : item);
    const changedLeg = legs[index];
    const syncsSelectedContract = (selectedLegId === 'portfolio' && index === 0) || workspace.legs[index]?.id === selectedLegId;
    const dte = Math.max(1, calendarDaysBetween(workspace.valuationDate, changedLeg.expiration));
    /*
      Pulling an expiration earlier can strand the Target Date past it. There is
      no reader deciding this one — they moved the expiration, not the target —
      so the stranded date is clamped back to the new window rather than refused.
    */
    const earliest = legs.map((leg) => leg.expiration).sort()[0] ?? changedLeg.expiration;
    const scenarios = patch.expiration
      ? workspace.scenarios.map((item, itemIndex) => itemIndex === 0
        ? { ...item, valuationDate: clampTargetDate(item.valuationDate, workspace.valuationDate, earliest, today) }
        : item)
      : workspace.scenarios;
    change({ legs, scenarios, strategyType: detectStrategy(legs, workspace.stockQuantity), monteCarlo: syncsSelectedContract ? {
      ...workspace.monteCarlo,
      volatility: patch.impliedVolatility ?? workspace.monteCarlo.volatility,
      horizonDays: patch.expiration ? dte : workspace.monteCarlo.horizonDays,
      steps: patch.expiration ? Math.min(366, dte) : workspace.monteCarlo.steps,
    } : workspace.monteCarlo });
  }
  /** Removing the nearest contract widens the window, and a target date never outlives the ones left. */
  function deleteLeg(index: number) {
    const legs = workspace.legs.filter((_, position) => position !== index);
    const earliest = legs.map((leg) => leg.expiration).sort()[0];
    change({ legs, scenarios: workspace.scenarios.map((item, position) => position === 0 ? { ...item, valuationDate: clampTargetDate(item.valuationDate, workspace.valuationDate, earliest, today) } : item) });
  }
  function scenarioChange(index: number, patch: Partial<ScenarioInput>) {
    change({ scenarios: workspace.scenarios.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) });
  }
  function monteCarloChange(patch: Partial<SimulationWorkspace['monteCarlo']>) {
    change({ monteCarlo: { ...workspace.monteCarlo, ...patch } });
  }
  function validate(): boolean {
    const selectedLegIndex = workspace.legs.findIndex((leg) => leg.id === selectedLegId);
    const remapSelectedLeg = (message: string) => (
      selectedLegIndex >= 0 ? message.replace(/^legs\.0(?=[:.])/, `legs.${selectedLegIndex}`) : message
    );
    const issues = calculationValidationMessages(analysisWorkspace()).map(remapSelectedLeg);
    if (tab !== 'Monte Carlo Simulation') {
      const prepared = prepareWhatIfCalculationInput(analysisWorkspace());
      if (!prepared.success) issues.push(...prepared.issues.map(remapSelectedLeg));
    } else {
      const prepared = prepareMonteCarloCalculationInput(analysisWorkspace(), workspace, monteCarloRunSettings(workspace));
      if (!prepared.success) issues.push(...prepared.issues.map(remapSelectedLeg));
    }
    if (tab === 'Monte Carlo Simulation' && !isBasicPathOption(workspace.monteCarlo.paths)) issues.push('monteCarlo.paths: จำนวนรอบจำลองต้องเป็น 1,000, 5,000, 10,000, 25,000 หรือ 50,000');
    setValidationErrors(issues);
    if (issues.length > 0) {
      const firstPath = validationMessageParts(issues[0]).path;
      if (firstPath?.startsWith('legs.') && tab !== 'Inputs') openForm();
      if (process.env.NODE_ENV === 'development') {
        console.debug('[Options Simulator validation]', issues.map((message) => {
          const path = validationMessageParts(message).path ?? 'simulation';
          return { path, unit: validationPathUnit(path) };
        }));
      }
      focusFirstValidationField(issues);
      return false;
    }
    return true;
  }
  function analysisWorkspace(): SimulationWorkspace {
    return analysisWorkspaceValue;
  }
  /** `automatic` is a slider settling: it never asks, never moves focus and never opens the form. */
  async function analyze(automatic = false) {
    const requiredCapability = tab === 'Monte Carlo Simulation' ? 'simulator.monte_carlo' : 'simulator.what_if';
    if (!can(requiredCapability) || life !== 'open' || reopened?.state === 'loading') return;
    if (!automatic) {
      if (!validate()) return;
      if (analysisWorkspace().legs.some((leg) => leg.contractStatus === 'stale') && !confirm('ข้อมูลสัญญาที่นำเข้ามาเป็นข้อมูลเก่าแล้ว ต้องการคำนวณต่อด้วยข้อมูลชุดนี้หรือไม่?')) return;
    }
    cancelCalculation();
    const controller = new AbortController();
    calculationController.current = controller;
    const runId = ++calculationRunId.current;
    setRunning(true); setValidationErrors([]); setOperationError(null);

    try {
      if (tab === 'Monte Carlo Simulation') {
        setCallPutScore(null);
        const scoped = analysisWorkspace();
        const settings = monteCarloRunSettings(workspace);
        const prepared = prepareMonteCarloCalculationInput(scoped, workspace, settings);
        if (!prepared.success) {
          setValidationErrors(prepared.issues);
          focusFirstValidationField(prepared.issues);
          return;
        }
        const response = await fetch('/api/option-simulations/compute/monte-carlo', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ input: prepared.data }),
          signal: controller.signal,
        });
        const payload: unknown = await response.json();
        if (!response.ok) {
          const issues = calculationPayloadIssues(payload);
          if (issues.length > 0) {
            setValidationErrors(issues);
            const firstPath = validationMessageParts(issues[0]).path;
            if (!automatic) { if (firstPath?.startsWith('legs.')) openForm(); focusFirstValidationField(issues); }
            return;
          }
          throw new Error(calculationPayloadMessage(payload, 'ระบบจำลองผลไม่สำเร็จ กรุณาลองกดจำลองใหม่อีกครั้ง'));
        }
        const data = calculationPayloadData(payload);
        if (!recordValue(data) || !isMonteCarloDisplayResult(data.result) || !isCallPutScenarioScore(data.scenarioScore)) {
          throw new Error('ผลการจำลองจากเซิร์ฟเวอร์ไม่ครบถ้วน กรุณาลองใหม่');
        }
        const result = data.result;
        const scenarioScore = data.scenarioScore;
        if (runId !== calculationRunId.current) return;
        setMonteCarloResultKey(JSON.stringify(prepared.data)); setMc(result); setCallPutScore(scenarioScore); setWorkspace((current) => ({ ...current, monteCarlo: settings, resultSnapshot: { ...current.resultSnapshot, monteCarlo: monteCarloSnapshot(result), scenarioScore } })); setSaveStatus('Unsaved');
        window.requestAnimationFrame(() => {
          const top = resultsRef.current?.getBoundingClientRect().top ?? 0;
          // Only when the answer landed out of sight; the header covers the first 80px.
          if (top < 80 || top > window.innerHeight * 0.6) window.scrollTo?.({ top: Math.max(0, window.scrollY + top - 80), behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        });
      } else {
        const prepared = prepareWhatIfCalculationInput(analysisWorkspace());
        if (!prepared.success) {
          if (!automatic) { setValidationErrors(prepared.issues); focusFirstValidationField(prepared.issues); }
          return;
        }
        const key = JSON.stringify(prepared.data);
        const show = (result: WhatIfResult, decomposition: WhatIfDecomposition) => {
          setWhatIfResultKey(key); setValuation(result); setWhatIfDecomposition(decomposition); (automatic ? settleWorkspace : setWorkspace)((current) => ({ ...current, resultSnapshot: { ...current.resultSnapshot, whatIf: result } }));
          // Recalculating what was saved is not an edit.
          setSaveStatus((current) => automatic && (current === 'Saved' || current === 'Saving') ? current : 'Unsaved');
        };
        const known = whatIfResults.current.get(key);
        if (known) { show(known.valuation, known.decomposition); return; }
        const response = await fetch('/api/option-simulations/compute/what-if', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ input: prepared.data }),
          signal: controller.signal,
        });
        const payload: unknown = await response.json();
        if (response.status === 429 && automatic) {
          // The page asked too often, not the reader. Wait as told and ask again.
          if (runId === calculationRunId.current) setRetryAt(Date.now() + retryAfterSeconds(payload) * 1_000);
          return;
        }
        if (!response.ok) {
          const issues = calculationPayloadIssues(payload);
          if (issues.length > 0) {
            setValidationErrors(issues);
            const firstPath = validationMessageParts(issues[0]).path;
            if (!automatic) { if (firstPath?.startsWith('legs.')) openForm(); focusFirstValidationField(issues); }
            return;
          }
          throw new Error(calculationPayloadMessage(payload, 'ระบบคำนวณผลไม่สำเร็จ กรุณาลองใหม่'));
        }
        const data = calculationPayloadData(payload);
        if (!recordValue(data) || !isWhatIfResult(data.valuation) || !isWhatIfDecomposition(data.decomposition)) throw new Error('ผลการคำนวณจากเซิร์ฟเวอร์ไม่ครบถ้วน กรุณาลองใหม่');
        const result = data.valuation;
        const decomposition = data.decomposition;
        if (runId !== calculationRunId.current) return;
        if (whatIfResults.current.size >= REMEMBERED_RESULTS) whatIfResults.current.clear();
        whatIfResults.current.set(key, { valuation: result, decomposition });
        show(result, decomposition);
      }
    } catch (cause) {
      if (!controller.signal.aborted && runId === calculationRunId.current) setOperationError(presentError(cause).message);
    } finally {
      if (runId === calculationRunId.current) {
        calculationController.current = null;
        setRunning(false);
      }
    }
  }

  const whatIfInput = useMemo(() => whatIfFingerprint(analysisWorkspaceValue), [analysisWorkspaceValue]);
  const monteCarloKey = useMemo(() => monteCarloFingerprint(analysisWorkspaceValue, workspace), [analysisWorkspaceValue, workspace]);
  const whatIfOutdated = Boolean(valuation) && whatIfInput.key !== whatIfResultKey;
  const monteCarloOutdated = Boolean(mc) && monteCarloKey !== monteCarloResultKey;
  analyzeLatest.current = (automatic = false) => { void analyze(automatic); };
  openSavedLatest.current = openSaved;
  /*
    The What-If answer follows its inputs. It waits for them to settle, asks once
    per distinct set of numbers, and stays out of the way while the contract form
    or a Monte Carlo run is on screen.
  */
  const life = positionLife(workspace.legs, clock);
  const priceLoading = reopened?.state === 'loading';
  const autoKey = ready && whatIfEntitled && !picking && life === 'open' && !priceLoading && (tab === 'What-If Analysis' || tab === 'Details') ? whatIfInput.key : null;
  useEffect(() => {
    if (autoKey === null || autoKey === whatIfResultKey) return;
    const timer = window.setTimeout(() => analyzeLatest.current(true), Math.max(AUTO_CALCULATE_DELAY_MS, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [autoKey, retryAt, whatIfResultKey]);
  useEffect(() => {
    const pendingId = pendingSavedScoreRefresh.current;
    if (!pendingId || workspace.id !== pendingId || tab !== 'Monte Carlo Simulation' || priceLoading) return;
    pendingSavedScoreRefresh.current = null;
    analyzeLatest.current();
  }, [priceLoading, tab, workspace.id]);

  function selectAnalysisContract(nextSelection: string) {
    if (nextSelection === analysisSelection) return;
    cancelCalculation();
    const nextLeg = workspace.legs.find((leg) => leg.id === nextSelection) ?? null;
    const nextLegs = nextLeg ? [nextLeg] : workspace.legs;
    const expiration = nextLegs.map((leg) => leg.expiration).sort()[0] ?? workspace.valuationDate;
    setSelectedLegId(nextLeg?.id ?? 'portfolio');
    setWorkspace((current) => ({ ...current,
      scenarios: current.scenarios.map((item, index) => index === 0 ? { ...item, valuationDate: clampTargetDate(item.valuationDate, current.valuationDate, expiration, today), volatilityShift: 0 } : item),
      monteCarlo: { ...current.monteCarlo, volatility: nextLeg?.impliedVolatility ?? current.legs[0]?.impliedVolatility ?? current.monteCarlo.volatility },
    }));
    setValidationErrors([]); setSaveStatus('Unsaved');
  }
  async function save(copy = false) {
    if (!validate()) return;
    const mode = copy ? 'copy' : 'save';
    lastSaveMode.current = mode;
    const updating = workspace.id && workspace.updatedAt && !copy;
    const attempt = await runExclusiveSave(saveInFlight, async () => {
      const response = await fetch(updating ? `/api/option-simulations/${workspace.id}` : '/api/option-simulations', {
        method: updating ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(updating ? { workspace, expectedUpdatedAt: workspace.updatedAt } : { ...workspace, id: undefined, updatedAt: undefined }),
      });
      if (!response.ok) throw new Error(response.status === 409 ? 'ข้อมูลมีการเปลี่ยนแปลง กรุณาเปิดเวอร์ชันล่าสุดหรือบันทึกเป็นสำเนา' : response.status === 401 ? 'กรุณาเข้าสู่ระบบเพื่อบันทึก ระบบยังเก็บฉบับร่างไว้ในเครื่อง' : 'ไม่สามารถบันทึกได้ กรุณาลองใหม่');
      const payload = await response.json() as { data: Saved };
      setWorkspace(payload.data);
      // What was just saved is the new starting point; a price that never refreshed is still an old one.
      setReopened((current) => current && { ...current, price: payload.data.underlyingPrice });
      clearDraft();
      void loadSaved();
      return payload.data;
    }, (status) => {
      setSaveStatus(status);
      if (status === 'Saving') setSavingMode(mode);
    });
    if (!attempt.started) return;
    setSavingMode(null);
    if (attempt.ok) {
      setOperationError(null);
      addToast({ title: mode === 'copy' ? 'บันทึกสำเนาแล้ว' : 'บันทึกแล้ว', type: 'success' });
      return;
    }
    const message = attempt.error instanceof Error ? attempt.error.message : 'ไม่สามารถบันทึกได้ กรุณาลองใหม่';
    setOperationError(message);
    addToast({ title: 'บันทึกไม่สำเร็จ', message, type: 'error' });
  }
  async function remove(item: Saved) {
    if (!confirm(`ลบแบบจำลอง “${item.name}” หรือไม่?`)) return;
    const response = await fetch(`/api/option-simulations/${item.id}`, { method: 'DELETE' }).catch(() => null);
    if (!response?.ok) { addToast({ title: 'ลบไม่สำเร็จ ลองใหม่อีกครั้ง', type: 'error' }); return; }
    // The open copy lost its row, so the next save has to create one.
    if (workspace.id === item.id) { setWorkspace((current) => ({ ...current, id: undefined, updatedAt: undefined })); setSaveStatus('Unsaved'); }
    void loadSaved();
  }

  function openSaved(item: Saved, asked = true) {
    if (asked && workspace.symbol && saveStatus !== 'Saved' && !confirm('ข้อมูลที่ยังไม่ได้บันทึกจะหายไป ต้องการทำต่อหรือไม่?')) return;
    /*
      Validate what will actually be opened, not what is on the wire. The
      normalized copy has already had a stranded Target Date clamped back inside
      its window, so a simulation saved before its contract rolled opens on the
      last valid day instead of refusing to open at all.
    */
    const normalized = normalizeUiWorkspace(item, today);
    const now = marketClock();
    // An ended contract cannot be calculated again; it opens to say so.
    const open = positionLife(normalized.legs, now) === 'open';
    const whatIfPrepared = prepareWhatIfCalculationInput(normalized);
    const monteCarloPrepared = normalized.simulationType === 'monte-carlo' || normalized.resultSnapshot?.monteCarlo !== undefined
      ? prepareMonteCarloCalculationInput(normalized, normalized, normalized.monteCarlo)
      : null;
    const issues = [
      ...(whatIfPrepared.success ? [] : whatIfPrepared.issues),
      ...(monteCarloPrepared === null || monteCarloPrepared.success ? [] : monteCarloPrepared.issues),
    ];
    if (open && issues.length > 0) {
      setValidationErrors([...new Set(issues)]);
      setOperationError(`ผลที่บันทึกไว้มีข้อมูลไม่ครบ: ${issues[0]}`);
      focusFirstValidationField(issues);
      return;
    }
    const restoredMonteCarlo = normalizeStoredMonteCarloResult(item.resultSnapshot?.monteCarlo, normalized);
    const restoredScore = isCallPutScenarioScore(item.resultSnapshot?.scenarioScore) ? item.resultSnapshot.scenarioScore : null;
    const restoredWhatIf = normalizeStoredWhatIfResult(item.resultSnapshot?.whatIf, normalized);
    const current = bringToToday(normalized, now.today);
    clearResults();
    setClock(now);
    setWorkspace(current);
    if (open) refreshPrice(normalized);
    setSelectedLegId('portfolio'); setPicking(false); setSavedOpen(false);
    setTab(monteCarloEntitled && homeView === 'Monte Carlo Simulation' ? homeView : normalized.simulationType === 'monte-carlo' && monteCarloEntitled && restoredMonteCarlo ? 'Monte Carlo Simulation' : 'What-If Analysis');
    // Fingerprinted as saved, so a result from another day or price shows as out of date.
    setMonteCarloResultKey(restoredMonteCarlo ? monteCarloFingerprint(normalized, normalized) : null);
    setValuation(current === normalized ? restoredWhatIf : null);
    setWhatIfDecomposition(null);
    setMc(restoredMonteCarlo);
    setCallPutScore(restoredScore);
    if (open && restoredMonteCarlo && restoredScore?.status !== 'available') pendingSavedScoreRefresh.current = item.id;
    setSaveStatus('Saved');
  }

  const displayedSaveStatus: Record<string, string> = { Unsaved: 'ยังไม่บันทึก', Saving: 'กำลังบันทึก', Saved: 'บันทึกแล้ว', Failed: 'บันทึกไม่สำเร็จ', 'Offline draft': 'ฉบับร่างออฟไลน์' };
  const activeLeg = selectedLegId === 'portfolio' ? null : workspace.legs.find((leg) => leg.id === selectedLegId) ?? null;
  const analysisSelection = activeLeg ? selectedLegId : 'portfolio';
  const scopedLegs = activeLeg ? [activeLeg] : workspace.legs;
  const contractGaps = missingContractNumbers(analysisWorkspaceValue);
  const earliestExpiration = scopedLegs.map((leg) => leg.expiration).sort()[0] ?? workspace.valuationDate;
  /*
    One window for both tabs, from the shared rule. `maximum` is the expiration
    day itself — a contract may be valued on the day it expires — so 20 and 21 Aug
    both pass for a 21 Aug expiry and only 22 Aug is refused.
  */
  const { minimum: minimumTargetDate, maximum: maximumTargetDate } = targetDateBounds(workspace.valuationDate, earliestExpiration, today);
  /*
    iOS fires change events for values its own wheel would not allow, so the
    HTML `min`/`max` are a hint and this is the guard: an out-of-range pick is
    refused and the last valid date stays in state.
  */
  const changeTargetDate = (next: string) => scenarioChange(0, {
    valuationDate: acceptTargetDate(next, workspace.scenarios[0]?.valuationDate ?? '', workspace.valuationDate, earliestExpiration, today),
  });
  const scenario = workspace.scenarios[0];
  const currentIv = activeLeg?.impliedVolatility ?? scopedLegs[0]?.impliedVolatility ?? 0;
  // True once the mount effect has applied the reader's calendar day to the seed.
  const datesReady = Boolean(workspace.valuationDate);
  const dateIssue = datesReady ? targetDateError(scenario.valuationDate, workspace.valuationDate, earliestExpiration, today) : null;
  const sensitivity = useMemo(() => (
    whatIfEntitled
      ? valuation ? { delta: valuation.greeks.delta, theta: valuation.greeks.theta } : aggregateSensitivity(analysisWorkspaceValue)
      : { delta: 0, theta: 0 }
  ), [analysisWorkspaceValue, valuation, whatIfEntitled]);
  const saveCapability = workspace.simulationType === 'monte-carlo' || workspace.resultSnapshot?.monteCarlo !== undefined
    ? 'simulator.monte_carlo' as const
    : 'simulator.what_if' as const;
  const driftMode = workspace.monteCarlo.driftMode ?? 'forecast';
  const isSaving = saveStatus === 'Saving';
  const fieldError = (path: string) => {
    const issue = validationErrors.find((message) => validationMessageParts(message).path === path);
    return issue ? validationMessageParts(issue).reason : undefined;
  };
  // Only a persisted simulation has a real creation time; a fresh draft has none and must not borrow a provider timestamp.
  const createdAt = (workspace as Partial<Saved>).createdAt ?? null;

  /** Setting the first known price also starts the scenario there, so it is never left at zero. */
  const setUnderlyingPrice = (value: number) => {
    forgetReopened();
    change({
      underlyingPrice: value || null, dataStatus: 'manual',
      scenarios: workspace.scenarios.map((item, index) => index === 0 && !(item.targetPrice > 0) ? { ...item, targetPrice: value } : item),
    });
  };
  function fillMissing(values: Record<string, number>) {
    const legs = workspace.legs.map((leg, index) => {
      const premium = values[`legs.${index}.entryPremium`];
      const volatility = values[`legs.${index}.impliedVolatility`];
      return { ...leg, ...(premium ? { entryPremium: premium, premiumSource: 'manual' as const } : {}), ...(volatility ? { impliedVolatility: volatility } : {}) };
    });
    const price = values.underlyingPrice;
    change({
      legs,
      ...(price ? { underlyingPrice: price, dataStatus: 'manual' as const } : {}),
      scenarios: workspace.scenarios.map((item, index) => index === 0 && price && !(item.targetPrice > 0) ? { ...item, targetPrice: price } : item),
      monteCarlo: { ...workspace.monteCarlo, volatility: legs[0]?.impliedVolatility || workspace.monteCarlo.volatility },
    });
  }
  const contractChosen = hasChosenContract(workspace);
  const missing = [
    ...(workspace.underlyingPrice ? [] : [{ path: 'underlyingPrice', label: 'ราคาหุ้นปัจจุบัน' }]),
    ...(contractGaps.length > 0 ? missingContractNumbers(workspace) : []),
  ];
  const choosing = picking || !contractChosen;
  const ended = life !== 'open';
  // The figures on screen are still the ones it was saved with, so nothing may call them current.
  const savedPrice = ended || (reopened !== null && reopened.state !== 'latest');
  const savedVolatility = reopened !== null && scopedLegs[0] !== undefined && reopened.volatility[scopedLegs[0].id] === currentIv;
  const priceMoved = reopened?.state === 'latest' && reopened.price !== null && reopened.price !== workspace.underlyingPrice;
  // Comparing strikes only means something for one contract on its own.
  const comparable = workspace.legs.length === 1 && workspace.stockQuantity === 0 && workspace.cashPosition === 0;
  const view = tab === 'Inputs' ? returnView : tab;
  const targetPercent = workspace.underlyingPrice ? (scenario.targetPrice / workspace.underlyingPrice - 1) * 100 : 0;
  const targetDays = Math.max(0, calendarDaysBetween(workspace.valuationDate, scenario.valuationDate));
  const firstTargetDay = Math.max(0, calendarDaysBetween(workspace.valuationDate, minimumTargetDate));
  const lastTargetDay = Math.max(firstTargetDay, calendarDaysBetween(workspace.valuationDate, maximumTargetDate));
  const setTargetPercent = (percent: number) => scenarioChange(0, { targetPrice: roundPrice((workspace.underlyingPrice ?? 0) * (1 + percent / 100)) });
  const setTargetDay = (days: number) => changeTargetDate(addCalendarDays(workspace.valuationDate, days));
  const sliderIv = Math.round(scenario.volatilityShift * 100);
  const breakEven = valuation?.breakEvenPrices.length === 1 ? valuation.breakEvenPrices[0] : null;
  const signed = (value: number, digits = 1) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`;

  const scenarioControls = <>
    <div className="min-w-0">
      <Numeric title="ราคาหุ้นที่อยากลอง (Target Stock Price)" placeholder="เช่น 130" min={0.0000001} externalError={fieldError('scenarios.0.targetPrice')} validationPath="scenarios.0.targetPrice" value={scenario.targetPrice} onChange={(value) => scenarioChange(0, { targetPrice: value })} />
      <RangeSlider label="ปรับราคาหุ้นที่อยากลองเป็นเปอร์เซ็นต์" min={-50} max={100} value={Math.round(targetPercent)} valueText={signed(targetPercent)} onChange={setTargetPercent} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {[-10, 0, 10].map((percent) => <button key={percent} type="button" aria-pressed={Math.abs(targetPercent - percent) < 0.05} onClick={() => setTargetPercent(percent)} className={`${chip} ${Math.abs(targetPercent - percent) < 0.05 ? chipOn : chipOff}`}>{percent === 0 ? savedPrice ? 'ราคาตอนบันทึก' : 'ราคาตอนนี้' : signed(percent, 0)}</button>)}
        {breakEven !== null && <button type="button" onClick={() => scenarioChange(0, { targetPrice: roundPrice(breakEven) })} className={`${chip} ${chipOff}`}>จุดคุ้มทุน</button>}
        <span className="ml-auto text-xs tabular-nums text-[var(--text-muted)]">{`${signed(targetPercent)} ${savedPrice ? 'จากตอนบันทึก' : 'จากตอนนี้'}`}</span>
      </div>
    </div>
    <div className="min-w-0">
      <FieldLabel title="วันที่ต้องการดูผล (Target Date)" />
      <div className="relative w-full min-w-0"><Input className="w-full min-w-0 max-w-full cursor-pointer" type="date" aria-label="วันที่ต้องการดูผล (Target Date)" min={minimumTargetDate} max={maximumTargetDate} value={scenario.valuationDate} data-validation-path="scenarios.0.valuationDate" onChange={(event) => changeTargetDate(event.target.value)} /></div>
      <RangeSlider label="เลื่อนวันที่ต้องการดูผล" min={firstTargetDay} max={lastTargetDay} value={targetDays} valueText={`อีก ${targetDays} วัน`} onChange={setTargetDay} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {[7, 30].filter((days) => days > firstTargetDay && days < lastTargetDay).map((days) => <button key={days} type="button" aria-pressed={targetDays === days} onClick={() => setTargetDay(days)} className={`${chip} ${targetDays === days ? chipOn : chipOff}`}>อีก {days} วัน</button>)}
        <button type="button" aria-pressed={targetDays === lastTargetDay} onClick={() => setTargetDay(lastTargetDay)} className={`${chip} ${targetDays === lastTargetDay ? chipOn : chipOff}`}>วันหมดอายุ</button>
        <span className="ml-auto text-xs tabular-nums text-[var(--text-muted)]">อีก {targetDays} วัน</span>
      </div>
      {dateIssue && <p role="alert" className="mt-1 break-words text-xs text-[var(--negative)]">{dateIssue}</p>}
      {analysisSelection === 'portfolio' && new Set(scopedLegs.map((leg) => leg.expiration)).size > 1 && <p className="mt-1 break-words text-xs text-[var(--warning)]">เมื่อดูทั้งพอร์ต ระบบใช้วันหมดอายุที่ใกล้ที่สุดเป็นขอบเขต</p>}
    </div>
  </>;

  const saveControl = <span className="inline-flex items-center gap-2" data-testid="save-simulation-actions">
    <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{displayedSaveStatus[saveStatus] ?? saveStatus}</span>
    <LockedFeatureButton capability={saveCapability} source="simulator.save" disabled={isSaving || missing.length > 0} onActivate={() => void save(saveStatus === 'Failed' && lastSaveMode.current === 'copy')} className={outlineButton}>{isSaving && savingMode === 'save' ? <LoaderCircle aria-hidden="true" size={15} className="animate-spin motion-reduce:animate-none" /> : saveStatus === 'Saved' ? <Check aria-hidden="true" size={15} /> : <Save aria-hidden="true" size={15} />}{saveStatus === 'Failed' ? 'ลองบันทึกอีกครั้ง' : saveStatus === 'Saved' ? 'บันทึกแล้ว' : 'บันทึก'}</LockedFeatureButton>
  </span>;

  const savedList = (items: Saved[]) => <ul className="min-w-0">{items.map((item) => <li key={item.id}><article className="flex min-w-0 items-center gap-1 border-b border-[var(--hairline)] py-1">
    <button type="button" onClick={() => openSaved(item)} className="press min-h-14 min-w-0 flex-1 rounded-[var(--radius-control)] px-2 py-2 text-left hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"><strong className="block break-words text-sm text-[var(--text)]">{item.name}</strong><span className="block break-words text-xs text-[var(--text-muted)]">{item.symbol} · {positionLife(item.legs ?? [], clock) === 'expired' ? 'หมดอายุแล้ว · ' : ''}{simulationTypeLabels[item.simulationType] ?? item.simulationType} · {formatTimestamp(item.updatedAt)}</span></button>
    <Button variant="ghost" className="min-h-11 min-w-11 px-0" aria-label={`ลบ ${item.name}`} onClick={() => void remove(item)}><Trash2 aria-hidden="true" size={16} /></Button>
  </article></li>)}</ul>;
  const foundSaved = saved.filter((item) => `${item.name} ${item.symbol} ${item.strategyType}`.toLowerCase().includes(savedQuery.trim().toLowerCase()));
  const errorNotice = operationError && <section role="alert" className="rounded-[var(--radius-control)] border border-[var(--negative-line)] bg-[var(--negative-soft)] p-4 text-sm text-[var(--text)]">{operationError}{!choosing && tab !== 'Inputs' && <Button size="sm" variant="outline" className="mt-3 flex min-h-11" onClick={() => void analyze()}>ลองใหม่</Button>}</section>;

  // Short enough to survive the header's `truncate` at 320px, where the old English title ellipsed.
  return <div><Header title="จำลองออปชัน" subtitle="จำลองและวิเคราะห์เท่านั้น ไม่มีการส่งคำสั่งซื้อขายจริง" back />
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-4 p-4 md:p-8">
      {!whatIfEntitled ? <section className={panel} data-testid="simulator-locked">
        <h1 className="text-lg font-bold text-[var(--text)]">{homeView === 'Monte Carlo Simulation' ? 'ออปชันนี้มีโอกาสกำไรแค่ไหน' : 'ถ้าหุ้นไปถึงราคานี้ ออปชันจะได้หรือเสียเท่าไร'}</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">เลือกสัญญา ลองเปลี่ยนราคาหุ้นกับวันที่ แล้วดูกำไรหรือขาดทุนก่อนตัดสินใจ</p>
        <LockedNotice capability={homeView === 'Monte Carlo Simulation' ? 'simulator.monte_carlo' : 'simulator.what_if'} source="simulator.page" className="mt-4" />
      </section> : !ready ? <div role="status" className="space-y-4" data-testid="simulator-loading"><span className="sr-only">กำลังโหลด…</span>{['h-28', 'h-56', 'h-40'].map((height) => <div key={height} className={`${height} rounded-[var(--radius-panel)] bg-[var(--surface-elevated)] motion-safe:animate-pulse`} />)}</div> : <>

      {choosing && tab !== 'Inputs' && <>
        {errorNotice}
        <ContractPicker initialAsset={workspace.symbol ? { symbol: workspace.symbol, name: workspace.companyName, exchange: workspace.exchange ?? '' } : null} today={today} onPick={pickContract} onManual={enterManually} onCancel={contractChosen ? () => setPicking(false) : undefined} />
        <HeldOptions today={today} onPick={pickHeld} />
        {!contractChosen && <section className={panel} data-testid="saved-simulations">
          <div className="flex min-w-0 items-center justify-between gap-3"><h2 className="text-base font-bold text-[var(--text)]">แบบจำลองของฉัน</h2>{saved.length > 3 && <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setSavedOpen(true)}>ดูทั้งหมด</Button>}</div>
          {savedState === 'loading' ? <div className="mt-2 h-14 rounded bg-[var(--surface-elevated)] motion-safe:animate-pulse" /> : savedState === 'error' ? <Button variant="outline" className="mt-2 min-h-11" onClick={() => void loadSaved()}>โหลดไม่สำเร็จ ลองใหม่</Button> : saved.length === 0 ? <p className="mt-1 text-sm text-[var(--text-muted)]">เมื่อกดบันทึก แบบจำลองจะมาอยู่ที่นี่</p> : savedList(saved.slice(0, 3))}
        </section>}
      </>}

      {!choosing && tab !== 'Inputs' && <section className={panel} data-testid="contract-summary">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h1 className="text-lg font-bold text-[var(--text)]">{workspace.symbol}</h1>
          {workspace.underlyingPrice !== null && <span className="text-lg font-bold tabular-nums text-[var(--text)]">{formatResultMoney(workspace.underlyingPrice, 'USD', null)}</span>}
          <span className="text-xs text-[var(--text-muted)]">{savedPrice ? 'ราคาตอนบันทึก' : dataStatusLabels[workspace.dataStatus] ?? 'ไม่มีข้อมูล'}{workspace.dataTimestamp ? ` · ${formatTimestamp(workspace.dataTimestamp)}` : ''}</span>
        </div>
        {!ended && reopened && (priceLoading || reopened.state === 'failed' || priceMoved) && <div role="status" data-testid="saved-price-note" className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{priceLoading ? 'กำลังดึงราคาล่าสุด…' : reopened.state === 'failed'
          ? <span className="flex min-w-0 flex-wrap items-center gap-x-3"><span className="text-[var(--warning)]">ดึงราคาล่าสุดไม่ได้ ผลนี้คิดจากราคาตอนบันทึก</span><button type="button" onClick={() => refreshPrice(workspace)} className="press min-h-11 font-semibold text-[var(--accent)]">ลองใหม่</button></span>
          : `ราคาตอนบันทึก ${formatResultMoney(reopened.price ?? 0, 'USD', null)}${reopened.at ? ` · ${formatThaiDateOnly(todayCalendarDate(new Date(reopened.at)))}` : ''}`}</div>}
        <ul className="mt-2 min-w-0 divide-y divide-[var(--hairline)]">{workspace.legs.map((leg, index) => analysisSelection !== 'portfolio' && leg.id !== analysisSelection ? null : <li key={leg.id} className="flex min-w-0 items-center justify-between gap-3 py-1">
          <div className="min-w-0"><p className="break-words text-sm font-semibold text-[var(--text)]">{`${leg.side === 'buy' ? 'ซื้อ' : 'ขาย'} ${leg.kind === 'call' ? 'Call' : 'Put'} $${leg.strike}`}</p><p className="break-words text-xs tabular-nums text-[var(--text-muted)]">{expiryText(leg.expiration, clock)}</p><p className="text-xs tabular-nums text-[var(--text-muted)]">{leg.entryPremium > 0 ? `${leg.side === 'buy' ? 'จ่าย' : 'รับ'} ${formatResultMoney(leg.entryPremium * leg.multiplier * leg.quantity, 'USD', null)} · $${leg.entryPremium.toFixed(2)} ต่อหุ้น` : 'ยังไม่มีราคาสัญญา'}</p></div>
          {ended ? <span className="shrink-0 text-sm font-bold tabular-nums text-[var(--text)]">{`${leg.quantity} สัญญา`}</span> : <div role="group" aria-label={`จำนวนสัญญาที่ ${index + 1}`} className="flex shrink-0 items-center rounded-full bg-[var(--surface-elevated)]">
            <button type="button" aria-label="ลดจำนวนสัญญา" disabled={leg.quantity <= 1} onClick={() => legChange(index, { quantity: leg.quantity - 1 })} className="press flex h-11 w-11 items-center justify-center rounded-full text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-40"><Minus aria-hidden="true" size={16} /></button>
            <span className="min-w-6 text-center text-sm font-bold tabular-nums text-[var(--text)]">{leg.quantity}</span>
            <button type="button" aria-label="เพิ่มจำนวนสัญญา" onClick={() => legChange(index, { quantity: leg.quantity + 1 })} className="press flex h-11 w-11 items-center justify-center rounded-full text-[var(--text)] hover:bg-[var(--surface-hover)]"><Plus aria-hidden="true" size={16} /></button>
          </div>}
        </li>)}</ul>
        {!ended && workspace.legs.some((leg) => leg.contractStatus === 'stale') && <p role="status" className="mt-1 text-xs text-[var(--warning)]">ราคาสัญญานี้เป็นข้อมูลเก่า เลือกสัญญาใหม่เพื่อดึงราคาล่าสุด</p>}
        {!ended && workspace.legs.length > 1 && <select aria-label="เลือกสัญญาหรือทั้งพอร์ตที่ต้องการทดลอง" className={`${select} mt-2`} value={analysisSelection} onChange={(event) => selectAnalysisContract(event.target.value)}><option value="portfolio">ดูรวมทุกสัญญา</option>{workspace.legs.map((leg, index) => <option key={leg.id} value={leg.id}>{`เฉพาะสัญญาที่ ${index + 1} · ${leg.side === 'buy' ? 'ซื้อ' : 'ขาย'} ${leg.kind === 'call' ? 'Call' : 'Put'} $${leg.strike}`}</option>)}</select>}
        <div className="mt-3 flex min-w-0 flex-wrap gap-2 border-t border-[var(--hairline)] pt-3">
          {!ended && <button type="button" className={outlineButton} onClick={() => setPicking(true)}><RotateCcw aria-hidden="true" size={15} />เปลี่ยนสัญญา</button>}
          {!ended && <button type="button" className={outlineButton} onClick={openForm}><Pencil aria-hidden="true" size={15} />แก้ตัวเลข</button>}
          {!ended && saveControl}
          <button type="button" className={outlineButton} onClick={() => setSavedOpen(true)}><FolderOpen aria-hidden="true" size={15} />ที่บันทึกไว้</button>
        </div>
      </section>}

      {!choosing && tab !== 'Inputs' && ended && <section className={panel} role="status" data-testid="contract-ended">
        <h2 className="text-lg font-bold text-[var(--text)]">{life === 'expired' ? 'สัญญานี้หมดอายุแล้ว' : 'สัญญานี้หมดอายุวันนี้'}</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{workspace.legs.length > 1 ? 'มีสัญญาที่ครบอายุแล้ว ลบสัญญานั้นออกเพื่อลองต่อ หรือเลือกสัญญาใหม่' : life === 'expired' ? 'ลองราคาต่อไม่ได้แล้ว เลือกสัญญาใหม่ของหุ้นตัวเดิมได้เลย' : 'เหลือเวลาไม่ถึงหนึ่งวัน จึงลองราคาต่อไม่ได้ เลือกสัญญาที่หมดอายุทีหลังได้เลย'}</p>
        <div className="mt-4 flex min-w-0 flex-wrap gap-2">
          <button type="button" className={primaryButton} onClick={() => setPicking(true)}>เลือกสัญญาใหม่</button>
          {workspace.legs.length > 1 && <button type="button" className={outlineButton} onClick={openForm}><Pencil aria-hidden="true" size={15} />แก้ตัวเลข</button>}
        </div>
      </section>}

      {!choosing && tab !== 'Inputs' && !ended && missing.length > 0 && <MissingNumbers key={`${workspace.symbol}:${missing.map((item) => item.path).join()}`} items={missing} legCount={workspace.legs.length} onSubmit={fillMissing} />}

      {!choosing && tab !== 'Inputs' && !ended && missing.length === 0 && <>
        <Tabs tabs={viewKeys} labels={tabLabels} activeTab={view} onChange={(next) => { setValidationErrors([]); setOperationError(null); setTab(next as View); }} />
        {errorNotice}

        {tab !== 'Monte Carlo Simulation' && !valuation && <section className={panel} role="status">{whatIfInput.issues.length > 0
          ? <><p className="text-sm font-semibold text-[var(--text)]">ยังคำนวณไม่ได้</p><ul className="mt-1 list-disc pl-5 text-sm text-[var(--text-secondary)]">{[...new Set(whatIfInput.issues.map(displayValidationMessage))].slice(0, 3).map((issue) => <li key={issue}>{issue}</li>)}</ul><Button variant="outline" className="mt-3 min-h-11" onClick={openForm}>แก้ตัวเลข</Button></>
          : <p className="flex items-center gap-2 text-sm text-[var(--text-muted)]"><LoaderCircle aria-hidden="true" size={16} className="animate-spin motion-reduce:animate-none" />กำลังคำนวณ…</p>}</section>}

        {tab === 'What-If Analysis' && <div className="grid min-w-0 items-start gap-4 [&>*]:min-w-0 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          {valuation && <div className="lg:col-start-2 lg:row-start-1"><WhatIfAnswer workspace={analysisWorkspaceValue} valuation={valuation} decomposition={whatIfDecomposition} updating={whatIfOutdated} savedPrice={savedPrice} currency={resultCurrency} fxQuote={fxQuote} fxState={fxState} onCurrencyChange={setResultCurrency} /></div>}
          <section className={`${panel} space-y-5 lg:col-start-1 lg:row-span-2 lg:row-start-1`} data-testid="what-if-controls">
            {scenarioControls}
            <div className="min-w-0">
              <PercentInput title="ความผันผวนที่ตลาดคาด (IV %)" placeholder="เช่น 114.50" helper="" value={currentIv * (1 + scenario.volatilityShift) * 100} onChange={(value) => scenarioChange(0, { volatilityShift: currentIv > 0 ? Math.max(-0.99, value / (currentIv * 100) - 1) : 0 })} />
              <RangeSlider label="ปรับความผันผวนที่ตลาดคาดเป็นเปอร์เซ็นต์" min={-90} max={200} value={sliderIv} valueText={signed(sliderIv, 0)} onChange={(value) => scenarioChange(0, { volatilityShift: value / 100 })} />
              <div className="flex min-w-0 items-center justify-between gap-2"><button type="button" aria-pressed={sliderIv === 0} onClick={() => scenarioChange(0, { volatilityShift: 0 })} className={`${chip} ${sliderIv === 0 ? chipOn : chipOff}`}>{savedVolatility ? 'เท่าตอนบันทึก' : 'เท่าตอนนี้'}</button><span className="text-xs tabular-nums text-[var(--text-muted)]">{`${savedVolatility ? 'ตอนบันทึก' : 'ตอนนี้'} ${(currentIv * 100).toFixed(1)}% · ปรับไป ${signed(scenario.volatilityShift * 100)}`}</span></div>
            </div>
          </section>
          {valuation && <div className="lg:col-start-2 lg:row-start-2"><PayoffChart valuation={valuation} strikes={workspace.legs.map((leg) => leg.strike)} spot={workspace.underlyingPrice} savedPrice={savedPrice} target={scenario.targetPrice} currency={resultCurrency} usdThbRate={fxQuote ? Number(fxQuote.rate) : null} /></div>}
          {valuation && comparable && <div className="lg:col-span-2"><Fold title="เทียบกับราคาใช้สิทธิอื่น" testId="compare-contracts"><CompareContracts key={`${workspace.symbol}:${workspace.legs[0].expiration}:${workspace.legs[0].kind}:${workspace.legs[0].strike}`} workspace={workspace} currency={resultCurrency} usdThbRate={fxQuote ? Number(fxQuote.rate) : null} onUse={(next) => openContract(normalizeUiWorkspace(next, today))} /></Fold></div>}
        </div>}

        {tab === 'Monte Carlo Simulation' && (!monteCarloEntitled ? <section className={panel}><h2 className="mb-3 text-base font-bold text-[var(--text)]">ออปชันนี้มีโอกาสกำไรแค่ไหน</h2><LockedNotice capability="simulator.monte_carlo" source="simulator.monte-carlo-preview" /></section> : <div className="grid min-w-0 items-start gap-4 [&>*]:min-w-0 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div ref={resultsRef} className="space-y-3 lg:col-start-2 lg:row-start-1">
            {mc && monteCarloOutdated && !running && <p role="status" className="rounded-[var(--radius-control)] border border-[var(--warning-line)] bg-[var(--warning-soft)] p-3 text-sm text-[var(--text)]">ผลนี้มาจากตัวเลขเดิม กดจำลองใหม่เพื่อดูผลล่าสุด</p>}
            {running && <section className={panel} role="status"><p className="flex items-center gap-2 text-sm text-[var(--text)]"><LoaderCircle aria-hidden="true" size={16} className="animate-spin motion-reduce:animate-none" />กำลังจำลอง {workspace.monteCarlo.paths.toLocaleString()} รอบ…</p><Button className="mt-3 min-h-11" variant="outline" onClick={cancelCalculation}>ยกเลิก</Button></section>}
            {mc ? <MonteCarloResults workspace={analysisWorkspaceValue} result={mc} scenarioScore={callPutScore} outdated={monteCarloOutdated} currency={resultCurrency} fxQuote={fxQuote} fxState={fxState} onCurrencyChange={setResultCurrency} />
              : !running && <section className={panel}><h2 className="text-base font-bold text-[var(--text)]">ออปชันนี้มีโอกาสกำไรแค่ไหน</h2><p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">ระบบจำลองราคาหุ้นหลายพันแบบจากวันนี้ถึงวันที่เลือก แล้วนับว่าจบด้วยกำไรกี่ครั้ง</p></section>}
          </div>
          <section className={`${panel} space-y-5 lg:col-start-1 lg:row-start-1`} data-testid="monte-carlo-controls">
            {scenarioControls}
            <MetricDisclosure summary="ตั้งค่าการจำลอง" icon="chevron" triggerClassName="min-h-11 text-sm font-semibold text-[var(--text-secondary)]" panelClassName="mt-2">
              <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
                <PercentInput title="ความผันผวนที่ตลาดคาด (IV %)" placeholder="เช่น 114.50" helper="กรอกเป็นเปอร์เซ็นต์ เช่น 114.50 = 114.50%" value={engineVolatilityToPercent(workspace.monteCarlo.volatility)} onChange={(value) => monteCarloChange({ volatility: percentVolatilityToEngine(value) })} />
                <div><FieldLabel title="รูปแบบการจำลอง" /><select aria-label="รูปแบบการจำลอง" className={select} value={driftMode} onChange={(event) => monteCarloChange({ driftMode: event.target.value as 'forecast' | 'risk-neutral' })}><option value="forecast">คาดการณ์จากแนวโน้ม (Forecast)</option><option value="risk-neutral">มาตรฐานตลาด (Risk-neutral)</option></select><p className="mt-1 text-xs leading-snug text-[var(--text-muted)]" data-testid="drift-mode-help">{driftModeHelp[driftMode]}</p></div>
                <div><FieldLabel title="จำนวนรอบจำลอง" helper="ยิ่งจำลองหลายรอบ ผลยิ่งนิ่ง แต่ใช้เวลานานขึ้น" /><select aria-label="จำนวนรอบจำลอง" className={select} value={workspace.monteCarlo.paths} data-validation-path="monteCarlo.paths" onChange={(event) => monteCarloChange({ paths: Number(event.target.value) })}>{BASIC_PATH_OPTIONS.map((value) => <option key={value} value={value}>{value.toLocaleString()}</option>)}</select>{fieldError('monteCarlo.paths') && <p role="alert" className="mt-1 text-xs text-[var(--negative)]">{fieldError('monteCarlo.paths')}</p>}</div>
              </div>
            </MetricDisclosure>
            <button type="button" data-testid="run-simulation" disabled={running || priceLoading} onClick={() => void analyze()} className={`${primaryButton} w-full`}>{running ? 'กำลังจำลอง…' : mc ? 'จำลองใหม่' : 'เริ่มจำลอง'}</button>
          </section>
        </div>)}

        {tab === 'Details' && <>
          {valuation && <WhatIfDetails workspace={analysisWorkspaceValue} valuation={valuation} decomposition={whatIfDecomposition} sensitivity={sensitivity} savedPrice={savedPrice} currency={resultCurrency} fxQuote={fxQuote} />}
          {scopedLegs.filter((leg) => leg.contractSymbol && leg.contractAsOf).map((leg) => <ContractMarketData key={leg.id} leg={leg} />)}
        </>}
      </>}

      {tab === 'Inputs' && <section className={panel} data-testid="option-legs-form">
        <div className="mb-4 flex min-w-0 items-start justify-between gap-3"><div className="min-w-0"><h1 className="text-lg font-bold text-[var(--text)]">แก้ตัวเลขของ {workspace.symbol}</h1>{createdAt && <p className="mt-1 text-xs text-[var(--text-muted)]" data-testid="workspace-created-at">สร้างแบบจำลองเมื่อ {formatTimestamp(createdAt)}</p>}</div>{!contractChosen && <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setTab(returnView)}>ยกเลิก</Button>}</div>
        <div className="mb-3 max-w-xs"><Numeric title="ราคาหุ้นปัจจุบัน" placeholder="เช่น 130" value={workspace.underlyingPrice ?? 0} min={0.0000001} externalError={fieldError('underlyingPrice')} validationPath="underlyingPrice" onChange={(value) => { if (value !== workspace.underlyingPrice) setUnderlyingPrice(value); }} /></div>
        <div className="grid min-w-0 gap-3 [&>*]:min-w-0 md:grid-cols-3"><Field title="ชื่อแบบจำลอง" placeholder="เช่น Earnings Call" helper="ชื่อสำหรับค้นหาแบบจำลองภายหลัง" value={workspace.name} onChange={(value) => change({ name: value })} /><Field title="รูปแบบกลยุทธ์ (Strategy)" placeholder="เช่น Long Call" helper="ชื่อกลยุทธ์ที่ตรวจจับจากรายละเอียดสัญญา" value={workspace.strategyType} onChange={(value) => change({ strategyType: value })} /><div><FieldLabel title="วันที่ใช้คำนวณ (Valuation Date)" helper="วันที่ฐานสำหรับการคำนวณ" /><Input type="date" aria-label="วันที่ใช้คำนวณ (Valuation Date)" min={today || undefined} value={workspace.valuationDate} onChange={(event) => { change({ valuationDate: event.target.value, scenarios: workspace.scenarios.map((item, index) => index === 0 ? { ...item, valuationDate: clampTargetDate(item.valuationDate, event.target.value, workspace.legs.map((leg) => leg.expiration).sort()[0] ?? item.valuationDate, today) } : item) }); }} /></div></div>
        <div className="my-4"><h2 className="text-lg font-bold">รายละเอียดสัญญา (Option Legs)</h2><p className="text-xs text-[var(--text-secondary)]">กรอกและแก้ไขข้อมูลสัญญาได้ที่นี่ที่เดียว</p></div>
        <div className="space-y-4">{workspace.legs.map((leg, index) => { const resolved = whatIfEntitled ? legSensitivity(leg) : { delta: null, theta: null, deltaSource: 'model' as const, thetaSource: 'model' as const }; return <article key={leg.id} className="overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] p-4"><div className="mb-4 flex items-start justify-between gap-3"><div className="flex flex-wrap items-center gap-2"><strong>สัญญาที่ {index + 1}</strong><span className="rounded-full bg-[var(--surface-elevated)] px-2 py-1 text-xs font-semibold text-[var(--text-secondary)]">{leg.kind === 'call' ? 'Call' : 'Put'}</span><span className={`rounded-full px-2 py-1 text-xs font-semibold ${leg.side === 'buy' ? 'bg-[var(--positive-soft)] text-[var(--positive)]' : 'bg-[var(--warning-soft)] text-[var(--warning)]'}`}>{leg.side === 'buy' ? 'Buy' : 'Sell'}</span>{leg.inputMode && <span className={`rounded-full px-2 py-1 text-xs font-semibold ${leg.inputMode === 'provider' ? 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]' : 'bg-[var(--warning-soft)] text-[var(--warning)]'}`}>{leg.inputMode === 'provider' ? 'ข้อมูลจริง' : 'กำหนดเอง'}</span>}</div><div className="flex shrink-0 gap-1"><Button className="min-h-11 px-3" variant="ghost" aria-label={`ทำสำเนาสัญญาที่ ${index + 1}`} onClick={() => change({ legs: [...workspace.legs.slice(0, index + 1), { ...leg, id: uid(), inputMode: 'custom' }, ...workspace.legs.slice(index + 1)] })}><Copy size={15} /><span className="sr-only sm:not-sr-only sm:ml-2">ทำสำเนา</span></Button><Button className="min-h-11 min-w-11" variant="danger" aria-label={`ลบสัญญาที่ ${index + 1}`} disabled={workspace.legs.length === 1} onClick={() => deleteLeg(index)}><Trash2 size={15} /></Button></div></div>
          <div className="grid min-w-0 grid-cols-1 gap-3 [&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-4"><Choice title="ประเภทสัญญา (Call/Put)" value={leg.kind} options={['call', 'put']} optionLabels={{ call: 'Call', put: 'Put' }} validationPath={`legs.${index}.kind`} onChange={(value) => legChange(index, { kind: value as OptionLeg['kind'] })} /><Choice title="ฝั่งซื้อ/ขาย (Buy/Sell)" value={leg.side} options={['buy', 'sell']} optionLabels={{ buy: 'Buy', sell: 'Sell' }} validationPath={`legs.${index}.side`} onChange={(value) => legChange(index, { side: value as OptionLeg['side'] })} /><Numeric title="จำนวนสัญญา (Quantity)" placeholder="เช่น 1" min={1} integer helper="จำนวนสัญญาที่ต้องการวิเคราะห์" externalError={fieldError(`legs.${index}.quantity`)} validationPath={`legs.${index}.quantity`} value={leg.quantity} onChange={(value) => legChange(index, { quantity: value })} /><Numeric title="ราคาใช้สิทธิ (Strike Price)" placeholder="เช่น 120" min={0.0000001} helper="ราคาใช้สิทธิตามสัญญา" externalError={fieldError(`legs.${index}.strike`)} validationPath={`legs.${index}.strike`} value={leg.strike} onChange={(value) => legChange(index, { strike: value })} /></div>
          <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 [&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-4"><div><FieldLabel title="วันหมดอายุ (Expiration)" helper="วันหมดอายุของสัญญา" /><Input type="date" aria-label={`วันหมดอายุ ของสัญญาที่ ${index + 1}`} min={addCalendarDays(workspace.valuationDate, 1)} value={leg.expiration} data-validation-path={`legs.${index}.expiration`} onChange={(event) => legChange(index, { expiration: event.target.value })} />{fieldError(`legs.${index}.expiration`) && <p role="alert" className="mt-1 text-xs text-[var(--negative)]">{fieldError(`legs.${index}.expiration`)}</p>}</div><PremiumInput value={leg.entryPremium} helper="ต้นทุนต่อหุ้น เช่น $1.40" externalError={fieldError(`legs.${index}.entryPremium`)} validationPath={`legs.${index}.entryPremium`} onChange={(value) => legChange(index, { entryPremium: value })} /><PercentInput title="ความผันผวนที่ตลาดคาด (IV %)" value={engineVolatilityToPercent(leg.impliedVolatility)} placeholder="เช่น 114.50" helper="กรอกเป็นเปอร์เซ็นต์ เช่น 114.50 = 114.50%" externalError={fieldError(`legs.${index}.impliedVolatility`)} validationPath={`legs.${index}.impliedVolatility`} onChange={(value) => legChange(index, { impliedVolatility: percentVolatilityToEngine(value) })} /><Numeric title="จำนวนหุ้นต่อ 1 สัญญา (Contract Multiplier)" placeholder="เช่น 100" min={0.0000001} helper="หุ้นสหรัฐฯ ส่วนใหญ่ 1 สัญญา = 100 หุ้น" externalError={fieldError(`legs.${index}.multiplier`)} validationPath={`legs.${index}.multiplier`} value={leg.multiplier} onChange={(value) => legChange(index, { multiplier: value })} /></div>
          <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 [&>*]:min-w-0 sm:grid-cols-2 lg:max-w-[50%]"><GreekInput title="ราคาสัญญาเปลี่ยนโดยประมาณเมื่อหุ้นเปลี่ยน $1 (Delta)" invalidMessage="Delta ต้องอยู่ระหว่าง -1 ถึง 1" placeholder="เช่น 0.35" helper="ค่าบวกคือขึ้นตามหุ้น ค่าลบคือสวนทางหุ้น" value={leg.delta ?? null} fallbackValue={resolved.delta} source={leg.deltaSource ?? (leg.delta == null ? 'model' : 'manual')} timestamp={leg.deltaTimestamp} min={-1} max={1} externalError={fieldError(`legs.${index}.delta`)} validationPath={`legs.${index}.delta`} onChange={(value) => legChange(index, { delta: value, deltaSource: value === null ? 'model' : 'manual', deltaTimestamp: null })} /><GreekInput title="มูลค่าที่ลดลงโดยประมาณต่อวัน (Theta/day)" invalidMessage="Theta ต้องเป็นตัวเลขที่ถูกต้อง" placeholder="เช่น -0.04" helper="มูลค่าที่หายไปในแต่ละวันจาก Time Decay" value={leg.theta ?? null} fallbackValue={resolved.theta} source={leg.thetaSource ?? (leg.theta == null ? 'model' : 'manual')} timestamp={leg.thetaTimestamp} externalError={fieldError(`legs.${index}.theta`)} validationPath={`legs.${index}.theta`} onChange={(value) => legChange(index, { theta: value, thetaSource: value === null ? 'model' : 'manual', thetaTimestamp: null })} /></div>
          {leg.contractSymbol && <ContractMarketData leg={leg} />}
        </article>; })}</div>
        <Button className="mt-4 min-h-11 w-full border-dashed" variant="outline" onClick={() => change({ legs: [...workspace.legs, newLeg()] })}><Plus size={16} className="mr-2" />เพิ่มสัญญาอีก 1 รายการ</Button>
        <button type="button" data-testid="form-done" className={`${primaryButton} mt-4 w-full`} onClick={closeForm}>ดูผล</button>
      </section>}
      {validationErrors.length > 0 && <section role="alert" data-testid="validation-warning" className="rounded-[var(--radius-control)] border border-[var(--negative-line)] bg-[var(--negative-soft)] p-4 text-[var(--text)]"><strong className="text-sm">กรุณาตรวจสอบข้อมูลก่อนคำนวณ:</strong><ul className="list-disc pl-5 text-sm">{[...new Set(validationErrors.map(displayValidationMessage))].map((error) => <li key={error}>{error}</li>)}</ul></section>}

      </>}
      {whatIfEntitled && ready && contractChosen && <MetricDisclosure summary="สิ่งที่ควรรู้ก่อนใช้ผลลัพธ์" icon="chevron" triggerClassName="min-h-11 text-xs font-semibold text-[var(--text-muted)]" panelClassName="text-xs leading-relaxed text-[var(--text-muted)]">ตัวเลขทั้งหมดมาจากแบบจำลองมาตรฐานของตลาดออปชัน (Black-Scholes และ binomial tree) ซึ่งตั้งสมมติฐานว่าความผันผวนและแนวโน้มคงที่ แบบจำลองยังไม่รวมการถูกใช้สิทธิก่อนกำหนด ภาษี ส่วนต่างราคาซื้อขาย และสภาพคล่องที่แท้จริง ผลลัพธ์จึงเป็นเครื่องมือประกอบการวิเคราะห์ ไม่ใช่คำแนะนำซื้อขายและไม่รับประกันผลตอบแทน</MetricDisclosure>}
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">ผลลัพธ์เป็นค่าประมาณจากแบบจำลอง ไม่ใช่ราคาตลาดจริง และไม่ใช่คำแนะนำซื้อขาย</p>
    </div>

    <Modal isOpen={savedOpen} onClose={() => setSavedOpen(false)} title="แบบจำลองของฉัน" footer={<div className="flex min-w-0 flex-wrap gap-2">
      <Button variant="outline" className="min-h-11 flex-1" onClick={startNew}><Plus aria-hidden="true" size={15} />เริ่มใหม่</Button>
      {contractChosen && missing.length === 0 && workspace.id && <LockedFeatureButton capability={saveCapability} source="simulator.save-copy" disabled={isSaving} onActivate={() => void save(true)} className={`${outlineButton} flex-1`}>{isSaving && savingMode === 'copy' ? <LoaderCircle aria-hidden="true" size={15} className="animate-spin motion-reduce:animate-none" /> : <Copy aria-hidden="true" size={15} />}บันทึกเป็นสำเนา</LockedFeatureButton>}
    </div>}>
      {savedState === 'error' ? <Button variant="outline" className="min-h-11" onClick={() => void loadSaved()}>โหลดไม่สำเร็จ ลองใหม่</Button> : savedState === 'ready' && saved.length === 0 ? <p className="text-sm text-[var(--text-muted)]">ยังไม่มีแบบจำลองที่บันทึกไว้</p> : <>
        {saved.length > 5 && <Input className="mb-2" value={savedQuery} aria-label="ค้นหาแบบจำลอง" onChange={(event) => setSavedQuery(event.target.value)} placeholder="ค้นหาชื่อ หุ้น หรือกลยุทธ์" />}
        {savedList(foundSaved)}
        {savedState === 'ready' && foundSaved.length === 0 && <p className="text-sm text-[var(--text-muted)]">ไม่พบแบบจำลองที่ตรงกับคำค้น</p>}
      </>}
    </Modal>
  </div>;
}

/**
 * Only the numbers the market data could not supply, asked for once. They are
 * held here until the reader confirms, so a half-typed IV never reaches a result.
 */
function MissingNumbers({ items, legCount, onSubmit }: { items: Array<{ path: string; label: string }>; legCount: number; onSubmit: (values: Record<string, number>) => void }) {
  const [values, setValues] = useState<Record<string, number>>({});
  const [asked, setAsked] = useState(false);
  const set = (path: string, value: number) => setValues((current) => ({ ...current, [path]: value }));
  const errorFor = (path: string) => asked && !(values[path] > 0) ? 'กรอกตัวเลขที่มากกว่า 0' : undefined;
  return <section className={panel} data-testid="provider-contract-gaps">
    <h2 className="text-base font-bold text-[var(--text)]">กรอกอีกนิดก็คำนวณได้</h2>
    <p className="mt-1 text-sm text-[var(--text-secondary)]">ข้อมูลตลาดไม่มีตัวเลขนี้ ดูได้จากหน้าสัญญาในแอพโบรกเกอร์ของคุณ</p>
    <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 sm:grid-cols-2">{items.map(({ path, label }) => {
      const leg = /^legs\.(\d+)\./.exec(path);
      return <div key={path}>{leg && legCount > 1 && <p className="mb-1 text-xs font-semibold text-[var(--text)]">สัญญาที่ {Number(leg[1]) + 1}</p>}{path.endsWith('.entryPremium')
        ? <PremiumInput value={values[path] ?? 0} helper="ราคาต่อหุ้น เช่น $1.40" externalError={errorFor(path)} validationPath={path} onChange={(value) => set(path, value)} />
        : path.endsWith('.impliedVolatility')
          ? <PercentInput title="ความผันผวนที่ตลาดคาด (IV %)" value={engineVolatilityToPercent(values[path] ?? 0)} placeholder="เช่น 45.00" helper="แอพโบรกเกอร์มักเขียนว่า IV หรือ Implied Volatility" externalError={errorFor(path)} validationPath={path} onChange={(value) => set(path, percentVolatilityToEngine(value))} />
          : <Numeric title={label} value={values[path] ?? 0} placeholder="เช่น 130" min={0} externalError={errorFor(path)} validationPath={path} onChange={(value) => set(path, value)} />}</div>;
    })}</div>
    <button type="button" className={`${primaryButton} mt-4 w-full`} onClick={() => { if (items.every(({ path }) => values[path] > 0)) onSubmit(values); else setAsked(true); }}>ดูผล</button>
  </section>;
}

const contractStatusLabels: Record<NonNullable<OptionLeg['contractStatus']>, string> = {
  live: 'เรียลไทม์',
  delayed: 'ล่าช้า',
  cached: 'จากแคช',
  stale: 'เก่า',
};
/*
  The premium basis is read back from the leg's real `premiumSource`; it is never
  inferred from Buy/Sell, so a manually typed premium keeps saying so.
*/
const premiumBasisLabels: Record<NonNullable<OptionLeg['premiumSource']>, string> = {
  manual: 'กรอกเอง',
  mark: 'ราคากลาง (Mark)',
  bid: 'ราคาที่มีผู้เสนอซื้อ (Bid)',
  ask: 'ราคาที่มีผู้เสนอขาย (Ask)',
  last: 'ราคาล่าสุด (Last)',
};

/**
 * The market snapshot behind one imported contract, written for a reader who has
 * never seen an option chain. The contract identifiers stay available — they
 * just move into a disclosure instead of leading with a raw contract symbol.
 *
 * Nothing here is inferred: a field with no value says so, the timestamp is the
 * provider's own quote time (never presented as a creation date), and the
 * expiration is the contract's real expiration.
 */
function ContractMarketData({ leg }: { leg: OptionLeg }) {
  const stale = leg.contractStatus === 'stale';
  const manualEntry = leg.premiumSource === 'manual' || leg.premiumSource === undefined;
  return <div className={`mt-3 rounded-lg border p-3 text-xs ${stale ? 'border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--text)]' : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'}`} data-testid="contract-market-data">
    <p className="font-semibold text-[var(--text)]">ข้อมูลตลาดของสัญญา</p>
    <dl className="mt-2 grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 [&>*]:min-w-0 sm:grid-cols-3">
      <div><dt className="text-[var(--text-muted)]">วันหมดอายุสัญญา</dt><dd>{leg.expiration}</dd></div>
      <div><dt className="text-[var(--text-muted)]">ข้อมูลราคา ณ เวลา</dt><dd>{formatTimestamp(leg.contractAsOf)}</dd></div>
      <div><dt className="text-[var(--text-muted)]">สถานะข้อมูล</dt><dd>{leg.contractStatus ? contractStatusLabels[leg.contractStatus] : 'ไม่มีข้อมูล'}</dd></div>
      <div><dt className="text-[var(--text-muted)]">ราคาล่าสุด</dt><dd className="font-mono">{optionQuoteValue(leg.last)}</dd></div>
      <div><dt className="text-[var(--text-muted)]">ราคาที่มีผู้เสนอซื้อ</dt><dd className="font-mono">{optionQuoteValue(leg.bid)}</dd></div>
      <div><dt className="text-[var(--text-muted)]">ราคาที่มีผู้เสนอขาย</dt><dd className="font-mono">{optionQuoteValue(leg.ask)}</dd></div>
      <div><dt className="text-[var(--text-muted)]">ราคากลาง</dt><dd className="font-mono">{optionQuoteValue(leg.midpoint)}</dd></div>
      <div><dt className="text-[var(--text-muted)]">ราคาที่ใช้เริ่มคำนวณ</dt><dd>{leg.premiumSource ? premiumBasisLabels[leg.premiumSource] : 'กรอกเอง'}</dd></div>
    </dl>
    {manualEntry && <p className="mt-2">ราคาตลาดด้านบนใช้สำหรับอ้างอิง และไม่ได้ถูกนำมาแทนราคาที่คุณกรอก</p>}
    {stale && <p className="mt-2">ข้อมูลชุดนี้เก่าแล้ว ระบบจะถามยืนยันอีกครั้งก่อนคำนวณ</p>}
    <MetricDisclosure summary="รายละเอียดข้อมูลทางเทคนิค" icon="chevron" className="mt-3" triggerClassName="text-xs font-semibold text-[var(--accent)]">
      <dl className="mt-1 grid min-w-0 gap-x-4 gap-y-1 [&>*]:min-w-0 sm:grid-cols-2">
        <div><dt className="text-[var(--text-muted)]">รหัสสัญญา</dt><dd className="font-mono break-all">{leg.contractSymbol ?? 'ไม่มีข้อมูล'}</dd></div>
        <div><dt className="text-[var(--text-muted)]">ข้อมูล ณ เวลา</dt><dd>{leg.contractAsOf ?? 'ไม่มีข้อมูล'}</dd></div>
        <div><dt className="text-[var(--text-muted)]">สถานะข้อมูล</dt><dd>{leg.contractStatus ? contractStatusLabels[leg.contractStatus] : 'ไม่มีข้อมูล'}</dd></div>
        <div><dt className="text-[var(--text-muted)]">ที่มาของราคาสัญญา</dt><dd>{leg.premiumSource ? premiumBasisLabels[leg.premiumSource] : 'กรอกเอง'}</dd></div>
        <div><dt className="text-[var(--text-muted)]">วิธีกรอกข้อมูล</dt><dd>{leg.inputMode === 'provider' ? 'นำเข้าจากข้อมูลจริง' : 'กรอกเอง'}</dd></div>
      </dl>
    </MetricDisclosure>
  </div>;
}

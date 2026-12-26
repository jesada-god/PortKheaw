'use client';

/**
 * What the simulator answers with. Each view leads with one large answer; the
 * numbers behind it follow as single lines that explain themselves when tapped.
 * Display only: every figure arrives from the compute routes.
 */
import { useMemo } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { FxQuote } from '@/src/lib/market-data/fx/types';
import type { MonteCarloDisplayResult, WhatIfDecomposition } from '@/src/lib/options-simulator/compute-dto';
import type { CallPutScenarioScore } from '@/src/lib/options-simulator/scenario-score';
import type { SimulationWorkspace, WhatIfResult } from '@/src/lib/options-simulator/types';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { presentEdgeGate, presentUnavailableReason } from './error-presentation';
import { MetricDisclosure } from './MetricDisclosure';
import { buildPathSummaryData, buildPriceMarkers, MONTE_CARLO_PATH_SERIES } from './simulator-charts';
import { Fold, MetricGroup, MetricRow, panel } from './SimulatorParts';
import { addCalendarDays, auditResultReconciliation, buildProfitLossSummary, convertUsdForDisplay, formatResultMoney, formatResultNumber, formatSignedPercent, formatTimestamp, profitLossState, type ProfitLossState, type ResultCurrency } from './simulator-ux';

/*
  One sentence per idea, written from the reader's money outwards: what the number
  means first, then what it does to their profit, loss or risk. Each string is
  declared once and reused wherever the same idea appears, so the What-If tab and
  the Monte Carlo tab never explain the same metric two different ways.
*/
const PRICE_IMPACT_HELP = 'กำไรหรือขาดทุนโดยประมาณที่เกิดจากการเปลี่ยนแปลงของราคาหุ้น';
const TIME_IMPACT_HELP = 'มูลค่าที่คาดว่าจะลดลงเมื่อเวลาผ่านไป ยิ่งถือสัญญานาน มูลค่าอาจยิ่งลดลงแม้ราคาหุ้นไม่เปลี่ยน';
const THETA_PER_DAY_HELP = 'มูลค่าที่คาดว่าจะลดลงในแต่ละวันที่ผ่านไป แม้ราคาหุ้นไม่เปลี่ยน';
const DELTA_WHAT_IF_HELP = 'หากราคาหุ้นอ้างอิงขยับขึ้น 1 ดอลลาร์ มูลค่ารวมของสถานะคุณจะเปลี่ยนประมาณเท่าไร โดยรวมจำนวนสัญญาที่ถือแล้ว';
const PROBABILITY_OF_PROFIT_HELP = 'โอกาสที่สถานะนี้จะจบด้วยกำไร หลังหักต้นทุนและค่าธรรมเนียมแล้ว';
const VALUE_AT_RISK_HELP = 'หากตลาดเกิดกรณีที่แย่กว่าปกติ ซึ่งพบได้ประมาณ 5% ของการจำลอง คุณอาจขาดทุนอย่างน้อยประมาณเท่าไร';
const EXPECTED_SHORTFALL_HELP = 'หากผลลัพธ์อยู่ในกลุ่ม 5% ที่แย่ที่สุด คุณอาจขาดทุนเฉลี่ยประมาณเท่าไร';
const TOUCH_TARGET_HELP = 'โอกาสที่ราคาหุ้นจะขึ้นหรือลงไปถึงเป้าหมายที่ตั้งไว้ อย่างน้อยหนึ่งครั้งก่อนวันเป้าหมาย';
const CLOSE_AT_TARGET_HELP = 'โอกาสที่ราคาหุ้นในวันเป้าหมายจะอยู่ถึงหรือผ่านระดับราคาที่ตั้งไว้';
const CLOSE_BELOW_TARGET_HELP = 'โอกาสที่ราคาหุ้นในวันเป้าหมายจะยังไม่ถึงระดับราคาที่ตั้งไว้';

const VALUE_AT_RISK_TITLE = 'ระดับขาดทุนในกรณีแย่ประมาณ 5% (VaR 95%)';
const EXPECTED_SHORTFALL_TITLE = 'ขาดทุนเฉลี่ยของกรณีแย่สุดประมาณ 5% (Expected Shortfall 95%)';

export const driftModeHelp: Record<'forecast' | 'risk-neutral', string> = {
  forecast: 'คาดการณ์ราคาจากแนวโน้มในอดีต เหมาะสำหรับทดลองว่าพอร์ตอาจเป็นอย่างไรหากแนวโน้มยังดำเนินต่อ',
  'risk-neutral': 'ประเมินมูลค่าตามสมมติฐานมาตรฐานของตลาด โดยไม่คาดเดาว่าหุ้นจะขึ้นหรือลง เหมาะสำหรับดูมูลค่าโดยประมาณ',
};


const stressScenarioLabels: Record<string, string> = {
  base: 'สถานการณ์ปกติ',
  'spot-down-10': 'หุ้นลง 10%',
  'spot-up-10': 'หุ้นขึ้น 10%',
  'iv-down-20': 'ความผันผวนลด 20%',
  'iv-up-20': 'ความผันผวนเพิ่ม 20%',
  'rate-down-100bp': 'ดอกเบี้ยลด 1%',
  'rate-up-100bp': 'ดอกเบี้ยเพิ่ม 1%',
  'dividend-up-100bp': 'เงินปันผลเพิ่ม 1%',
};
const strategySideLabels: Record<string, string> = { call: 'ฝั่ง Call', put: 'ฝั่ง Put', portfolio: 'ทั้งพอร์ต' };
const strategyStatusLabels: Record<string, string> = { available: 'มีคะแนน', unavailable: 'ยังไม่มีคะแนน' };

const greekHelpers: Record<string, string> = {
  delta: 'ราคาสัญญาเปลี่ยนเมื่อหุ้นขยับ $1',
  gamma: 'การเปลี่ยนแปลงของ Delta',
  theta: 'มูลค่าที่ลดลงจากเวลาโดยประมาณต่อวัน',
  vega: 'ผลกระทบจาก IV เปลี่ยน 1%',
  rho: 'ผลกระทบจากอัตราดอกเบี้ยเปลี่ยน 1%',
};

/** Says which canonical risk capital the percentage is measured against. */
function profitLossPercentBasis(initialRisk: number | null): string {
  return initialRisk === null
    ? 'สถานะนี้ไม่มีขอบเขตเงินเสี่ยงที่เป็นจำนวนจำกัดมากกว่า 0 จึงคิดเป็นเปอร์เซ็นต์ไม่ได้'
    : 'เปอร์เซ็นต์วัดเทียบกับเงินเสี่ยงเริ่มต้นเดียวกับขาดทุนสูงสุดและคะแนนสถานการณ์';
}

const auditStatusLabels: Record<string, string> = { matched: 'ตรงกัน', mismatch: 'พบส่วนต่าง', unavailable: 'ข้อมูลไม่พอ' };

interface ResultDisplayProps {
  currency: ResultCurrency;
  fxQuote: FxQuote | null;
  fxState: 'loading' | 'ready' | 'unavailable';
  onCurrencyChange: (currency: ResultCurrency) => void;
}

function toneClass(state: ProfitLossState): string {
  return state === 'profit' ? 'text-[var(--positive)]' : state === 'loss' ? 'text-[var(--negative)]' : 'text-[var(--text)]';
}
const amountTone = (amount: number) => toneClass(profitLossState(amount));

function ResultCurrencyControl({ currency, fxQuote, fxState, onCurrencyChange }: ResultDisplayProps) {
  const thbAvailable = fxState === 'ready' && fxQuote !== null;
  return <div className="inline-flex shrink-0 rounded-full bg-[var(--surface-elevated)] p-0.5" role="group" aria-label="สกุลเงินผลลัพธ์" data-testid="result-currency-control">
    {(['USD', 'THB'] as const).map((item) => <button key={item} type="button" aria-pressed={currency === item} disabled={item === 'THB' && !thbAvailable} onClick={() => onCurrencyChange(item)} className={`min-h-11 rounded-full px-3 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${currency === item ? 'bg-[var(--surface-selected)] text-[var(--text)]' : 'text-[var(--text-muted)]'} disabled:cursor-not-allowed disabled:opacity-40`}>{item}</button>)}
  </div>;
}

/** Only in baht: which rate the display conversion used. */
function RateLine({ currency, fxQuote }: Pick<ResultDisplayProps, 'currency' | 'fxQuote'>) {
  if (currency !== 'THB' || !fxQuote) return null;
  return <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">1 USD = {Number(fxQuote.rate).toFixed(2)} THB{fxQuote.stale ? ' · อัตราเก่า' : ''} · อัตรา ณ {formatTimestamp(fxQuote.asOf)} · ระบบคำนวณเป็นดอลลาร์เสมอ แล้วแปลงเป็นบาทตอนแสดงผล</p>;
}

function AnswerFact({ label, value, note, tone = 'text-[var(--text)]', testId }: { label: string; value: string; note?: string; tone?: string; testId?: string }) {
  return <div className="min-w-0" data-testid={testId}><p className="text-xs text-[var(--text-muted)]">{label}</p><p className={`mt-0.5 break-words text-sm font-bold tabular-nums sm:text-base ${tone}`}>{value}</p>{note && <p className="text-xs tabular-nums text-[var(--text-muted)]">{note}</p>}</div>;
}

export function WhatIfAnswer({ workspace, valuation, decomposition, updating, savedPrice = false, currency, fxQuote, fxState, onCurrencyChange }: { workspace: SimulationWorkspace; valuation: WhatIfResult; decomposition: WhatIfDecomposition | null; updating: boolean; savedPrice?: boolean } & ResultDisplayProps) {
  const usdThbRate = fxQuote ? Number(fxQuote.rate) : null;
  const scenario = workspace.scenarios[0];
  const state = profitLossState(valuation.projectedPnL);
  const firstBreakEven = valuation.breakEvenPrices[0];
  const breakEvenDistance = firstBreakEven !== undefined && workspace.underlyingPrice ? formatSignedPercent((firstBreakEven / workspace.underlyingPrice - 1) * 100) : null;
  return <section className={panel} aria-busy={updating} data-testid="what-if-results" data-decomposition-status={decomposition ? 'available' : 'refreshing'} data-current-value={valuation.currentValue} data-simulated-value={valuation.simulatedValue} data-change-from-current={valuation.changeFromCurrent} data-cost-basis={valuation.costBasis} data-projected-pnl={valuation.projectedPnL} data-initial-risk={valuation.initialRisk ?? ''} data-max-loss={valuation.maxLoss ?? ''} data-return-pct={valuation.returnPct ?? ''} data-break-even-count={valuation.breakEvenPrices.length}>
    <div className="flex min-w-0 items-start justify-between gap-3">
      <p className="min-w-0 pt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{`ถ้า ${workspace.symbol} อยู่ที่ $${formatResultNumber(scenario.targetPrice)} วันที่ ${formatThaiDateOnly(scenario.valuationDate)}`}</p>
      <ResultCurrencyControl currency={currency} fxQuote={fxQuote} fxState={fxState} onCurrencyChange={onCurrencyChange} />
    </div>
    <div className={`motion-safe:transition-opacity ${updating ? 'opacity-50' : ''}`}>
      <div role="status" aria-label={buildProfitLossSummary(valuation.projectedPnL, valuation.initialRisk, currency, usdThbRate)} className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <p className={`break-words text-4xl font-extrabold leading-tight tabular-nums tracking-tight md:text-5xl ${toneClass(state)}`}>{formatResultMoney(valuation.projectedPnL, currency, usdThbRate, true)}</p>
        {valuation.returnPct !== null && <p className={`text-base font-bold tabular-nums ${toneClass(state)}`}>{formatSignedPercent(valuation.returnPct)}</p>}
      </div>
      <p className="mt-0.5 text-xs text-[var(--text-muted)]">{state === 'profit' ? 'กำไรโดยประมาณ หักต้นทุนแล้ว' : state === 'loss' ? 'ขาดทุนโดยประมาณ หักต้นทุนแล้ว' : 'เท่าทุนโดยประมาณ หักต้นทุนแล้ว'}</p>
      <div className="mt-4 grid min-w-0 grid-cols-3 gap-3 border-t border-[var(--hairline)] pt-3">
        <AnswerFact label="คุ้มทุนที่" value={valuation.breakEvenPrices.map((value) => `$${formatResultNumber(value)}`).join(', ') || 'ไม่มีข้อมูล'} note={breakEvenDistance ? `${breakEvenDistance} ${savedPrice ? 'จากตอนบันทึก' : 'จากตอนนี้'}` : undefined} testId="break-even-values" />
        <AnswerFact label="เสียได้มากสุด" value={valuation.unlimitedLoss ? 'ไม่จำกัด' : formatResultMoney(-(valuation.maxLoss ?? Number.NaN), currency, usdThbRate, true)} tone="text-[var(--negative)]" />
        <AnswerFact label="ได้มากสุด" value={valuation.unlimitedProfit ? 'ไม่จำกัด' : formatResultMoney(valuation.maxProfit ?? Number.NaN, currency, usdThbRate, true)} tone="text-[var(--positive)]" />
      </div>
    </div>
    <RateLine currency={currency} fxQuote={fxQuote} />
  </section>;
}

/** Profit and loss at expiry across stock prices, green above zero and red below. */
const axisTick = { fontSize: 12, fill: 'var(--text-muted)' };
const tooltipStyle = {
  contentStyle: { background: 'var(--surface-elevated)', border: '1px solid var(--border-strong)', borderRadius: 12, fontSize: 12 },
  labelStyle: { color: 'var(--text-secondary)' },
  itemStyle: { color: 'var(--text)' },
};

/**
 * The part of the payoff worth looking at. The server returns prices from zero to
 * three times spot, which squeezes the strikes and the break-even into a sliver.
 * Only the visible range changes: the edges are read off the same straight lines.
 */
export function visiblePayoff(points: WhatIfResult['payoff'], marks: Array<number | null>): WhatIfResult['payoff'] {
  const known = marks.filter((mark): mark is number => mark !== null && Number.isFinite(mark) && mark > 0);
  if (points.length < 2 || !known.length) return points;
  const low = Math.max(points[0].price, Math.min(...known) * 0.8);
  const high = Math.min(points[points.length - 1].price, Math.max(...known) * 1.2);
  const at = (price: number) => {
    const next = Math.max(1, points.findIndex((point) => point.price >= price));
    const [left, right] = [points[next - 1], points[next]];
    const share = right.price === left.price ? 0 : (price - left.price) / (right.price - left.price);
    return { price, profitLoss: left.profitLoss + (right.profitLoss - left.profitLoss) * share };
  };
  const inside = points.filter((point) => point.price > low && point.price < high);
  return inside.length < 2 ? points : [at(low), ...inside, at(high)];
}

export function PayoffChart({ valuation, strikes, spot, savedPrice = false, target, currency, usdThbRate }: { valuation: WhatIfResult; strikes: number[]; spot: number | null; savedPrice?: boolean; target: number; currency: ResultCurrency; usdThbRate: number | null }) {
  const payoff = useMemo(() => visiblePayoff(valuation.payoff, [spot, target, ...valuation.breakEvenPrices, ...strikes]).map((point) => ({ ...point, profitLoss: convertUsdForDisplay(point.profitLoss, currency, usdThbRate) ?? point.profitLoss })), [currency, spot, strikes, target, usdThbRate, valuation.breakEvenPrices, valuation.payoff]);
  const values = payoff.map((point) => point.profitLoss);
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const zero = top === bottom ? 0.5 : top / (top - bottom);
  return <section className={`${panel} overflow-hidden`} data-testid="payoff-chart">
    <h3 className="text-base font-bold text-[var(--text)]">กำไร/ขาดทุนตามราคาหุ้น ณ วันหมดอายุ</h3>
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
      <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[var(--warning)]" />{savedPrice ? 'ราคาตอนบันทึก' : 'ราคาตอนนี้'}</span>
      <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[var(--accent)]" />ราคาที่ลอง</span>
      <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[var(--text-muted)]" />จุดคุ้มทุน</span>
    </div>
    <div className="mt-3 h-56 min-w-0 sm:h-64" role="img" aria-label="กราฟกำไรและขาดทุน ณ วันหมดอายุ แกนนอนเป็นราคาหุ้น"><ResponsiveContainer width="100%" height="100%"><AreaChart data={payoff} margin={{ top: 4, left: 0, right: 8, bottom: 0 }}>
      <defs>
        <linearGradient id="simulator-payoff-fill" x1="0" y1="0" x2="0" y2="1"><stop offset={zero} stopColor="var(--positive)" stopOpacity={0.22} /><stop offset={zero} stopColor="var(--negative)" stopOpacity={0.22} /></linearGradient>
        <linearGradient id="simulator-payoff-line" x1="0" y1="0" x2="0" y2="1"><stop offset={zero} stopColor="var(--positive)" /><stop offset={zero} stopColor="var(--negative)" /></linearGradient>
      </defs>
      <CartesianGrid stroke="var(--hairline)" vertical={false} />
      <XAxis dataKey="price" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(value) => `$${formatResultNumber(Number(value), 0)}`} tick={axisTick} tickLine={false} axisLine={false} minTickGap={24} />
      <YAxis width={56} tickFormatter={(value) => formatResultNumber(Number(value), 0)} tick={axisTick} tickLine={false} axisLine={false} />
      <Tooltip {...tooltipStyle} labelFormatter={(value) => `$${formatResultNumber(Number(value))}`} formatter={(value) => [formatResultNumber(Number(value)), `กำไร/ขาดทุน (${currency})`]} />
      <ReferenceLine y={0} stroke="var(--border-strong)" />
      {spot !== null && <ReferenceLine x={spot} stroke="var(--warning)" ifOverflow="hidden" />}
      <ReferenceLine x={target} stroke="var(--accent)" ifOverflow="hidden" />
      {valuation.breakEvenPrices.map((value) => <ReferenceLine key={value} x={value} stroke="var(--text-muted)" strokeDasharray="4 4" />)}
      <Area dataKey="profitLoss" name="กำไร/ขาดทุน" dot={false} stroke="url(#simulator-payoff-line)" strokeWidth={2} fill="url(#simulator-payoff-fill)" baseValue={0} isAnimationActive={false} />
    </AreaChart></ResponsiveContainer></div>
  </section>;
}

export function WhatIfDetails({ workspace, valuation, decomposition, sensitivity, savedPrice = false, currency, fxQuote }: { workspace: SimulationWorkspace; savedPrice?: boolean; valuation: WhatIfResult; decomposition: WhatIfDecomposition | null; sensitivity: { delta: number; theta: number } } & Pick<ResultDisplayProps, 'currency' | 'fxQuote'>) {
  const usdThbRate = fxQuote ? Number(fxQuote.rate) : null;
  const priceImpact = decomposition?.priceImpact ?? null;
  const timeImpact = decomposition?.timeImpact ?? null;
  const ivImpact = decomposition?.ivImpact ?? null;
  const audit = auditResultReconciliation({
    currentValue: valuation.currentValue,
    simulatedValue: valuation.simulatedValue,
    changeFromCurrent: valuation.changeFromCurrent,
    initialCostOrCredit: valuation.costBasis,
    projectedProfitLoss: valuation.projectedPnL,
    priceImpact,
    timeDecayImpact: timeImpact,
    ivImpact,
    deltaEstimate: sensitivity.delta,
  });
  const reconciled = audit.valueChange.status === 'matched'
    && audit.projectedProfitLoss.status === 'matched'
    && audit.impactDecomposition.status === 'matched';
  const reconciliationMessage = reconciled
    ? 'ตรวจสอบแล้ว ตัวเลขทุกส่วนสอดคล้องกัน'
    : audit.impactDecomposition.status === 'unavailable'
      ? 'ยังตรวจสอบที่มาของกำไร/ขาดทุนไม่ได้ เพราะข้อมูลบางส่วนยังไม่ครบ'
      : 'พบส่วนต่างเล็กน้อยจากการตรวจสอบ ดูได้ที่ “ผลอื่น ๆ”';
  const impact = (amount: number | null) => ({ value: amount === null ? 'ไม่มีข้อมูล' : formatResultMoney(amount, currency, usdThbRate, true), toneClass: amount === null ? undefined : amountTone(amount) });
  return <div className="grid min-w-0 items-start gap-4 [&>*]:min-w-0 lg:grid-cols-2" data-testid="result-summary">
    {decomposition ? <MetricGroup title="ที่มาของกำไร/ขาดทุน" testId="result-group-estimate-details" summary={savedPrice ? `${workspace.symbol} จากราคาตอนบันทึกไปถึงสถานการณ์ที่ลอง มูลค่าเปลี่ยนเพราะอะไรบ้าง` : `${workspace.symbol} จากราคาตอนนี้ไปถึงสถานการณ์ที่ลอง มูลค่าเปลี่ยนเพราะอะไรบ้าง`}>
      <MetricRow title="ผลจากราคาหุ้น (Price Impact)" {...impact(priceImpact)} helper={PRICE_IMPACT_HELP} />
      <MetricRow title="ผลจากเวลาที่ผ่านไป (Time Decay)" {...impact(timeImpact)} helper={TIME_IMPACT_HELP} />
      <MetricRow title="ผลจาก IV (IV Impact)" {...impact(ivImpact)} helper="ส่วนที่เปลี่ยนไปเพราะตลาดคาดว่าราคาหุ้นจะเหวี่ยงมากขึ้นหรือน้อยลงกว่าเดิม" />
      {audit.impactDecomposition.residual !== null && audit.impactDecomposition.residual !== 0 && <MetricRow title="ผลอื่น ๆ (Other Impact)" {...impact(audit.impactDecomposition.residual)} helper="ส่วนต่างเล็กน้อยที่เหลือจากการแยกผลข้างต้น เกิดจากปัจจัยที่ส่งผลพร้อมกันและการปัดเศษ" />}
      <p className={`mt-3 text-xs ${reconciled ? 'text-[var(--text-muted)]' : 'text-[var(--warning)]'}`} data-testid="reconciliation-status" role="status">{reconciliationMessage}</p>
    </MetricGroup> : <p className={`${panel} text-sm text-[var(--text-muted)]`} role="status">กำลังคำนวณที่มาของกำไร/ขาดทุน…</p>}

    <MetricGroup title="มูลค่าสถานะ" testId="result-group-position-value">
      <MetricRow title="มูลค่าปัจจุบัน (Current Value)" value={formatResultMoney(valuation.currentValue, currency, usdThbRate)} helper="มูลค่าของสถานะนี้ ณ ราคาหุ้นและวันที่ปัจจุบัน ค่าติดลบเกิดได้กับสถานะที่เป็นฝั่งขาย" />
      <MetricRow title="มูลค่าหลังทดลอง (Simulated Value)" value={formatResultMoney(valuation.simulatedValue, currency, usdThbRate)} helper="มูลค่าของสถานะนี้หากสถานการณ์เป็นไปตามที่ทดลองไว้ ยังไม่ได้หักต้นทุนที่จ่ายไปตอนเปิดสถานะ" />
      <MetricRow title="เพิ่ม/ลดจากปัจจุบัน (Change from Current)" {...impact(valuation.changeFromCurrent)} helper="มูลค่าสถานะเพิ่มขึ้นหรือลดลงเท่าไร เมื่อเทียบกับตอนนี้" />
      <MetricRow title="กำไร/ขาดทุนที่คาดจากสถานการณ์ (Projected P&L)" {...impact(valuation.projectedPnL)} helper="กำไรหรือขาดทุนที่คาดว่าจะได้ หากราคาหุ้นและเวลาเป็นไปตามที่ทดลองไว้ รวมค่าธรรมเนียมแล้ว" />
    </MetricGroup>

    <MetricGroup title="เงินที่ใช้และความเสี่ยง" testId="result-group-maximum-risk">
      <MetricRow title="เงินที่จ่ายเริ่มต้น (Initial Debit)" value={formatResultMoney(valuation.initialDebit, currency, usdThbRate)} helper="เงินสดสุทธิที่จ่ายเพื่อเปิดสถานะ รวมค่าธรรมเนียมแล้ว ถ้าเป็นฝั่งที่ได้รับเงิน ค่านี้จะเป็น 0" />
      <MetricRow title="เงินเสี่ยงเริ่มต้น (Initial Risk)" value={valuation.initialRisk === null ? 'ไม่มีขอบเขตจำกัด' : formatResultMoney(valuation.initialRisk, currency, usdThbRate)} helper="ฐานเดียวที่ใช้คำนวณเปอร์เซ็นต์ผลตอบแทน ขาดทุนสูงสุด และคะแนนสถานการณ์" />
      <MetricRow title="กำไรสูงสุด (Max Profit)" value={valuation.unlimitedProfit ? 'ไม่จำกัด' : formatResultMoney(valuation.maxProfit ?? Number.NaN, currency, usdThbRate, true)} toneClass="text-[var(--positive)]" helper="กำไรมากที่สุดที่สถานะนี้เป็นไปได้ ถ้ากำไรเพิ่มได้ไม่สิ้นสุดจะแสดงว่าไม่จำกัด" />
      <MetricRow title="ขาดทุนสูงสุด (Max Loss)" value={valuation.unlimitedLoss ? 'ไม่จำกัด' : formatResultMoney(-(valuation.maxLoss ?? Number.NaN), currency, usdThbRate, true)} toneClass="text-[var(--negative)]" helper="เงินมากที่สุดที่คุณเสียได้จากสถานะนี้ ถ้าขาดทุนเพิ่มได้ไม่สิ้นสุดจะแสดงว่าไม่จำกัด" />
    </MetricGroup>

    <MetricGroup title="ความไวของสัญญา (Greeks)" testId="result-group-greeks" summary="มูลค่าทั้งสถานะไวต่อราคาหุ้น เวลา และความผันผวนแค่ไหน">
      <MetricRow title="Delta ของทั้งสถานะ" value={`${formatResultMoney(valuation.greeks.delta, 'USD', null, true)} ต่อราคาหุ้นเปลี่ยน $1`} helper={DELTA_WHAT_IF_HELP} />
      <MetricRow title="มูลค่าที่ลดลงต่อวัน (Theta)" value={`${formatResultMoney(valuation.greeks.theta, 'USD', null, true)}/วัน`} helper={THETA_PER_DAY_HELP} />
      <MetricRow title="Gamma" value={formatResultNumber(valuation.greeks.gamma, 4)} helper={greekHelpers.gamma} />
      <MetricRow title="Vega" value={formatResultNumber(valuation.greeks.vega, 4)} helper={greekHelpers.vega} />
      <MetricRow title="Rho" value={formatResultNumber(valuation.greeks.rho, 4)} helper={greekHelpers.rho} />
    </MetricGroup>

    <div className="lg:col-span-2"><MetricDisclosure summary="ระบบดูอย่างไร" icon="chevron" className={panel} triggerClassName="min-h-11 text-sm font-semibold text-[var(--text-secondary)]" panelClassName="text-xs text-[var(--text-secondary)]">
      <div className="mt-2 space-y-2 leading-relaxed">
        <p>ระบบเทียบมูลค่าสถานะหลังทดลองกับมูลค่าตอนนี้ แล้วหักต้นทุนที่จ่ายไปตอนเปิดสถานะ จึงได้กำไรหรือขาดทุนที่คาดไว้</p>
        <p>{profitLossPercentBasis(valuation.initialRisk)}</p>
        <p>จากนั้นแยกให้เห็นว่าส่วนไหนมาจากราคาหุ้น ส่วนไหนมาจากเวลาที่ผ่านไป และส่วนไหนมาจากความผันผวน รวมกันแล้วต้องเท่ากับมูลค่าที่เปลี่ยนไปทั้งหมด</p>
        <p>Delta เป็นตัวเลขไว้เทียบเท่านั้น ไม่ถูกนำไปบวกซ้ำในผลรวม</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>ตรวจมูลค่าที่เปลี่ยนไป: {auditStatusLabels[audit.valueChange.status]}</li>
          <li>ตรวจกำไร/ขาดทุน: {auditStatusLabels[audit.projectedProfitLoss.status]}</li>
          <li>ตรวจที่มาของกำไร/ขาดทุน: {auditStatusLabels[audit.impactDecomposition.status]}</li>
        </ul>
      </div>
    </MetricDisclosure></div>
  </div>;
}

/*
  Display-only Thai wording for the engine's classification values. The raw
  classification still drives `tone` and is kept in the label, so a reader who
  wants to audit the score against the library sees the exact same term.
*/
const classificationLabels: Record<string, string> = {
  'Positive Scenario Edge': 'แบบจำลองพบความได้เปรียบเชิงสถิติ (Positive Scenario Edge)',
  'No Positive Edge': 'แบบจำลองไม่พบความได้เปรียบ (No Positive Edge)',
  'No Clear Edge': 'ยังไม่ชัดเจน (No Clear Edge)',
  Neutral: 'ใกล้เคียงกันทั้งสองฝั่ง (Neutral)',
  'Bullish Call Edge': 'ฝั่ง Call ได้เปรียบ (Bullish Call Edge)',
  'Bearish Put Edge': 'ฝั่ง Put ได้เปรียบ (Bearish Put Edge)',
  'Not directly comparable': 'เทียบกันตรง ๆ ไม่ได้ (Not directly comparable)',
  'Score Unavailable': 'ยังไม่มีคะแนน (Score Unavailable)',
};
function classificationLabel(classification: string): string { return classificationLabels[classification] ?? classification; }
const SCORE_CAVEAT = 'คะแนนนี้ไม่ใช่โอกาสชนะและไม่รับประกันผลลัพธ์';

function CallPutScenarioScoreCard({ score }: { score: CallPutScenarioScore | null }) {
  if (!score || score.status === 'unavailable') {
    return <section className="rounded-xl border border-[var(--warning-line)] bg-[var(--warning-soft)] p-4" data-testid="call-put-scenario-score">
      <h3 className="font-semibold text-[var(--text)]">คะแนนความน่าสนใจของสถานการณ์ (Scenario Quality Score)</h3>
      <p className="mt-2 font-medium text-[var(--warning)]">{classificationLabel('Score Unavailable')}</p>
      <p className="mt-1 text-xs text-[var(--text-secondary)]">{presentUnavailableReason(score?.reason, 'ผลที่บันทึกไว้ยังไม่มีคะแนน กรุณากดจำลองใหม่อีกครั้ง')}</p>
      <p className="mt-3 text-xs text-[var(--text-secondary)]">{SCORE_CAVEAT} — เป็นการประเมินภายใต้สมมติฐานของแบบจำลอง ไม่ใช่คำแนะนำซื้อขายและไม่รับประกันผลลัพธ์</p>
    </section>;
  }
  const tone = (classification: string) => classification.includes('Positive') || classification.includes('Bullish') || classification.includes('Bearish')
    ? 'border-[var(--positive-line)] bg-[var(--positive-soft)] text-[var(--positive)]'
    : classification === 'No Positive Edge'
      ? 'border-[var(--negative-line)] bg-[var(--negative-soft)] text-[var(--negative)]'
      : 'border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning)]';
  const summary = score.mode === 'comparison'
    ? score.comparisonClassification ?? 'Not directly comparable'
    : score.strategies[0]?.classification ?? 'Score Unavailable';
  return <section className="min-w-0" data-testid="call-put-scenario-score">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="font-semibold text-[var(--text)]">{score.mode === 'comparison' ? 'เปรียบเทียบฝั่ง Call/Put (Call/Put Comparison)' : 'คะแนนความน่าสนใจของสถานการณ์ (Scenario Quality Score)'}</h3><p className="mt-1 text-xs text-[var(--text-secondary)]">{SCORE_CAVEAT}</p><p className="mt-1 text-xs text-[var(--text-secondary)]">แต่ละฝั่งได้คะแนนของตัวเองจากชุดการจำลองเดียวกัน คะแนนสองฝั่งจึงไม่จำเป็นต้องรวมกันได้ 100</p></div>
      <div className="flex flex-wrap gap-2"><span className="rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-xs text-[var(--text-secondary)]">{driftModeHelp[score.pricingMode === 'risk-neutral' ? 'risk-neutral' : 'forecast'].split(' ')[0]}</span><span className="rounded-full border border-[var(--positive-line)] bg-[var(--positive-soft)] px-2 py-1 text-xs text-[var(--positive)]">ใช้ชุดการจำลองเดียวกันทั้งสองฝั่ง</span></div>
    </div>
    <p className={`mt-3 rounded-lg border p-3 text-sm font-semibold ${tone(summary)}`}>{classificationLabel(summary)}{score.mode === 'comparison' && !score.comparable ? ' · แสดงคะแนนแยกกัน ยังไม่ชี้ว่าฝั่งใดดีกว่า' : ''}</p>
    <div className={`mt-4 grid min-w-0 gap-3 [&>*]:min-w-0 ${score.strategies.length > 1 ? 'lg:grid-cols-2' : ''}`}>
      {score.strategies.map((strategy) => <article key={strategy.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
        <div className="flex items-start justify-between gap-3"><div><p className="font-semibold text-[var(--text)]">{strategy.strategy}</p><p className="mt-1 text-xs text-[var(--text-muted)]">{strategySideLabels[strategy.side] ?? strategy.side} · {strategyStatusLabels[strategy.status] ?? strategy.status}</p></div><div className="text-right"><p className="text-3xl font-bold text-[var(--accent)]">{strategy.edgeScore === null ? 'ไม่มีข้อมูล' : strategy.edgeScore.toFixed(2)}</p><p className="text-xs text-[var(--text-muted)]">คะแนนความได้เปรียบ เต็ม 100</p></div></div>
        <p className={`mt-3 rounded-md border px-2 py-1 text-xs font-semibold ${tone(strategy.classification)}`}>{classificationLabel(strategy.classification)}</p>
        {strategy.status === 'available' && strategy.metrics && strategy.confidence && <>
          <dl className="mt-3 grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 text-xs [&>*]:min-w-0 sm:grid-cols-3">
            <div><dt className="text-[var(--text-muted)]">โอกาสได้กำไร (POP)</dt><dd>{formatResultNumber(strategy.metrics.probabilityOfProfit * 100)}%</dd></div>
            <div><dt className="text-[var(--text-muted)]">กำไร/ขาดทุนเฉลี่ยจากการจำลอง (Expected P&amp;L)</dt><dd>${formatResultNumber(strategy.metrics.expectedPnL)}</dd></div>
            <div><dt className="text-[var(--text-muted)]">ผลตอบแทนคาดหวังต่อเงินที่เสี่ยง (EVR)</dt><dd>{formatResultNumber(strategy.metrics.evr * 100)}%</dd></div>
            <div><dt className="text-[var(--text-muted)]">ผลตอบแทนค่ากลางต่อเงินที่เสี่ยง</dt><dd>{formatResultNumber(strategy.metrics.medianR * 100)}%</dd></div>
            <div><dt className="text-[var(--text-muted)]">ขาดทุนกรณีแย่สุดต่อเงินที่เสี่ยง</dt><dd>{formatResultNumber(strategy.metrics.es95R * 100)}%</dd></div>
            <div><dt className="text-[var(--text-muted)]">อัตราส่วนกำไรต่อขาดทุน</dt><dd>{strategy.metrics.profitFactor === null ? 'ไม่มีข้อมูล' : formatResultNumber(strategy.metrics.profitFactor)}</dd></div>
            <div><dt className="text-[var(--text-muted)]">ความทนเมื่อสถานการณ์เปลี่ยน</dt><dd>{formatResultNumber(strategy.metrics.robustness * 100)}%</dd></div>
            <div><dt className="text-[var(--text-muted)]">ขาดทุนสูงสุด / เงินที่เสี่ยง</dt><dd>${formatResultNumber(strategy.metrics.maxLoss)}</dd></div>
            <div><dt className="text-[var(--text-muted)]">ความน่าเชื่อถือของข้อมูล</dt><dd>{formatResultNumber(strategy.confidence.score)} / 100</dd></div>
          </dl>
          {!strategy.positiveEdge && (() => { const gate = presentEdgeGate(strategy.positiveEdgeReasons); return <div className="mt-3 rounded-md bg-[var(--negative-soft)] p-2 text-xs text-[var(--negative)]" data-testid="positive-edge-gate"><p className="font-semibold">{gate.title}</p><p className="mt-1">{gate.message}</p></div>; })()}
        </>}
        {strategy.reason && <p className="mt-3 text-xs text-[var(--warning)]">{presentUnavailableReason(strategy.reason)}</p>}
        <MetricDisclosure summary="รายละเอียดทางเทคนิคของคะแนนนี้" icon="chevron" className="mt-3 rounded-lg border border-[var(--border)] p-3 text-xs text-[var(--text-secondary)]" panelClassName="text-xs text-[var(--text-secondary)]"><div className="mt-2 space-y-2">
          <p>ค่าสัญญา ${formatResultNumber(strategy.assumptions.premium)} · ค่าธรรมเนียม ${formatResultNumber(strategy.assumptions.fees)} · จำนวนหุ้นต่อสัญญา {strategy.assumptions.multiplier.join(', ')} · จำนวนสัญญา {strategy.assumptions.quantity.join(', ')}</p>
          <p>ที่มาของราคาสัญญา {strategy.assumptions.premiumSources.join(', ')} · ข้อมูล ณ {formatTimestamp(strategy.assumptions.asOf)}</p>
          {strategy.scoreComponents && <p>ที่มาของคะแนน — โอกาสได้กำไร {formatResultNumber(strategy.scoreComponents.pop)} · กำไรที่คาดหวัง {formatResultNumber(strategy.scoreComponents.ev)} · ผลค่ากลาง {formatResultNumber(strategy.scoreComponents.median)} · กรณีแย่ที่สุด {formatResultNumber(strategy.scoreComponents.tail)} · รูปแบบผลตอบแทน {formatResultNumber(strategy.scoreComponents.payoff)} · ความทนเมื่อสถานการณ์เปลี่ยน {formatResultNumber(strategy.scoreComponents.robustness)}</p>}
          {strategy.metrics && <p>ความคลาดเคลื่อนของผล — โอกาสได้กำไร ±{formatResultNumber(strategy.metrics.popStandardError * 100, 4)}% · กำไรที่คาดหวัง ±${formatResultNumber(strategy.metrics.expectedPnLStandardError, 4)} · ช่วงที่เป็นไปได้ 95% อยู่ระหว่าง ${formatResultNumber(strategy.metrics.expectedPnLConfidence95[0])} ถึง ${formatResultNumber(strategy.metrics.expectedPnLConfidence95[1])}</p>}
          {strategy.stressScenarios.length > 0 && <p>ผลตอบแทนต่อเงินที่เสี่ยง เมื่อลองเปลี่ยนสถานการณ์ — {strategy.stressScenarios.map((item) => `${stressScenarioLabels[item.id] ?? item.id}: ${formatResultNumber(item.evr * 100)}%`).join(' · ')}</p>}
          {strategy.confidence && <p>ความน่าเชื่อถือของข้อมูล เต็ม 100 — คุณภาพข้อมูลที่กรอก {formatResultNumber(strategy.confidence.inputQuality.score)} · ความนิ่งเมื่อสถานการณ์เปลี่ยน {formatResultNumber(strategy.confidence.scenarioStability.score)} · ความแม่นของผลจำลอง {formatResultNumber(strategy.confidence.statisticalPrecision.score)} · สภาพคล่องของสัญญา {formatResultNumber(strategy.confidence.liquidityQuality.score)}</p>}
        </div></MetricDisclosure>
      </article>)}
    </div>
    {score.mode === 'comparison' && <div className="mt-3 grid min-w-0 gap-2 rounded-lg border border-[var(--border)] p-3 text-xs [&>*]:min-w-0 sm:grid-cols-3"><p>เทียบกันได้: <strong>{score.comparable ? 'ได้' : 'ยังไม่ได้'}</strong></p><p>คะแนนต่างกัน: <strong>{score.scoreDifference === null ? 'ไม่มีข้อมูล' : formatResultNumber(score.scoreDifference)}</strong></p><p>ความน่าเชื่อถือของการเทียบ: <strong>{score.comparisonConfidence === null ? 'ไม่มีข้อมูล' : formatResultNumber(score.comparisonConfidence)}</strong></p></div>}
    <div className="mt-3 rounded-lg border border-[var(--border)] p-3 text-xs text-[var(--text-secondary)]"><p className="font-semibold text-[var(--text)]">โอกาสทิศทางราคาหุ้น (คิดแยกจากคะแนนกลยุทธ์)</p><p className="mt-1">โอกาสที่ราคาหุ้นจะสูงกว่าราคาตั้งต้น {formatResultNumber(score.marketDirectionProbability.probabilityAboveStartingSpot * 100)}% · โอกาสที่จะถึงหรือเกินราคาเป้าหมาย ${formatResultNumber(score.marketDirectionProbability.targetPrice)} คือ {formatResultNumber(score.marketDirectionProbability.probabilityAtOrAboveTarget * 100)}%</p><p className="mt-1 text-[var(--text-muted)]">ตัวเลขชุดนี้บอกทิศทางของหุ้นอย่างเดียว ไม่ได้ถูกนำไปคิดเป็นคะแนนความได้เปรียบ</p></div>
    <MetricDisclosure summary="ส่วนประกอบของคะแนนและสมมติฐาน (รายละเอียดทางเทคนิค)" icon="chevron" className="mt-4 rounded-lg border border-[var(--border)] p-3 text-xs text-[var(--text-secondary)]" panelClassName="text-xs text-[var(--text-secondary)]">
      <div className="mt-2 space-y-1 leading-relaxed">
        <p>คะแนนความได้เปรียบให้น้ำหนักกับโอกาสได้กำไรมากที่สุด รองลงมาคือกำไรที่คาดหวัง ผลค่ากลาง ความรุนแรงของกรณีแย่ที่สุด รูปแบบผลตอบแทน และความทนเมื่อสถานการณ์เปลี่ยน</p>
        <p>ตัวเลขที่ลงท้ายว่า “ต่อเงินที่เสี่ยง” ทุกตัว วัดเทียบกับขาดทุนสูงสุดของสถานะนี้</p>
        <p>รอบจำลองที่ขอ / ที่สร้างได้ / ที่ใช้ร่วมกันได้ / ที่ตัดทิ้ง: {score.pathSet.requestedPaths.toLocaleString()} / {score.pathSet.generatedPaths.toLocaleString()} / {score.pathSet.commonValidPaths.toLocaleString()} / {score.pathSet.droppedPaths.toLocaleString()}</p>
        <p>ค่าเริ่มสุ่ม {score.pathSet.seed} · ราคาตั้งต้น ${formatResultNumber(score.assumptions.startingSpot)} · ความผันผวน {formatResultNumber(score.assumptions.volatility * 100)}% · แนวโน้ม {formatResultNumber(score.assumptions.drift * 100)}% · อัตราดอกเบี้ย {formatResultNumber(score.assumptions.rate * 100)}% · เงินปันผล {formatResultNumber(score.assumptions.dividendYield * 100)}%</p>
        <p>{driftModeHelp[score.pricingMode === 'risk-neutral' ? 'risk-neutral' : 'forecast']}</p>
      </div>
    </MetricDisclosure>
    <p className="mt-3 text-xs text-[var(--text-secondary)]">เป็นผลจากแบบจำลองภายใต้สมมติฐานที่แสดงไว้ ไม่ใช่คำแนะนำซื้อขายและไม่รับประกันผลลัพธ์</p>
  </section>;
}

export function MonteCarloResults({ workspace, result, scenarioScore, outdated, currency, fxQuote, fxState, onCurrencyChange }: { workspace: SimulationWorkspace; result: MonteCarloDisplayResult; scenarioScore: CallPutScenarioScore | null; outdated: boolean } & ResultDisplayProps) {
  const usdThbRate = fxQuote ? Number(fxQuote.rate) : null;
  const validPaths = typeof result.validPaths === 'number' && Number.isFinite(result.validPaths) ? result.validPaths : result.paths;
  const discardedPaths = typeof result.discardedPaths === 'number' && Number.isFinite(result.discardedPaths) ? result.discardedPaths : Math.max(0, result.paths - validPaths);
  const pnl = useMemo(() => result.histogram.flatMap((bucket) => {
    const lower = convertUsdForDisplay(bucket.lower, currency, usdThbRate);
    const upper = convertUsdForDisplay(bucket.upper, currency, usdThbRate);
    if (lower === null || upper === null) return [];
    return [{ x: (lower + upper) / 2, lower, upper, count: bucket.count }];
  }), [currency, result.histogram, usdThbRate]);
  const terminal = useMemo(() => (result.terminalPriceHistogram ?? []).map((bucket) => ({
    x: (bucket.lower + bucket.upper) / 2,
    lower: bucket.lower,
    upper: bucket.upper,
    count: bucket.count,
  })), [result.terminalPriceHistogram]);
  const terminalReferences = useMemo(() => buildPriceMarkers({
    currentPrice: workspace.underlyingPrice,
    targetPrice: result.targetPrice,
    breakEvenPrices: result.breakEvenPrices,
    format: formatResultNumber,
  }), [result.breakEvenPrices, result.targetPrice, workspace.underlyingPrice]);
  const samples = useMemo(() => {
    const summary = buildPathSummaryData(result.samplePaths);
    const pointCount = summary.length;
    return summary.map((point, step) => {
      const dayOffset = pointCount <= 1 ? 0 : Math.round(step / (pointCount - 1) * workspace.monteCarlo.horizonDays);
      return { ...point, date: addCalendarDays(workspace.valuationDate, dayOffset) };
    });
  }, [result.samplePaths, workspace.monteCarlo.horizonDays, workspace.valuationDate]);
  const formatProbability = (value: number | undefined) => value === undefined || !Number.isFinite(value) || value < 0 || value > 1 ? 'ไม่มีข้อมูล' : `${(value * 100).toFixed(2)}%`;
  const totalFees = workspace.legs.reduce((sum, leg) => sum + leg.fees, 0);
  const p5Pnl = result.percentiles.p5;
  const p50Pnl = result.medianProfitLoss;
  const p95Pnl = result.percentiles.p95;
  const var95Pnl = -result.valueAtRisk.p95;
  const es95Pnl = -result.expectedShortfall.p95;
  const maximumLoss = result.maxLoss === null ? null : -result.maxLoss;
  const closeAboveLabel = formatProbability(result.probabilityClosingAboveTarget);
  const closeBelowLabel = result.probabilityClosingAboveTarget !== undefined
    && result.probabilityClosingBelowTarget !== undefined
    && Number.isFinite(result.probabilityClosingAboveTarget)
    && Number.isFinite(result.probabilityClosingBelowTarget)
    && Math.abs(result.probabilityClosingAboveTarget + result.probabilityClosingBelowTarget - 1) <= 1e-10
    ? `${(100 - Number((result.probabilityClosingAboveTarget * 100).toFixed(2))).toFixed(2)}%`
    : formatProbability(result.probabilityClosingBelowTarget);
  const scenarioScoreValue = scenarioScore?.status === 'available'
    ? scenarioScore.strategies.find((strategy) => strategy.status === 'available' && strategy.edgeScore !== null)?.edgeScore ?? null
    : null;
  const money = (amount: number) => ({ value: formatResultMoney(amount, currency, usdThbRate, true), toneClass: amountTone(amount) });
  const chance = Number.isFinite(result.probabilityOfProfit) ? Math.min(100, Math.max(0, result.probabilityOfProfit * 100)) : 0;
  const breakEvens = result.breakEvenPrices.map((value) => `$${formatResultNumber(value)}`).join(', ') || 'ไม่มีข้อมูล';
  return <div className={`min-w-0 space-y-3 motion-safe:transition-opacity ${outdated ? 'opacity-60' : ''}`} data-testid="monte-carlo-results" data-initial-risk={result.initialRisk ?? ''} data-max-loss={result.maxLoss ?? ''} data-return-pct={result.returnPct ?? ''} data-break-even-count={result.breakEvenPrices.length} data-score-status={scenarioScore?.status ?? 'missing'} data-score-value={scenarioScoreValue ?? ''}>
    <section className={panel} data-testid="monte-carlo-group-summary">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <p className="min-w-0 pt-1 text-sm text-[var(--text-secondary)]">โอกาสได้กำไร (POP)</p>
        <ResultCurrencyControl currency={currency} fxQuote={fxQuote} fxState={fxState} onCurrencyChange={onCurrencyChange} />
      </div>
      <p className="text-4xl font-extrabold leading-tight tabular-nums tracking-tight text-[var(--text)] md:text-5xl">{formatProbability(result.probabilityOfProfit)}</p>
      <div aria-hidden="true" className="mt-3 flex h-2 overflow-hidden rounded-full bg-[var(--negative)]"><span className="bg-[var(--positive)]" style={{ width: `${chance}%` }} /></div>
      <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">{PROBABILITY_OF_PROFIT_HELP}</p>
      <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">จากการจำลอง {validPaths.toLocaleString()} รอบ จากทั้งหมด {result.paths.toLocaleString()} รอบ</p>
      {discardedPaths > 0 && <p className="mt-1 text-xs text-[var(--warning)]">มีการจำลอง {discardedPaths.toLocaleString()} รอบที่ให้ผลผิดปกติ ระบบจึงไม่นำมารวมในผลลัพธ์</p>}
      <div className="mt-4 border-t border-[var(--hairline)] pt-1">
        <MetricRow title="กำไร/ขาดทุนเฉลี่ยจากการจำลอง (Expected P&L)" {...money(result.expectedProfitLoss)} helper="กำไรหรือขาดทุนโดยเฉลี่ยจากทุกรอบที่จำลอง หักต้นทุนและค่าธรรมเนียมแล้ว" />
        <MetricRow title="ค่ากลางกำไร/ขาดทุน (Median P&L)" {...money(p50Pnl)} helper="ผลที่อยู่ตรงกลางเมื่อเรียงทุกรอบจากแย่ไปดี ไม่ใช่ค่าเฉลี่ย ครึ่งหนึ่งของรอบจำลองได้ดีกว่านี้" />
        <MetricRow title="ขาดทุนสูงสุด (Max Loss)" value={maximumLoss === null ? 'ไม่จำกัด' : formatResultMoney(maximumLoss, currency, usdThbRate, true)} toneClass="text-[var(--negative)]" helper="จำนวนเงินมากที่สุดที่สถานะนี้จะขาดทุนได้ ไม่ใช่ผลจากรอบจำลองที่แย่ที่สุดเพียงรอบเดียว" />
        <MetricRow title="ราคาคุ้มทุนต่อหุ้น (Break-even)" value={breakEvens} helper="ราคาหุ้นในวันหมดอายุที่ทำให้คุณไม่กำไรและไม่ขาดทุน" testId="break-even-values" />
      </div>
      <RateLine currency={currency} fxQuote={fxQuote} />
    </section>

    <HistogramChart title={`ผลที่ออกบ่อยแค่ไหน (${currency})`} ariaLabel={`กราฟการกระจายกำไรและขาดทุน จากการจำลอง ${validPaths.toLocaleString()} รอบ แกนนอนเป็นกำไร/ขาดทุน ${currency} แกนตั้งเป็นจำนวนรอบจำลอง`} data={pnl} xAxisLabel={`กำไร/ขาดทุน (${currency})`} referenceXs={[{ value: 0, label: 'จุดคุ้มทุน', color: 'var(--text-muted)', description: 'ไม่กำไรไม่ขาดทุน' }]} />

    <Fold title="กรณีแย่และกรณีดี" hint={`${formatResultMoney(p5Pnl, currency, usdThbRate, true)} ถึง ${formatResultMoney(p95Pnl, currency, usdThbRate, true)}`} testId="monte-carlo-group-risk">
      <MetricRow title="ผลลัพธ์ในกลุ่มกรณีแย่ (P5)" {...money(p5Pnl)} helper="ประมาณ 5% ของการจำลองให้ผลแย่กว่าระดับนี้ ใช้ดูฝั่งที่ไม่เป็นใจ" />
      <MetricRow title="ผลลัพธ์ในกลุ่มกรณีดี (P95)" {...money(p95Pnl)} helper="มีเพียงประมาณ 5% ของการจำลองที่ให้ผลดีกว่าระดับนี้" />
      <MetricRow title={VALUE_AT_RISK_TITLE} {...money(var95Pnl)} helper={VALUE_AT_RISK_HELP} />
      <MetricRow title={EXPECTED_SHORTFALL_TITLE} {...money(es95Pnl)} helper={EXPECTED_SHORTFALL_HELP} />
      <MetricRow title="ผลตอบแทนเฉลี่ย (%)" value={formatSignedPercent(result.returnPct)} helper="กำไร/ขาดทุนเฉลี่ยเทียบกับเงินเสี่ยงเริ่มต้นของสัญญานี้" />
      <MetricRow title="เงินเสี่ยงเริ่มต้น (Initial Risk)" value={result.initialRisk === null ? 'ไม่มีขอบเขตจำกัด' : formatResultMoney(result.initialRisk, currency, usdThbRate)} helper="ฐานเดียวกับที่ใช้ในหน้าลองราคาและคะแนนสถานการณ์" />
    </Fold>
    <Fold title="โอกาสถึงราคาเป้าหมาย" hint={formatProbability(result.probabilityReachingTarget)} testId="monte-carlo-group-target">
      <MetricRow title="โอกาสที่ราคาเคยแตะเป้าหมาย" value={formatProbability(result.probabilityReachingTarget)} helper={TOUCH_TARGET_HELP} />
      <MetricRow title="โอกาสที่ราคาปลายทางถึงเป้าหมาย" value={closeAboveLabel} helper={CLOSE_AT_TARGET_HELP} />
      <MetricRow title="โอกาสที่ราคาปลายทางไม่ถึงเป้าหมาย" value={closeBelowLabel} helper={CLOSE_BELOW_TARGET_HELP} />
      <MetricRow title="โอกาสที่สัญญาจะมีมูลค่าในตัว (ITM)" value={formatProbability(result.probabilityItm)} helper="โอกาสที่ราคาหุ้นในวันเป้าหมายจะเลยราคาใช้สิทธิ การมีมูลค่าในตัวยังไม่ได้แปลว่ากำไร เพราะยังต้องหักค่าสัญญาที่จ่ายไป" />
    </Fold>
    <Fold title="คะแนนความน่าสนใจ" hint={scenarioScoreValue === null ? 'ยังไม่มีคะแนน' : `${scenarioScoreValue.toFixed(0)} / 100`} testId="monte-carlo-group-score"><CallPutScenarioScoreCard score={scenarioScore} /></Fold>
    <Fold title="กราฟราคาหุ้นที่จำลอง" testId="monte-carlo-group-charts">
      <p className="text-xs text-[var(--text-muted)]">กราฟแท่งใช้ผลจากทุกรอบที่จำลอง ส่วนเส้นราคาเป็นเพียงตัวอย่างให้เห็นภาพ ไม่ใช่การทำนายราคา</p>
      <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 [&>*]:min-w-0 xl:grid-cols-2">
        {terminal.length > 0 ? <HistogramChart title="การกระจายราคาหุ้นในวันเป้าหมาย (USD)" ariaLabel={`กราฟการกระจายราคาหุ้นในวันเป้าหมาย จากการจำลอง ${validPaths.toLocaleString()} รอบ แกนนอนเป็นราคาหุ้น USD แกนตั้งเป็นจำนวนรอบจำลอง`} data={terminal} xAxisLabel="ราคาหุ้นในวันเป้าหมาย (USD)" referenceXs={terminalReferences} /> : <p className="text-sm text-[var(--warning)]">ผลที่บันทึกไว้ยังไม่มีกราฟนี้ กรุณากดจำลองใหม่อีกครั้ง</p>}
        <div className="min-w-0 overflow-hidden rounded-xl border border-[var(--border)] p-3" role="group" aria-label={`ช่วงเปอร์เซ็นไทล์ของเส้นทางราคาจากตัวอย่าง ${result.samplePaths.length} เส้น ในการจำลอง ${validPaths} รอบ ตั้งแต่ ${workspace.valuationDate} ถึง ${workspace.scenarios[0].valuationDate}`}>
          <h4 className="break-words text-sm font-semibold">ช่วงเปอร์เซ็นไทล์ของเส้นทางราคา (USD)</h4>
          <p className="mt-1 break-words text-xs text-[var(--text-secondary)]">สรุปตัวอย่างเส้นทางทั้งหมด {result.samplePaths.length.toLocaleString()} เส้นเป็นช่วง P10, P50 และ P90</p>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]" aria-label="ชุดข้อมูลคงที่บนกราฟ">{MONTE_CARLO_PATH_SERIES.map((series) => <span key={series.dataKey}><i className="mr-1 inline-block h-0.5 w-3" style={{ backgroundColor: series.color }} />{series.label}</span>)}</div>
          <div className="mt-2 h-64 min-w-0 sm:h-72"><ResponsiveContainer width="100%" height="100%"><LineChart data={samples} margin={{ bottom: 16, left: 0, right: 8 }}><CartesianGrid stroke="var(--hairline)" vertical={false} /><XAxis dataKey="date" tick={axisTick} tickLine={false} axisLine={false} minTickGap={28} tickFormatter={(value) => new Date(`${value}T00:00:00Z`).toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', timeZone: 'UTC' })} label={{ value: 'วันที่', position: 'insideBottom', offset: -10, fontSize: 12, fill: 'var(--text-muted)' }} /><YAxis width={48} tickFormatter={(value) => `$${formatResultNumber(Number(value), 0)}`} tick={axisTick} tickLine={false} axisLine={false} /><Tooltip {...tooltipStyle} formatter={(value) => `$${formatResultNumber(Number(value))}`} />{MONTE_CARLO_PATH_SERIES.map((series) => <Line key={series.dataKey} dataKey={series.dataKey} name={series.label} dot={false} stroke={series.color} strokeWidth={series.dataKey === 'median' ? 2 : 1.25} strokeOpacity={series.dataKey === 'median' ? 1 : 0.7} isAnimationActive={false} />)}{terminalReferences.map((reference) => <ReferenceLine key={`path-${reference.id}`} y={reference.value} stroke={reference.color} strokeDasharray="4 4" />)}</LineChart></ResponsiveContainer></div>
        </div>
      </div>
    </Fold>
    <Fold title="สมมติฐานที่ใช้ (รายละเอียดทางเทคนิค)" testId="monte-carlo-assumptions"><div className="text-xs text-[var(--text-secondary)]">
        <dl className="mt-3 grid min-w-0 gap-x-6 gap-y-2 [&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-[var(--text-muted)]">แบบจำลองที่ใช้</dt><dd>Geometric Brownian Motion (GBM) · options-simulator-v1</dd></div>
          <div><dt className="text-[var(--text-muted)]">จำนวนรอบจำลอง / ค่าเริ่มสุ่ม</dt><dd>{result.paths.toLocaleString()} / {result.seed}</dd></div>
          <div><dt className="text-[var(--text-muted)]">ราคาหุ้นปัจจุบัน</dt><dd>{workspace.underlyingPrice === null ? 'ไม่มีข้อมูล' : `$${formatResultNumber(workspace.underlyingPrice)} USD`}</dd></div>
          <div><dt className="text-[var(--text-muted)]">วันเป้าหมาย / จำนวนวัน</dt><dd>{workspace.scenarios[0].valuationDate} / {workspace.monteCarlo.horizonDays} วัน</dd></div>
          <div><dt className="text-[var(--text-muted)]">ความผันผวน / แนวโน้ม</dt><dd>{formatResultNumber(workspace.monteCarlo.volatility * 100)}% / {formatResultNumber(workspace.monteCarlo.drift * 100)}%</dd></div>
          <div><dt className="text-[var(--text-muted)]">อัตราดอกเบี้ย / เงินปันผล</dt><dd>{formatResultNumber(workspace.monteCarlo.rate * 100)}% / {formatResultNumber(workspace.monteCarlo.dividendYield * 100)}%</dd></div>
          <div><dt className="text-[var(--text-muted)]">จำนวนสัญญา</dt><dd>{workspace.legs.map((leg, index) => `สัญญาที่ ${index + 1}: ${leg.quantity}`).join(' · ')}</dd></div>
          <div><dt className="text-[var(--text-muted)]">จำนวนหุ้นต่อ 1 สัญญา</dt><dd>{workspace.legs.map((leg, index) => `สัญญาที่ ${index + 1}: ${leg.multiplier}`).join(' · ')}</dd></div>
          <div><dt className="text-[var(--text-muted)]">ค่าธรรมเนียม</dt><dd>รวมใน P&amp;L แล้ว · ${formatResultMoney(totalFees, 'USD', null)}</dd></div>
        </dl>
        <p className="mt-3 text-[var(--text-muted)]">การจำลองเส้นทางราคาใช้แนวโน้ม ความผันผวน และเงินปันผลตามที่แสดงไว้ ส่วนอัตราดอกเบี้ยแสดงไว้เพื่อการตรวจสอบเท่านั้น</p>
    </div></Fold>
    <p className="px-1 text-xs text-[var(--text-muted)]">ผลลัพธ์เป็นความน่าจะเป็นจากสมมติฐาน ไม่ใช่การทำนายราคาที่แน่นอน</p>
  </div>;
}

interface HistogramMarker { value: number; label: string; color: string; description: string }
function HistogramChart({ title, ariaLabel, data, xAxisLabel, referenceXs = [] }: { title: string; ariaLabel: string; data: Array<{ x: number; lower: number; upper: number; count: number }>; xAxisLabel: string; referenceXs?: HistogramMarker[] }) {
  return <div className={`${panel} overflow-hidden`} role="group" aria-label={ariaLabel}>
    <h4 className="break-words text-base font-bold text-[var(--text)]">{title}</h4>
    {referenceXs.length > 0 && <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]" aria-label="เส้นอ้างอิงบนกราฟ">{referenceXs.map((reference, index) => <span key={`${reference.label}-${reference.value}-${index}`} title={reference.description} tabIndex={0}><i className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: reference.color }} />{reference.label}</span>)}</div>}
    <div className="mt-2 h-56 min-w-0 sm:h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ bottom: 20, left: 0, right: 8, top: 8 }}><CartesianGrid stroke="var(--hairline)" vertical={false} /><XAxis dataKey="x" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(value) => formatResultNumber(Number(value), 0)} tick={axisTick} tickLine={false} axisLine={false} minTickGap={24} label={{ value: xAxisLabel, position: 'insideBottom', offset: -12, fontSize: 12, fill: 'var(--text-muted)' }} /><YAxis width={48} allowDecimals={false} tickFormatter={(value) => Number(value).toLocaleString()} tick={axisTick} tickLine={false} axisLine={false} /><Tooltip {...tooltipStyle} cursor={{ fill: 'var(--surface-hover)' }} labelFormatter={(_, payload) => payload?.[0]?.payload ? `${formatResultNumber(payload[0].payload.lower)} – ${formatResultNumber(payload[0].payload.upper)}` : ''} formatter={(value) => [Number(value).toLocaleString(), 'รอบ']} />{referenceXs.map((reference, index) => <ReferenceLine key={`${reference.label}-${reference.value}-${index}`} x={reference.value} stroke={reference.color} strokeDasharray="4 4" />)}<Bar dataKey="count" name="จำนวนรอบจำลอง" fill="var(--accent)" isAnimationActive={false} /></BarChart></ResponsiveContainer></div>
  </div>;
}

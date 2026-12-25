'use client';

/**
 * Up to three strikes side by side, all answering the scenario on screen: same
 * stock price, same day, same number of contracts. Every figure comes from the
 * What-If calculation itself, so choosing a column gives exactly these numbers.
 */
import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { gatedOptionsChainSchema, normalizeGatedOptionsChain, type OptionsChain } from '@/src/lib/market-data/options/contracts';
import { importOptionContract, selectProviderPremium } from '@/src/lib/options-simulator/contract-import';
import { isWhatIfResult } from '@/src/lib/options-simulator/stored-result-contract';
import type { SimulationWorkspace, WhatIfResult } from '@/src/lib/options-simulator/types';
import { MAX_COMPARED_CONTRACTS, prepareWhatIfCalculationInput } from '@/src/lib/options-simulator/validation';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { chip, chipOff, chipOn } from './SimulatorParts';
import { formatResultMoney, formatResultNumber, formatSignedPercent, profitLossState, type ResultCurrency } from './simulator-ux';

const EACH_SIDE = 4;
const DELAY_MS = 600;
const RETRY_SECONDS = 5;

/** The same position on another strike, keeping the scenario, size and side being tried. */
export function comparedWorkspace(base: SimulationWorkspace, chain: OptionsChain, contractSymbol: string): { workspace: SimulationWorkspace; borrowedIv: boolean } | null {
  const next = importOptionContract(base, chain, contractSymbol);
  if (!next || !(next.legs[0].entryPremium > 0)) return null;
  const borrowedIv = !(next.legs[0].impliedVolatility > 0);
  const impliedVolatility = borrowedIv ? base.legs[0].impliedVolatility : next.legs[0].impliedVolatility;
  if (!(impliedVolatility > 0)) return null;
  return {
    borrowedIv,
    workspace: {
      ...next,
      // One stock price for every column, or the difference would not be the strike's.
      underlyingPrice: base.underlyingPrice,
      valuationDate: base.valuationDate,
      scenarios: base.scenarios,
      legs: [{ ...next.legs[0], impliedVolatility }],
      monteCarlo: { ...next.monteCarlo, volatility: impliedVolatility },
    },
  };
}

function toneOf(amount: number): string {
  const state = profitLossState(amount);
  return state === 'profit' ? 'text-[var(--positive)]' : state === 'loss' ? 'text-[var(--negative)]' : 'text-[var(--text)]';
}

export function CompareContracts({ workspace, currency, usdThbRate, onUse }: { workspace: SimulationWorkspace; currency: ResultCurrency; usdThbRate: number | null; onUse: (next: SimulationWorkspace) => void }) {
  const leg = workspace.legs[0];
  const [chain, setChain] = useState<OptionsChain | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [answer, setAnswer] = useState<{ key: string; valuations: WhatIfResult[] } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [retry, setRetry] = useState({ count: 0, delay: DELAY_MS });

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/market/options/chain?${new URLSearchParams({ symbol: workspace.symbol, expiration: leg.expiration }).toString()}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
        const parsed = gatedOptionsChainSchema.safeParse((await response.json() as { data?: unknown }).data);
        if (controller.signal.aborted) return;
        if (!response.ok || !parsed.success) { setLoadState('error'); return; }
        setChain(normalizeGatedOptionsChain(parsed.data)); setLoadState('ready');
      } catch { if (!controller.signal.aborted) setLoadState('error'); }
    })();
    return () => controller.abort();
  }, [attempt, leg.expiration, workspace.symbol]);

  const options = useMemo(() => {
    const all = [...(chain ? leg.kind === 'call' ? chain.calls : chain.puts : [])].filter((item) => selectProviderPremium(item, leg.side) !== null).sort((left, right) => left.strike - right.strike);
    return {
      below: all.filter((item) => item.strike < leg.strike).slice(-EACH_SIDE),
      above: all.filter((item) => item.strike > leg.strike).slice(0, EACH_SIDE),
    };
  }, [chain, leg.kind, leg.side, leg.strike]);
  const offered = [...options.below, ...options.above];
  // Until the reader chooses, the strikes on either side are the useful question.
  const selected = useMemo(() => chosen ?? [options.below.at(-1), options.above[0]].flatMap((item) => item ? [item.contractSymbol] : []), [chosen, options]);

  const columns = useMemo(() => {
    const others = chain ? selected.flatMap((symbol) => { const made = comparedWorkspace(workspace, chain, symbol); return made ? [made] : []; }) : [];
    return [{ workspace, borrowedIv: false, current: true }, ...others.map((item) => ({ ...item, current: false }))]
      .sort((left, right) => left.workspace.legs[0].strike - right.workspace.legs[0].strike);
  }, [chain, selected, workspace]);
  const key = useMemo(() => {
    if (columns.length < 2) return null;
    const inputs = columns.map((column) => prepareWhatIfCalculationInput(column.workspace));
    return inputs.every((input) => input.success) ? JSON.stringify({ inputs: inputs.map((input) => input.success ? input.data : null) }) : null;
  }, [columns]);
  const answeredKey = answer?.key ?? null;

  useEffect(() => {
    if (key === null || key === answeredKey || key === failedKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/option-simulations/compute/compare', { method: 'POST', headers: { 'content-type': 'application/json' }, body: key, signal: controller.signal });
        const payload = await response.json() as { data?: { valuations?: unknown } | null; error?: { retryAfterSeconds?: number } | null };
        if (controller.signal.aborted) return;
        // Asking too often is not the reader's problem to solve: wait and ask again.
        if (response.status === 429) { setRetry((current) => ({ count: current.count + 1, delay: (payload.error?.retryAfterSeconds ?? RETRY_SECONDS) * 1_000 })); return; }
        const valuations = payload.data?.valuations;
        if (!response.ok || !Array.isArray(valuations) || !valuations.every(isWhatIfResult)) { setFailedKey(key); return; }
        setAnswer({ key, valuations }); setRetry((current) => ({ ...current, delay: DELAY_MS }));
      } catch { if (!controller.signal.aborted) setFailedKey(key); }
    }, retry.delay);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [answeredKey, failedKey, key, retry]);

  const toggle = (symbol: string) => setChosen(selected.includes(symbol)
    ? selected.filter((item) => item !== symbol)
    // A third choice replaces the oldest one, so a tap always does something.
    : [...selected, symbol].slice(-(MAX_COMPARED_CONTRACTS - 1)));

  if (loadState === 'loading') return <p role="status" className="flex min-h-11 items-center gap-2 text-sm text-[var(--text-muted)]"><LoaderCircle aria-hidden="true" size={16} className="animate-spin motion-reduce:animate-none" />กำลังโหลดสัญญา…</p>;
  if (loadState === 'error') return <Button variant="outline" className="min-h-11" onClick={() => { setLoadState('loading'); setAttempt((count) => count + 1); }}>โหลดไม่สำเร็จ ลองใหม่</Button>;
  if (offered.length === 0) return <p className="text-sm text-[var(--text-muted)]">ไม่มีราคาใช้สิทธิอื่นให้เทียบในวันหมดอายุนี้</p>;

  const scenario = workspace.scenarios[0];
  const current = key !== null && answeredKey === key;
  // A column added or removed changes what each position means, so old answers are not shown under new headings.
  const valuations = answer && answer.valuations.length === columns.length ? answer.valuations : null;
  // Three columns on a phone have no room for cents on a figure in the hundreds or more.
  const money = (value: number, signed = false) => formatResultMoney(value, currency, usdThbRate, signed, Math.abs(value) >= 100 ? 0 : 2);
  const rows: Array<{ label: string; cell: (index: number, valuation: WhatIfResult) => { text: string; tone?: string; note?: string } }> = [
    { label: 'กำไร/ขาดทุน', cell: (_, valuation) => ({ text: money(valuation.projectedPnL, true), tone: toneOf(valuation.projectedPnL), note: valuation.returnPct === null ? undefined : formatSignedPercent(valuation.returnPct) }) },
    { label: leg.side === 'buy' ? 'เงินที่จ่าย' : 'เงินที่รับ', cell: (index) => { const item = columns[index].workspace.legs[0]; return { text: money(item.entryPremium * item.multiplier * item.quantity) }; } },
    { label: 'คุ้มทุนที่', cell: (_, valuation) => ({ text: valuation.breakEvenPrices.map((value) => `$${formatResultNumber(value)}`).join(', ') || 'ไม่มีข้อมูล' }) },
    { label: 'เสียได้มากสุด', cell: (_, valuation) => ({ text: valuation.unlimitedLoss ? 'ไม่จำกัด' : money(valuation.maxLoss ?? Number.NaN) }) },
    { label: 'ได้มากสุด', cell: (_, valuation) => ({ text: valuation.unlimitedProfit ? 'ไม่จำกัด' : money(valuation.maxProfit ?? Number.NaN) }) },
  ];

  return <div className="min-w-0">
    <p className="text-xs leading-relaxed text-[var(--text-muted)]">{`ทุกสัญญาคิดที่ ${workspace.symbol} $${formatResultNumber(scenario.targetPrice)} วันที่ ${formatThaiDateOnly(scenario.valuationDate)} จำนวน ${leg.quantity} สัญญาเท่ากัน`}</p>
    <h4 className="mt-3 text-xs font-medium text-[var(--text-secondary)]">ราคาใช้สิทธิที่อยากเทียบ เลือกได้ 2 ราคา</h4>
    <div className="mt-2 flex min-w-0 flex-wrap gap-2" data-testid="compare-strikes">{offered.map((item) => <button key={item.contractSymbol} type="button" aria-pressed={selected.includes(item.contractSymbol)} onClick={() => toggle(item.contractSymbol)} className={`${chip} tabular-nums ${selected.includes(item.contractSymbol) ? chipOn : chipOff}`}>${item.strike}</button>)}</div>

    {columns.length > 1 && (key === null || failedKey === key
      ? <div role="alert" className="mt-3 rounded-[var(--radius-control)] bg-[var(--surface-elevated)] p-3 text-sm text-[var(--text-secondary)]"><p>เทียบสัญญาไม่สำเร็จ</p>{key !== null && <Button size="sm" variant="outline" className="mt-2 min-h-11" onClick={() => setFailedKey(null)}>ลองใหม่</Button>}</div>
      : <table aria-busy={!current} className={`mt-3 w-full table-fixed border-collapse motion-safe:transition-opacity ${current ? '' : 'opacity-50'}`} data-testid="compare-table">
        <caption className="sr-only">เทียบผลของแต่ละราคาใช้สิทธิ</caption>
        <thead><tr className="border-b border-[var(--hairline)]"><td className="w-[27%]" />{columns.map((column) => <th key={column.workspace.legs[0].strike} scope="col" className="px-1 py-2 text-right align-top"><span className="block text-sm font-bold tabular-nums text-[var(--text)]">${column.workspace.legs[0].strike}</span>{column.current && <span className="block text-xs font-semibold text-[var(--accent)]">ที่เลือกไว้</span>}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.label} className="border-b border-[var(--hairline)] last:border-b-0"><th scope="row" className="py-2.5 pr-1 text-left text-xs font-medium leading-snug text-[var(--text-secondary)]">{row.label}</th>{columns.map((column, index) => {
          const shown = valuations ? row.cell(index, valuations[index]) : null;
          return <td key={column.workspace.legs[0].strike} className="break-words px-1 py-2.5 text-right align-top text-xs font-bold tabular-nums sm:text-sm">{shown ? <><span className={shown.tone ?? 'text-[var(--text)]'}>{shown.text}</span>{shown.note && <span className="block text-xs font-medium text-[var(--text-muted)]">{shown.note}</span>}</> : <span className="ml-auto block h-4 w-12 rounded bg-[var(--surface-elevated)] motion-safe:animate-pulse" />}</td>;
        })}</tr>)}
        <tr><td />{columns.map((column) => <td key={column.workspace.legs[0].strike} className="px-1 pt-2 text-right">{!column.current && <button type="button" aria-label={`ใช้สัญญาราคาใช้สิทธิ $${column.workspace.legs[0].strike}`} onClick={() => onUse(column.workspace)} className="press min-h-11 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] px-1 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">ใช้ตัวนี้</button>}</td>)}</tr></tbody>
      </table>)}
    {workspace.dataSource === 'portfolio-ledger' && columns.length > 1 && <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">สัญญาที่คุณถือคิดจากต้นทุนของคุณ ส่วนสัญญาอื่นคิดจากราคาตลาดตอนนี้</p>}
    {columns.some((column) => column.borrowedIv) && <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">ใช้ IV ที่คุณกรอกไว้กับทุกสัญญา ของจริงแต่ละราคาใช้สิทธิมี IV ต่างกันได้</p>}
  </div>;
}

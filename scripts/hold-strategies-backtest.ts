/**
 * "Hold, but take some profit" — five long-only holding rules on the same 50
 * stocks (5 sectors × 10), each sector run as its own $1,000 account.
 *
 *   node --import=tsx scripts/hold-strategies-backtest.ts --cache <dir> [--out <dir>]
 *
 * Every parameter below was fixed before the first run; nothing is tuned, so
 * there is no training split to choose on. Two periods are reported instead —
 * 2022-01 → latest (the period every earlier test in this series judged on)
 * and the longest period the indicators allow (≈ 2017-12 → latest).
 *
 *   S1 BUY & HOLD        equal weight on day 1, never trade (the benchmark)
 *   S2 REBALANCE Q       S1, rebalanced back to equal weight at the first open of
 *                        each quarter — systematic profit-taking from winners
 *   S3 TAKE 1/3 AT +30%  S1, but each time a stock closes ≥ 30% above its last
 *                        buy/sell price, sell 1/3 of it at the next open; the cash
 *                        waits (that is what taking profit means)
 *   S4 TREND 200         per stock: hold while the close is above SMA(200), sell at
 *                        the next open after a close below it, buy back at the next
 *                        open after a close above it
 *   S5 TREND + ZONE      70% of each stock follows S4; 30% buys only after a day
 *                        whose low entered the app's nearest Demand zone (engine on
 *                        the 252 bars ending that day) and closed back at/above the
 *                        zone bottom, while above SMA(200); that 30% exits with S4
 *   S5n random timing    S5 with the 30% bought on random eligible days, at the
 *                        same per-stock rate as S5's zone entries (mean of 20
 *                        draws). If S5 ≈ S5n the zones add nothing to the timing.
 *
 * Execution: every decision uses the close of day t and fills at the open of
 * t+1. Fee 0.05% of notional per side (0.10% round trip); a $1-per-order
 * commission is reported separately because a $1,000 account split ten ways
 * makes it 1% of a $100 order. Fractional shares. Prices are split-adjusted but
 * not dividend-adjusted, which understates every strategy and understates the
 * ones that are invested more of the time (S1/S2) the most.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadBars, TEST_FROM, type Bar } from './sr-zone-backtest';
import { SECTOR_UNIVERSE } from './ds-zone-backtest';
import { sma, zoneArrays } from './sr-zone-mean-reversion';

const FEE = 0.0005;
const CAPITAL = 1_000;
const TAKE_PROFIT = 0.3;
const TAKE_FRACTION = 1 / 3;
const CORE_WEIGHT = 0.7;
const NULL_DRAWS = 20;

type Strategy = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S5n';
const STRATEGIES: Array<[Strategy, string]> = [
  ['S1', 'S1 Buy & hold'],
  ['S2', 'S2 Rebalance quarterly'],
  ['S3', 'S3 Take 1/3 at +30%'],
  ['S4', 'S4 Trend SMA200'],
  ['S5', 'S5 Trend + Demand-zone 30%'],
  ['S5n', 'S5n same, random timing'],
];

interface Stock { symbol: string; sector: string; bars: Bar[]; sma200: number[]; zoneLow: number[]; zoneHigh: number[]; index: Map<number, number> }

type Action = { kind: 'buy' } | { kind: 'sell'; fraction: number };
type Rule = 'hold' | 'take' | 'trend' | 'zone' | 'random';

interface Slot { rule: Rule; cash: number; shares: number; ref: number; pending: Action | null; entries: number; eligible: number; rate: number }

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface AccountResult { values: number[]; calendar: number[]; orders: number; exposure: number; zoneEntries: Map<string, { entries: number; eligible: number }> }

function execute(slot: Slot, open: number, commission: number): boolean {
  const action = slot.pending;
  slot.pending = null;
  if (!action) return false;
  if (action.kind === 'buy') {
    const spend = slot.cash - commission;
    if (spend <= 0.01) return false;
    slot.shares += spend / (1 + FEE) / open;
    slot.cash = 0;
    slot.ref = open;
    return true;
  }
  const sold = slot.shares * action.fraction;
  if (sold * open <= 0.01) return false;
  slot.cash += sold * open * (1 - FEE) - commission;
  slot.shares -= sold;
  slot.ref = open;
  return true;
}

function simulate(
  stocks: Stock[], strategy: Strategy, from: number, capital: number, commission: number,
  rates: Map<string, number> | null, seed: number,
): AccountResult {
  const calendar = [...new Set(stocks.flatMap((stock) => stock.bars.filter((bar) => bar.time >= from).map((bar) => bar.time)))].sort((a, b) => a - b);
  const per = capital / stocks.length;
  const random = mulberry32(seed);
  const slotsOf = new Map<string, Slot[]>();
  for (const stock of stocks) {
    const make = (rule: Rule, weight: number): Slot => ({ rule, cash: per * weight, shares: 0, ref: 0, pending: null, entries: 0, eligible: 0, rate: rates?.get(stock.symbol) ?? 0 });
    const slots = strategy === 'S1' || strategy === 'S2' ? [make('hold', 1)]
      : strategy === 'S3' ? [make('take', 1)]
        : strategy === 'S4' ? [make('trend', 1)]
          : [make('trend', CORE_WEIGHT), make(strategy === 'S5' ? 'zone' : 'random', 1 - CORE_WEIGHT)];
    // Day-one orders: buy-and-hold rules buy at the first open; trend rules use the prior close.
    const first = stock.bars.findIndex((bar) => bar.time >= from);
    for (const slot of slots) {
      if (slot.rule === 'hold' || slot.rule === 'take') slot.pending = { kind: 'buy' };
      else if (slot.rule === 'trend' && first > 0 && stock.bars[first - 1].close > stock.sma200[first - 1]) slot.pending = { kind: 'buy' };
    }
    slotsOf.set(stock.symbol, slots);
  }

  const values: number[] = [];
  let orders = 0;
  let exposureSum = 0;
  const lastClose = new Map<string, number>();
  let quarter = -1;

  for (let day = 0; day < calendar.length; day += 1) {
    const time = calendar[day];
    // S2: rebalance at the first open of a new quarter (decided from the calendar alone).
    const date = new Date(time * 1_000);
    const thisQuarter = date.getUTCFullYear() * 4 + Math.floor(date.getUTCMonth() / 3);
    const rebalanceToday = strategy === 'S2' && quarter !== -1 && thisQuarter !== quarter;
    quarter = thisQuarter;

    for (const stock of stocks) {
      const i = stock.index.get(time);
      if (i == null) continue;
      for (const slot of slotsOf.get(stock.symbol)!) if (execute(slot, stock.bars[i].open, commission)) orders += 1;
    }

    if (rebalanceToday) {
      const opens = stocks.map((stock) => { const i = stock.index.get(time); return i == null ? null : stock.bars[i].open; });
      if (opens.every((open) => open != null)) {
        const slots = stocks.map((stock) => slotsOf.get(stock.symbol)![0]);
        const total = slots.reduce((sum, slot, k) => sum + slot.cash + slot.shares * opens[k]!, 0);
        const target = total / stocks.length;
        slots.forEach((slot, k) => {
          const value = slot.cash + slot.shares * opens[k]!;
          const trade = target - value;
          if (Math.abs(trade) < 0.005 * target) return;
          const cost = Math.abs(trade) * FEE + commission;
          slot.shares += trade / opens[k]!;
          slot.cash = 0;
          // Charge the cost to the position so the account total stays consistent.
          slot.shares -= cost / opens[k]!;
          orders += 1;
        });
      }
    }

    let invested = 0;
    let total = 0;
    for (const stock of stocks) {
      const i = stock.index.get(time);
      if (i != null) lastClose.set(stock.symbol, stock.bars[i].close);
      const close = lastClose.get(stock.symbol) ?? 0;
      for (const slot of slotsOf.get(stock.symbol)!) {
        invested += slot.shares * close;
        total += slot.cash + slot.shares * close;
        if (i == null || day === calendar.length - 1) continue;
        const bar = stock.bars[i];
        const above = bar.close > stock.sma200[i];
        const holding = slot.shares > 0;
        if (slot.rule === 'take' && holding && bar.close >= slot.ref * (1 + TAKE_PROFIT)) slot.pending = { kind: 'sell', fraction: TAKE_FRACTION };
        if (slot.rule === 'trend' || slot.rule === 'zone' || slot.rule === 'random') {
          if (holding && !above) slot.pending = { kind: 'sell', fraction: 1 };
          if (slot.rule === 'trend' && !holding && above) slot.pending = { kind: 'buy' };
        }
        if ((slot.rule === 'zone' || slot.rule === 'random') && !holding && above) {
          slot.eligible += 1;
          const inZone = Number.isFinite(stock.zoneLow[i]) && bar.low <= stock.zoneHigh[i] && bar.close >= stock.zoneLow[i];
          const fire = slot.rule === 'zone' ? inZone : random() < slot.rate;
          if (fire) { slot.pending = { kind: 'buy' }; slot.entries += 1; }
        }
      }
    }
    values.push(total);
    exposureSum += total > 0 ? invested / total : 0;
  }

  const zoneEntries = new Map<string, { entries: number; eligible: number }>();
  for (const stock of stocks) {
    const tranche = slotsOf.get(stock.symbol)![1];
    if (tranche) zoneEntries.set(stock.symbol, { entries: tranche.entries, eligible: tranche.eligible });
  }
  return { values, calendar, orders, exposure: exposureSum / Math.max(1, calendar.length), zoneEntries };
}

interface Metrics { final: number; cagr: number; maxDd: number; calmar: number; exposure: number; orders: number; finalCommission: number }

function metrics(values: number[], calendar: number[], capital: number): Pick<Metrics, 'final' | 'cagr' | 'maxDd' | 'calmar'> {
  let peak = capital;
  let maxDd = 0;
  for (const value of values) { peak = Math.max(peak, value); maxDd = Math.min(maxDd, value / peak - 1); }
  const final = values[values.length - 1];
  const years = (calendar[calendar.length - 1] - calendar[0]) / (365.25 * 86_400);
  const cagr = (final / capital) ** (1 / years) - 1;
  return { final, cagr, maxDd, calmar: maxDd < 0 ? cagr / -maxDd : Number.POSITIVE_INFINITY };
}

function run(stocks: Stock[], strategy: Strategy, from: number, capital: number): { metrics: Metrics; zoneEntries: AccountResult['zoneEntries'] } {
  let rates: Map<string, number> | null = null;
  let zoneEntries = new Map<string, { entries: number; eligible: number }>();
  if (strategy === 'S5n') {
    // Rate = the zone rule's entries per eligible day for each stock, same period.
    zoneEntries = simulate(stocks, 'S5', from, capital, 0, null, 1).zoneEntries;
    rates = new Map([...zoneEntries].map(([symbol, value]) => [symbol, value.eligible > 0 ? value.entries / value.eligible : 0]));
    const draws = Array.from({ length: NULL_DRAWS }, (_, k) => ({
      free: simulate(stocks, 'S5n', from, capital, 0, rates, 100 + k),
      paid: simulate(stocks, 'S5n', from, capital, 1, rates, 100 + k),
    }));
    const calendar = draws[0].free.calendar;
    const average = (pick: 'free' | 'paid') => calendar.map((_, day) => draws.reduce((sum, draw) => sum + draw[pick].values[day], 0) / NULL_DRAWS);
    const free = average('free');
    const paid = average('paid');
    return {
      metrics: {
        ...metrics(free, calendar, capital),
        exposure: draws.reduce((sum, draw) => sum + draw.free.exposure, 0) / NULL_DRAWS,
        orders: draws.reduce((sum, draw) => sum + draw.free.orders, 0) / NULL_DRAWS,
        finalCommission: paid[paid.length - 1],
      },
      zoneEntries,
    };
  }
  const free = simulate(stocks, strategy, from, capital, 0, rates, 1);
  const paid = simulate(stocks, strategy, from, capital, 1, rates, 1);
  return {
    metrics: { ...metrics(free.values, free.calendar, capital), exposure: free.exposure, orders: free.orders, finalCommission: paid.values[paid.values.length - 1] },
    zoneEntries: free.zoneEntries,
  };
}

const f = (value: number, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : '—');
const pct = (value: number) => `${f(value * 100)}%`;
const usd = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`;

async function main() {
  const args = process.argv.slice(2);
  const cacheIndex = args.indexOf('--cache');
  if (cacheIndex < 0) throw new Error('usage: --cache <dir> [--out <dir>]');
  const cacheDir = args[cacheIndex + 1];
  const outIndex = args.indexOf('--out');
  const outDir = outIndex >= 0 ? args[outIndex + 1] : null;

  const stocks: Stock[] = [];
  for (const [sector, symbols] of Object.entries(SECTOR_UNIVERSE)) {
    for (const symbol of symbols) {
      const bars = await loadBars(symbol, cacheDir);
      const zones = await zoneArrays(symbol, bars, cacheDir);
      stocks.push({
        symbol, sector, bars,
        sma200: sma(bars.map((bar) => bar.close), 200),
        zoneLow: zones.low, zoneHigh: zones.high,
        index: new Map(bars.map((bar, i) => [bar.time, i])),
      });
      process.stderr.write(`${symbol} `);
    }
  }
  process.stderr.write('\n');

  // Longest period: from the first day every stock has SMA(200) and a zone window.
  const longest = Math.max(...stocks.map((stock) => stock.bars[252]?.time ?? Number.POSITIVE_INFINITY));
  const iso = (time: number) => new Date(time * 1_000).toISOString().slice(0, 10);
  const lastTime = Math.max(...stocks.map((stock) => stock.bars[stock.bars.length - 1].time));
  const lines: string[] = ['# Holding rules with profit-taking — $1,000 per sector account', ''];
  lines.push('Every parameter fixed before the first run (30% / one third / SMA200 / quarterly / 70-30). Fills at the next open; fee 0.10% round trip; fractional shares; split-adjusted, dividends NOT included.', '');

  const accounts: Array<[string, Stock[]]> = [
    ...Object.keys(SECTOR_UNIVERSE).map((sector): [string, Stock[]] => [sector, stocks.filter((stock) => stock.sector === sector)]),
    ['ALL 50', stocks],
  ];

  for (const [periodLabel, from] of [[`Period A: ${iso(TEST_FROM)} → ${iso(lastTime)} (same period as the zone tests)`, TEST_FROM], [`Period B: ${iso(longest)} → ${iso(lastTime)} (longest available)`, longest]] as const) {
    lines.push(`## ${periodLabel}`, '');
    const table = new Map<string, Map<Strategy, Metrics>>();
    let zoneStats = { entries: 0, eligible: 0 };
    for (const [account, members] of accounts) {
      const results = new Map<Strategy, Metrics>();
      for (const [strategy] of STRATEGIES) {
        const result = run(members, strategy, from, CAPITAL);
        results.set(strategy, result.metrics);
        if (strategy === 'S5' && account === 'ALL 50') {
          for (const value of result.zoneEntries.values()) { zoneStats.entries += value.entries; zoneStats.eligible += value.eligible; }
        }
      }
      table.set(account, results);
    }
    lines.push('| account | strategy | final | CAGR | max drawdown | CAGR ÷ |max DD| | time invested | orders | final with $1/order |', '|---|---|---|---|---|---|---|---|---|');
    for (const [account] of accounts) {
      for (const [strategy, label] of STRATEGIES) {
        const m = table.get(account)!.get(strategy)!;
        lines.push(`| ${account} | ${label} | **${usd(m.final)}** | ${pct(m.cagr)} | ${pct(m.maxDd)} | ${f(m.calmar, 2)} | ${pct(m.exposure)} | ${f(m.orders, 0)} | ${usd(m.finalCommission)} |`);
      }
    }
    lines.push('');
    lines.push('### Scoreboard against buy & hold (5 sector accounts)', '');
    lines.push('| strategy | sectors with more profit than B&H | sectors with better CAGR÷DD than B&H | sectors with smaller drawdown | ALL 50: final vs B&H | ALL 50: max DD vs B&H |', '|---|---|---|---|---|---|');
    const sectors = Object.keys(SECTOR_UNIVERSE);
    for (const [strategy, label] of STRATEGIES.slice(1)) {
      const better = (pick: (m: Metrics) => number, higher: boolean) => sectors.filter((sector) => {
        const s = pick(table.get(sector)!.get(strategy)!);
        const b = pick(table.get(sector)!.get('S1')!);
        return higher ? s > b : s < b;
      }).length;
      const all = table.get('ALL 50')!;
      lines.push(`| ${label} | ${better((m) => m.final, true)}/5 | ${better((m) => m.calmar, true)}/5 | ${better((m) => -m.maxDd, false)}/5 | ${usd(all.get(strategy)!.final)} vs ${usd(all.get('S1')!.final)} | ${pct(all.get(strategy)!.maxDd)} vs ${pct(all.get('S1')!.maxDd)} |`);
    }
    const s5 = table.get('ALL 50')!.get('S5')!;
    const s5n = table.get('ALL 50')!.get('S5n')!;
    lines.push('', `Zone timing check (ALL 50): S5 ${usd(s5.final)} / DD ${pct(s5.maxDd)} vs random timing ${usd(s5n.final)} / DD ${pct(s5n.maxDd)}. Zone entries: ${zoneStats.entries} on ${zoneStats.eligible} eligible stock-days.`, '');
    zoneStats = { entries: 0, eligible: 0 };
  }

  const report = lines.join('\n');
  console.log(report);
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'hold-strategies-report.md'), report);
  }
}

if (process.argv[1]?.includes('hold-strategies-backtest')) {
  main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}

/**
 * Does a daily zone that lines up with a WEEKLY zone hold better than chance?
 *
 * Decided before any result was seen:
 *   - Weekly bars are built from the same daily bars, and only weeks that had
 *     finished by the publication day are used. The weekly engine is the daily
 *     one, unchanged.
 *   - A daily zone is "aligned" when it overlaps a weekly zone on the same side
 *     of that day's close.
 *   - The two free choices (weeks of history, overlap needed) are picked on tune
 *     tickers before 2022 only, by the largest edge with at least 300 touches.
 *   - The label ships only if, on holdout tickers from 2022 on, the aligned
 *     zones' edge over their matched random zones is at least 2 points AND its
 *     95% interval (block bootstrap by ticker × quarter) stays above zero.
 *
 *   node --import=tsx scripts/sr-weekly-zone-backtest.ts --cache <dir> --shard 0/3 --out part0.json
 *   node --import=tsx scripts/sr-weekly-zone-backtest.ts --report part0.json part1.json part2.json
 */

import { readFile, writeFile } from 'node:fs/promises';
import { classifySupplyDemandZones, detectSupplyDemandZones, type ZoneBar } from '@/src/lib/analytics/supply-demand';
import { HEADER, UNIVERSE, backtestSymbol, loadBars, pct, rate, row, type Bar, type ZoneEvent } from './sr-zone-backtest';

const WEEKS = [104, 156] as const;
/** Share of the daily zone's height the weekly zone must cover; 0 is any overlap. */
const OVERLAPS = [0, 0.5] as const;
const VARIANTS = WEEKS.flatMap((weeks) => OVERLAPS.map((overlap) => ({ weeks, overlap, key: `${weeks}w/${overlap}` })));
const MIN_WEEKS = 52;
const MIN_TUNE_TOUCHES = 300;
const MIN_EDGE = 0.02;
const RESAMPLES = 4_000;

type Tagged = Pick<ZoneEvent, 'symbol' | 'sector' | 'tickerSplit' | 'period' | 'role' | 'outcome' | 'strong' | 'control'>
  & { block: string; aligned: Record<string, boolean> };

const DAY = 86_400;
/** Monday-based week number of a US daily bar. */
const weekOf = (time: number) => Math.floor((time / DAY + 3) / 7);

/** Weekly bars, each with the index of the first daily bar AFTER the week: when it became known. */
function weeklyBars(bars: readonly Bar[]): Array<ZoneBar & { knownFrom: number }> {
  const out: Array<ZoneBar & { knownFrom: number }> = [];
  bars.forEach((bar, index) => {
    const last = out.at(-1);
    if (last && weekOf(last.time) === weekOf(bar.time)) {
      last.high = Math.max(last.high, bar.high);
      last.low = Math.min(last.low, bar.low);
      last.close = bar.close;
      last.knownFrom = index + 1;
    } else out.push({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, knownFrom: index + 1 });
  });
  return out;
}

function tag(events: readonly ZoneEvent[], bars: readonly Bar[]): Tagged[] {
  const weekly = weeklyBars(bars);
  const cache = new Map<string, Array<{ low: number; high: number; role: string }>>();
  const zonesAt = (t: number, weeks: number) => {
    const key = `${t}:${weeks}`;
    const hit = cache.get(key);
    if (hit) return hit;
    // The bar after the week's last one must exist by t, or the week might still
    // be running. On a Friday that leaves the current week out: late, never early.
    const known = weekly.filter((week) => week.knownFrom <= t).slice(-weeks);
    const result = known.length < MIN_WEEKS ? null : classifySupplyDemandZones(detectSupplyDemandZones(known), bars[t].close);
    const zones = result?.status === 'available' ? result.zones.map(({ low, high, role }) => ({ low, high, role })) : [];
    cache.set(key, zones);
    return zones;
  };
  return events.map((event) => {
    const { low, high, index } = event.published;
    const aligned = Object.fromEntries(VARIANTS.map(({ weeks, overlap, key }) => [key, zonesAt(index, weeks).some((zone) => {
      const shared = Math.min(high, zone.high) - Math.max(low, zone.low);
      return zone.role === event.role && shared > 0 && shared / (high - low) >= overlap;
    })]));
    const date = new Date(bars[index].time * 1_000);
    const { symbol, sector, tickerSplit, period, role, outcome, strong, control } = event;
    return { symbol, sector, tickerSplit, period, role, outcome, strong, control, aligned, block: `${symbol}:${date.getUTCFullYear()}Q${Math.floor(date.getUTCMonth() / 3)}` };
  });
}

const edge = (events: readonly Tagged[]) => rate(events.filter((event) => !event.control)).accuracy
  - rate(events.filter((event) => event.control)).accuracy;

function interval(events: readonly Tagged[]): [number, number] {
  const blocks = new Map<string, [number, number, number, number]>();
  for (const event of events) {
    const sums = blocks.get(event.block) ?? [0, 0, 0, 0];
    sums[event.control ? 2 : 0] += event.outcome === 'hold' ? 1 : 0;
    sums[event.control ? 3 : 1] += 1;
    blocks.set(event.block, sums);
  }
  const list = [...blocks.values()];
  let state = 20_261_224;
  const random = () => { state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0; return state / 4_294_967_296; };
  const draws = Array.from({ length: RESAMPLES }, () => {
    const total = [0, 0, 0, 0];
    for (let index = 0; index < list.length; index += 1) {
      const pick = list[Math.floor(random() * list.length)];
      for (let slot = 0; slot < 4; slot += 1) total[slot] += pick[slot];
    }
    return total[0] / total[1] - total[2] / total[3];
  }).sort((left, right) => left - right);
  return [draws[Math.floor(RESAMPLES * 0.025)], draws[Math.floor(RESAMPLES * 0.975)]];
}

function report(events: readonly Tagged[]): string {
  const tune = events.filter((event) => event.tickerSplit === 'tune' && event.period === 'train');
  const unseen = events.filter((event) => event.tickerSplit === 'holdout' && event.period === 'test');
  const lines = ['## Choosing the variant (tune tickers, before 2022)', ...HEADER];
  const scored = VARIANTS.map((variant) => {
    const slice = tune.filter((event) => event.aligned[variant.key]);
    lines.push(row(variant.key, slice));
    return { variant, n: slice.filter((event) => !event.control).length, edge: edge(slice) };
  });
  const chosen = scored.filter((item) => item.n >= MIN_TUNE_TOUCHES).sort((left, right) => right.edge - left.edge)[0]?.variant;
  if (!chosen) return [...lines, '', 'No variant had enough tune touches.'].join('\n');
  const aligned = unseen.filter((event) => event.aligned[chosen.key]);
  const rest = unseen.filter((event) => !event.aligned[chosen.key]);
  const [low, high] = interval(aligned);
  const value = edge(aligned);
  lines.push('', `## UNSEEN with ${chosen.key} (holdout tickers, 2022 on)`, ...HEADER, row('**aligned with a weekly zone**', aligned), row('not aligned', rest));
  for (const sector of Object.keys(UNIVERSE)) lines.push(row(`aligned · ${sector}`, aligned.filter((event) => event.sector === sector)));
  for (const role of ['demand', 'supply'] as const) lines.push(row(`aligned · ${role}`, aligned.filter((event) => event.role === role)));
  lines.push('', `Edge over random: ${pct(value)}, 95% interval ${pct(low)} to ${pct(high)}`,
    `Verdict (edge ≥ ${pct(MIN_EDGE)} and interval above zero): ${value >= MIN_EDGE && low > 0 ? 'SHOW the label' : 'DO NOT show the label'}`);
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--report') {
    const parts = await Promise.all(args.slice(1).map(async (file) => JSON.parse(await readFile(file, 'utf8')) as Tagged[]));
    console.log(report(parts.flat()));
    return;
  }
  const option = (name: string) => args[args.indexOf(name) + 1];
  const [shard, shards] = option('--shard').split('/').map(Number);
  const tagged: Tagged[] = [];
  const universe = Object.entries(UNIVERSE).flatMap(([sector, symbols]) => symbols.map((symbol, index) => ({
    symbol, sector, tickerSplit: index % 2 === 0 ? 'tune' as const : 'holdout' as const,
  })));
  for (const [index, { symbol, sector, tickerSplit }] of universe.entries()) {
    if (index % shards !== shard) continue;
    const bars = await loadBars(symbol, option('--cache'));
    // Volume confluence only feeds the score, which this test never reads.
    tagged.push(...tag(backtestSymbol(symbol, sector, tickerSplit, bars, { useVolumeProfile: false }), bars));
    process.stderr.write(`${symbol} `);
  }
  await writeFile(option('--out'), JSON.stringify(tagged));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

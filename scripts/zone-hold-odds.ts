/**
 * Fits and checks the hold odds shown beside a daily zone (`hold-odds.ts`).
 *
 * The question is the reader's: standing on day t, looking at the zones on
 * screen, IF price reaches one, does it close back out the side it came from
 * before it closes through the far edge?
 *
 *   - Publications every 10th bar, for every range the daily chart offers, so
 *     far and near zones are both judged from the day they were seen.
 *   - Reached: a bar overlaps the zone within 60 bars. A gap clean through is a
 *     break. Hold needs a close back outside within 10 bars; neither is no hold.
 *   - The engine sees only bars up to t.
 *   - A random level of the same side, width and distance (ATR), from a random
 *     day of the same stock and era, is judged by the same rules.
 *
 * Fixed before the first run: fit on 2016–2021. Among the feature sets, take the
 * smallest whose Brier score on 2020–2021 (fitted on 2016–2019) is within 0.0005
 * of the best. It ships only if, in EVERY check set (unseen tickers from 2022,
 * all tickers 2001–2015, ETFs and volatile names), it beats a constant and the
 * zone's own past hold rate, and no tenth of zones is off by more than 5 points.
 *
 *   node --import=tsx scripts/zone-hold-odds.ts fetch <cache>
 *   node --import=tsx scripts/zone-hold-odds.ts run <cache> 0/8 part0.json      (one per shard)
 *   node --import=tsx scripts/zone-hold-odds.ts report part0.json part1.json …
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { classifySupplyDemandZones, detectSupplyDemandZones } from '@/src/lib/analytics/supply-demand';
import { UNIVERSE, atrSeriesFull, type Bar } from './sr-zone-backtest';

const SEEN = Object.values(UNIVERSE).flat();
const NEW = ('TXN MU AMAT LRCX KLAC ADI MCHP IBM HPQ NTAP INTU ADSK EA CDNS SNPS GOOGL META NFLX DIS CMCSA T VZ TMUS WBD PG KO PEP COST WMT CL KMB GIS KR SYY MO PM MDLZ TSN '
  + 'CAT DE HON GE MMM BA LMT RTX GD NOC UPS FDX UNP CSX NSC EMR ETN ITW CMI PCAR LUV DAL UAL F GM TJX ROST BBY KSS M YUM MAR HLT CCL RCL MGM NEE DUK SO D AEP EXC LIN APD SHW ECL '
  + 'NEM FCX NUE DOW AMT PLD SPG O PSA GILD BIIB REGN VRTX MDT SYK BSX CVS CI HUM PNC TFC COF MET PRU AIG').split(' ');
const WILD = ('SPY QQQ IWM DIA XLF XLE XLK GLD TLT SMH ARKK IREN PLTR COIN RIVN LCID SOFI HOOD MARA RIOT PLUG NIO BABA SNAP UBER SHOP ROKU CVNA GME AMC UPST AFRM SMCI DKNG RBLX ABNB '
  + 'CRWD NET DDOG SNOW NVAX TLRY ANET ENPH FSLR').split(' ');
const ALL = [...SEEN, ...NEW, ...WILD];

/** Bars behind the daily chart's ranges: YTD early in the year, 3M, 6M, 1Y, 3Y and 5Y. */
const WINDOWS = [30, 63, 126, 252, 756, 1260] as const;
const STEP = 10;
const REACH = 60;
const RESOLVE = 10;

const FIELDS = ['group', 'year', 'month', 'window', 'random', 'hold', 'demand', 'widthAtr', 'distanceAtr', 'touches', 'held', 'finished', 'broken', 'merged', 'volRatio', 'flipped'] as const;
type Row = Record<(typeof FIELDS)[number], number>;

async function fetchAll(cache: string) {
  await mkdir(cache, { recursive: true });
  const queue = [...ALL];
  const failed: string[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let symbol = queue.shift(); symbol; symbol = queue.shift()) {
      const file = join(cache, `${symbol}.json`);
      if (existsSync(file)) continue;
      const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?period1=915148800&period2=${Math.floor(Date.now() / 86_400_000) * 86_400}&interval=1d&events=split`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!response.ok) { failed.push(symbol); continue; }
      const result = (await response.json()).chart.result[0];
      const quote = result.indicators.quote[0];
      const bars = result.timestamp.flatMap((time: number, i: number): Bar[] => {
        const [open, high, low, close] = [quote.open[i], quote.high[i], quote.low[i], quote.close[i]];
        if ([open, high, low, close].some((value) => !(value > 0))) return [];
        return [{ time, open, high: Math.max(high, open, close), low: Math.min(low, open, close), close, volume: quote.volume[i] ?? null }];
      });
      await writeFile(file, JSON.stringify(bars));
    }
  }));
  console.log(`cached ${ALL.length - failed.length}, failed: ${failed.join(' ') || 'none'}`);
}

/** 1 hold, 0 not, null when never reached or not yet decided. */
function judge(bars: readonly Bar[], t: number, demand: boolean, low: number, high: number): 0 | 1 | null {
  for (let index = t + 1; index <= t + REACH && index < bars.length; index += 1) {
    if (demand ? bars[index].low > high : bars[index].high < low) continue;
    if (index + RESOLVE >= bars.length) return null;
    if (demand ? bars[index].high < low : bars[index].low > high) return 0;
    for (let step = index; step <= index + RESOLVE; step += 1) {
      const close = bars[step].close;
      if (close < low) return demand ? 0 : 1;
      if (close > high) return demand ? 1 : 0;
    }
    return 0;
  }
  return null;
}

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

async function run(cache: string, shard: string, out: string) {
  const [part, parts] = shard.split('/').map(Number);
  const rows: number[][] = [];
  for (const [position, symbol] of ALL.entries()) {
    const file = join(cache, `${symbol}.json`);
    if (position % parts !== part || !existsSync(file)) continue;
    const bars = JSON.parse(await readFile(file, 'utf8')) as Bar[];
    const group = SEEN.includes(symbol) ? 0 : NEW.includes(symbol) ? 1 : 2;
    const next = random([...symbol].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 17));
    const atr14 = atrSeriesFull(bars, 14);
    const atr100 = atrSeriesFull(bars, 100);
    const date = bars.map((bar) => new Date(bar.time * 1_000));
    const era = (index: number) => (date[index].getUTCFullYear() < 2016 ? 0 : date[index].getUTCFullYear() < 2022 ? 1 : 2);
    const days: number[][] = [[], [], []];
    for (let t = 120; t < bars.length - 1; t += 1) if (date[t].getUTCFullYear() >= 2001) days[era(t)].push(t);
    for (const window of WINDOWS) {
      for (let t = Math.max(window - 1, 120); t < bars.length - 1; t += STEP) {
        if (date[t].getUTCFullYear() < 2001) continue;
        const result = classifySupplyDemandZones(detectSupplyDemandZones(bars.slice(t - window + 1, t + 1)), bars[t].close);
        if (result.status !== 'available') continue;
        for (const zone of [...result.supply, ...result.demand]) {
          const demand = zone.role === 'demand';
          const widthAtr = (zone.high - zone.low) / result.atr;
          const distanceAtr = (demand ? bars[t].close - zone.high : zone.low - bars[t].close) / result.atr;
          const add = (day: number, isRandom: number, hold: number) => rows.push([
            group, date[day].getUTCFullYear(), date[day].getUTCFullYear() * 12 + date[day].getUTCMonth(), window, isRandom, hold, demand ? 1 : 0,
            +widthAtr.toFixed(3), +distanceAtr.toFixed(2), zone.touches, zone.heldCount, zone.touches - zone.pendingCount, zone.brokenCount, zone.mergedCount,
            +(atr14[day] / atr100[day]).toFixed(3), zone.isFlipped ? 1 : 0,
          ]);
          const hold = judge(bars, t, demand, zone.low, zone.high);
          if (hold == null) continue;
          add(t, 0, hold);
          const pool = days[era(t)];
          for (let attempt = 0; attempt < 12; attempt += 1) {
            const day = pool[Math.floor(next() * pool.length)];
            const edge = bars[day].close + (demand ? -1 : 1) * distanceAtr * atr14[day];
            const far = edge + (demand ? -1 : 1) * widthAtr * atr14[day];
            if (Math.min(edge, far) <= 0) continue;
            const outcome = judge(bars, day, demand, Math.min(edge, far), Math.max(edge, far));
            if (outcome == null) continue;
            add(day, 1, outcome);
            break;
          }
        }
      }
    }
  }
  await writeFile(out, JSON.stringify(rows));
  console.log(shard, rows.length);
}

const log = Math.log;
const SETS: Record<string, (row: Row) => number[]> = {
  width: (row) => [log(row.widthAtr)],
  'width+side': (row) => [log(row.widthAtr), row.demand],
  'width+side+distance': (row) => [log(row.widthAtr), row.demand, log(1 + row.distanceAtr)],
  'width+side+distance+vol': (row) => [log(row.widthAtr), row.demand, log(1 + row.distanceAtr), log(row.volRatio)],
  everything: (row) => [log(row.widthAtr), row.demand, log(1 + row.distanceAtr), log(row.volRatio), log(1 + row.touches), log(1 + row.held), log(1 + row.broken), log(row.merged), row.flipped, log(row.window)],
};

/** Logistic regression by Newton's method; index 0 is the intercept. */
function fit(rows: readonly Row[], features: (row: Row) => number[]): number[] {
  const x = rows.map((row) => [1, ...features(row)]);
  const size = x[0].length;
  const beta = Array<number>(size).fill(0);
  for (let round = 0; round < 12; round += 1) {
    const system = Array.from({ length: size }, () => Array<number>(size + 1).fill(0));
    x.forEach((values, i) => {
      const p = chance(beta, values);
      for (let a = 0; a < size; a += 1) {
        system[a][size] += values[a] * (rows[i].hold - p);
        for (let b = 0; b < size; b += 1) system[a][b] += values[a] * values[b] * p * (1 - p);
      }
    });
    for (let a = 0; a < size; a += 1) {
      const pivot = system[a][a];
      for (let b = a; b <= size; b += 1) system[a][b] /= pivot;
      for (let other = 0; other < size; other += 1) {
        if (other === a) continue;
        const factor = system[other][a];
        for (let b = a; b <= size; b += 1) system[other][b] -= factor * system[a][b];
      }
    }
    for (let a = 0; a < size; a += 1) beta[a] += system[a][size];
  }
  return beta;
}
const chance = (beta: readonly number[], values: readonly number[]) => 1 / (1 + Math.exp(-values.reduce((sum, value, i) => sum + value * beta[i], 0)));
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const brier = (rows: readonly Row[], predict: (row: Row) => number) => mean(rows.map((row) => (predict(row) - row.hold) ** 2));
const holdRate = (rows: readonly Row[]) => (rows.length ? mean(rows.map((row) => row.hold)) * 100 : Number.NaN);

function calibration(rows: readonly Row[], predict: (row: Row) => number) {
  const sorted = rows.map((row) => ({ p: predict(row) * 100, hold: row.hold })).sort((a, b) => a.p - b.p);
  return Array.from({ length: 10 }, (_, i) => {
    const slice = sorted.slice(Math.floor((i * sorted.length) / 10), Math.floor(((i + 1) * sorted.length) / 10));
    return { said: mean(slice.map((item) => item.p)), was: mean(slice.map((item) => item.hold)) * 100 };
  });
}

async function report(files: string[]) {
  const all: Row[] = [];
  for (const file of files) {
    for (const values of JSON.parse(await readFile(file, 'utf8')) as number[][]) all.push(Object.fromEntries(FIELDS.map((name, i) => [name, values[i]])) as Row);
  }
  const real = all.filter((row) => !row.random);
  const train = real.filter((row) => row.group < 2 && row.year >= 2016 && row.year < 2022);
  const [early, late] = [train.filter((row) => row.year < 2020), train.filter((row) => row.year >= 2020)];
  const scores = Object.entries(SETS).map(([name, features]) => {
    const beta = fit(early, features);
    return { name, score: brier(late, (row) => chance(beta, [1, ...features(row)])) };
  });
  const best = Math.min(...scores.map((item) => item.score));
  scores.forEach((item) => console.log(`${item.name.padEnd(26)} Brier 2020–21 ${item.score.toFixed(5)}`));
  const chosen = scores.find((item) => item.score <= best + 0.0005)!.name;
  const features = SETS[chosen];
  const beta = fit(train, features);
  const predict = (row: Row) => chance(beta, [1, ...features(row)]);
  const base = mean(train.map((row) => row.hold));
  console.log(`\nchosen: ${chosen}\nbeta: ${beta.map((value) => value.toFixed(4)).join(', ')}  (${train.length} zones)`);
  const widths = train.map((row) => row.widthAtr).sort((a, b) => a - b);
  console.log(`width ATR 1%/50%/99%: ${[0.01, 0.5, 0.99].map((q) => widths[Math.floor(q * widths.length)]).join(' / ')}`);

  const checks: Array<[string, (row: Row) => boolean]> = [
    ['unseen tickers 2022+', (row) => row.group === 1 && row.year >= 2022],
    ['all tickers 2001–2015', (row) => row.group < 2 && row.year < 2016],
    ['ETFs and volatile names', (row) => row.group === 2],
  ];
  let pass = true;
  for (const [name, keep] of checks) {
    const rows = real.filter(keep);
    const shown = rows.filter((row) => row.finished > 0);
    const cells = calibration(rows, predict);
    const worst = Math.max(...cells.map((cell) => Math.abs(cell.said - cell.was)));
    const [model, constant] = [brier(rows, predict), brier(rows, () => base)];
    const [modelShown, past] = [brier(shown, predict), brier(shown, (row) => row.held / row.finished)];
    pass &&= model < constant && modelShown < past && worst <= 5;
    console.log(`\n${name}: n ${rows.length}, held ${holdRate(rows).toFixed(1)}%, random ${holdRate(all.filter((row) => row.random && keep(row))).toFixed(1)}%`);
    console.log(`  Brier model ${model.toFixed(4)} constant ${constant.toFixed(4)} | tested zones: model ${modelShown.toFixed(4)} own past ${past.toFixed(4)}`);
    console.log(`  said/was ${cells.map((cell) => `${cell.said.toFixed(0)}/${cell.was.toFixed(0)}`).join(' ')}  worst ${worst.toFixed(1)}`);
    console.log(`  random levels said/was ${calibration(all.filter((row) => row.random && keep(row)), predict).map((cell) => `${cell.said.toFixed(0)}/${cell.was.toFixed(0)}`).join(' ')}`);
    const gap = (label: string, slice: Row[]) => (slice.length > 300 ? `${label} ${(mean(slice.map(predict)) * 100).toFixed(0)}/${holdRate(slice).toFixed(0)}` : `${label} –`);
    console.log(`  by range ${WINDOWS.map((window) => gap(String(window), rows.filter((row) => row.window === window))).join(' · ')}`);
    console.log(`  by distance (ATR) ${[[0, 1], [1, 3], [3, 6], [6, 99]].map(([a, b]) => gap(`${a}-${b}`, rows.filter((row) => row.distanceAtr >= a && row.distanceAtr < b))).join(' · ')}`);
    console.log(`  by side ${gap('demand', rows.filter((row) => row.demand))} · ${gap('supply', rows.filter((row) => !row.demand))}`);
    console.log(`  own past 0–25% ${gap('', shown.filter((row) => row.held / row.finished <= 0.25))} · untested ${gap('', rows.filter((row) => !row.touches))}`);
  }
  console.log(`\nSHIP: ${pass ? 'yes' : 'NO'}`);
}

const [mode, ...rest] = process.argv.slice(2);
(mode === 'fetch' ? fetchAll(rest[0]) : mode === 'run' ? run(rest[0], rest[1], rest[2]) : report(rest))
  .catch((error) => { console.error(error); process.exitCode = 1; });

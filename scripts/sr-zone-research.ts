/**
 * Research helper for the S/D zone backtest: reads an events file written by
 * `sr-zone-backtest.ts --out` and reports, on the TRAINING split only, how each
 * feature relates to the bounce rate of real zones versus their matched random
 * controls. Nothing here touches the unseen split unless `--unseen` is passed.
 *
 *   node --import=tsx scripts/sr-zone-research.ts <events.json> [--unseen]
 */

import { readFile } from 'node:fs/promises';
import { pct, type ZoneEvent } from './sr-zone-backtest';

function quantiles(values: number[], parts: number): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return Array.from({ length: parts - 1 }, (_, index) => sorted[Math.floor(((index + 1) / parts) * sorted.length)]);
}

export interface LogisticModel { features: string[]; mean: number[]; std: number[]; weights: number[]; bias: number }

/** L2-regularised logistic regression by full-batch gradient descent. */
export function fitLogistic<T extends { features: Record<string, number> }>(rows: readonly T[], features: string[], target: (event: T) => boolean, lambda = 1e-3, steps = 1500, rate = 0.5): LogisticModel {
  const x = rows.map((row) => features.map((name) => row.features[name]));
  const mean = features.map((_, j) => x.reduce((sum, r) => sum + r[j], 0) / x.length);
  const std = features.map((_, j) => Math.sqrt(x.reduce((sum, r) => sum + (r[j] - mean[j]) ** 2, 0) / x.length) || 1);
  const z = x.map((r) => r.map((value, j) => (value - mean[j]) / std[j]));
  const y = rows.map((row) => (target(row) ? 1 : 0));
  const weights = features.map(() => 0);
  let bias = 0;
  for (let step = 0; step < steps; step += 1) {
    const gradient = features.map(() => 0);
    let gradientBias = 0;
    for (let i = 0; i < z.length; i += 1) {
      const p = 1 / (1 + Math.exp(-(bias + z[i].reduce((sum, value, j) => sum + value * weights[j], 0))));
      const error = p - y[i];
      gradientBias += error;
      for (let j = 0; j < weights.length; j += 1) gradient[j] += error * z[i][j];
    }
    bias -= (rate * gradientBias) / z.length;
    for (let j = 0; j < weights.length; j += 1) weights[j] -= rate * (gradient[j] / z.length + lambda * weights[j]);
  }
  return { features, mean, std, weights, bias };
}

export function predict(model: LogisticModel, event: { features: Record<string, number> }): number {
  const logit = model.bias + model.features.reduce((sum, name, j) => sum + ((event.features[name] - model.mean[j]) / model.std[j]) * model.weights[j], 0);
  return 1 / (1 + Math.exp(-logit));
}

export function auc(scores: readonly number[], labels: readonly boolean[]): number {
  const pairs = scores.map((score, index) => ({ score, label: labels[index] })).sort((a, b) => a.score - b.score);
  let rank = 0;
  let positiveRankSum = 0;
  let positives = 0;
  pairs.forEach((pair, index) => { rank = index + 1; if (pair.label) { positiveRankSum += rank; positives += 1; } });
  const negatives = pairs.length - positives;
  return (positiveRankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

export function bucketTable(model: LogisticModel, events: readonly ZoneEvent[], cuts = [0, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 1.01]): string {
  const real = events.filter((event) => !event.control);
  const control = events.filter((event) => event.control);
  const lines = ['| predicted P(bounce) | touches | coverage | actual bounce | null (random day, same size, scored by same model) |', '|---|---|---|---|---|'];
  for (let index = 0; index < cuts.length - 1; index += 1) {
    const inBucket = (event: ZoneEvent) => { const p = predict(model, event); return p >= cuts[index] && p < cuts[index + 1]; };
    const r = real.filter(inBucket);
    const c = control.filter(inBucket);
    const hit = (list: ZoneEvent[]) => list.filter((event) => event.outcome === 'hold').length / list.length;
    lines.push(`| ${cuts[index].toFixed(2)}–${Math.min(1, cuts[index + 1]).toFixed(2)} | ${r.length} | ${pct(r.length / real.length)} | **${pct(hit(r))}** | ${pct(hit(c))} (n${c.length}) |`);
  }
  for (const threshold of [0.75, 0.8, 0.85]) {
    const r = real.filter((event) => predict(model, event) >= threshold);
    lines.push(`| ≥ ${threshold} | ${r.length} | ${pct(r.length / real.length)} | **${pct(r.filter((event) => event.outcome === 'hold').length / r.length)}** | |`);
  }
  return lines.join('\n');
}

async function fitMode(all: ZoneEvent[], features: string[]) {
  const train = all.filter((event) => !event.control && event.tickerSplit === 'tune' && event.period === 'train');
  const model = fitLogistic(train, features, (event) => event.outcome === 'hold');
  const slices: Array<[string, ZoneEvent[]]> = [
    ['train (in-sample)', all.filter((event) => event.tickerSplit === 'tune' && event.period === 'train')],
    ['tune tickers × 2022+ (unseen time)', all.filter((event) => event.tickerSplit === 'tune' && event.period === 'test')],
    ['holdout tickers × pre-2022 (unseen stocks)', all.filter((event) => event.tickerSplit === 'holdout' && event.period === 'train')],
    ['**UNSEEN: holdout tickers × 2022+**', all.filter((event) => event.tickerSplit === 'holdout' && event.period === 'test')],
  ];
  console.log('weights (standardised):', Object.fromEntries(model.features.map((name, j) => [name, Number(model.weights[j].toFixed(3))])), 'bias', model.bias.toFixed(3));
  for (const [label, events] of slices) {
    const real = events.filter((event) => !event.control);
    console.log(`\n### ${label} — AUC ${auc(real.map((event) => predict(model, event)), real.map((event) => event.outcome === 'hold')).toFixed(3)}`);
    console.log(bucketTable(model, events));
  }
  return model;
}

async function main() {
  const [file, flag, list] = process.argv.slice(2);
  const all = JSON.parse(await readFile(file, 'utf8')) as ZoneEvent[];
  if (flag === '--fit') {
    const features = list ? list.split(',') : Object.keys(all[0].features);
    const model = await fitMode(all, features);
    if (process.argv.includes('--emit')) console.log(JSON.stringify(model));
    return;
  }
  const events = flag === '--unseen'
    ? all.filter((event) => event.tickerSplit === 'holdout' && event.period === 'test')
    : all.filter((event) => event.tickerSplit === 'tune' && event.period === 'train');
  const names = Object.keys(events[0].features);
  console.log(`events ${events.length} (${flag === '--unseen' ? 'UNSEEN' : 'train'})`);
  for (const name of names) {
    const values = [...new Set(events.filter((event) => !event.control).map((event) => event.features[name]))];
    const cuts = values.length <= 6 ? values.sort((a, b) => a - b) : quantiles(events.filter((event) => !event.control).map((event) => event.features[name]), 5);
    const buckets = values.length <= 6
      ? cuts.map((value) => ({ label: `=${value}`, test: (x: number) => x === value }))
      : [-Infinity, ...cuts].map((low, index, edges) => {
        const high = edges[index + 1] ?? Infinity;
        return { label: `${low === -Infinity ? '…' : low.toFixed(2)}–${high === Infinity ? '…' : high.toFixed(2)}`, test: (x: number) => x >= low && x < high };
      });
    const parts = buckets.map((bucket) => {
      const real = events.filter((event) => !event.control && bucket.test(event.features[name]));
      const control = events.filter((event) => event.control && bucket.test(event.features[name]));
      const hr = real.filter((event) => event.outcome === 'hold').length / real.length;
      const hc = control.filter((event) => event.outcome === 'hold').length / control.length;
      return `${bucket.label}: ${pct(hr)} vs ${pct(hc)} (n${real.length})`;
    });
    console.log(`${name.padEnd(12)} ${parts.join(' | ')}`);
  }
}

if (process.argv[1]?.includes('sr-zone-research')) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}

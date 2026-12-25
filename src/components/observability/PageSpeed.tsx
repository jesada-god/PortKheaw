'use client';

import { useReportWebVitals } from 'next/web-vitals';

/** One page load in four is enough to see a trend, and a quarter of the requests. */
const SAMPLE = 0.25;

const report: Parameters<typeof useReportWebVitals>[0] = (metric) => {
  if (metric.name !== 'LCP' || Math.random() >= SAMPLE) return;
  const ms = Math.round(metric.value);
  if (!(ms > 0 && ms < 100_000)) return;
  try {
    void fetch('/api/page-speed', { method: 'POST', body: String(ms), keepalive: true }).catch(() => {});
  } catch {
    // Measuring a page must never disturb it.
  }
};

/** Sends how long the main part of the page took to appear. Shows nothing. */
export function PageSpeed() {
  useReportWebVitals(report);
  return null;
}

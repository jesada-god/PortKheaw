import type { CSSProperties } from 'react';
import Link from 'next/link';
import { OpsPage } from '@/src/components/admin/ops/OpsPage';
import { OpsMonitor } from '@/src/components/admin/ops/OpsMonitor';
import { requireAdminPage } from '@/src/lib/admin/admin-guard';
import {
  buildReliabilityReport,
  gatewayHealthUrl,
  RELIABILITY_LABEL,
  type CheckState,
  type GatewayHealth,
  type ReliabilityRow,
} from '@/src/lib/admin/reliability';
import { billingConfigResult } from '@/src/lib/billing/billing-server';
import { readAlertReadiness } from '@/src/lib/ops/alert-ready';
import { loadOpsLive } from '@/src/lib/ops/live';
import { createClient } from '@/src/lib/supabase/server';
import { serverEnv } from '@/src/config/env/server';
import { marketDataGatewayConfigured } from '@/src/lib/market-data/gateway/service';
import type { SchedulerStatus } from '@/src/types/database';

/**
 * The reliability console: one page that answers "is it working?".
 *
 * Deliberately not a log viewer. Every line is a status somebody else already
 * publishes — the readiness routine, the billing configuration check, the market
 * gateway's own `/healthz` — reduced to a colour and a sentence, with the
 * operational detail one disclosure down. It changes nothing, configures
 * nothing, and reaches nothing it did not already reach.
 *
 * No secret can appear on it by construction: the page reads booleans and words,
 * never a key, and the only URL it touches is derived from the public WebSocket
 * address that already ships in the browser bundle.
 */
export const dynamic = 'force-dynamic';

const LEVEL_COLOR = { ok: 'var(--ok)', degraded: 'var(--warn)', down: 'var(--bad)', unknown: 'var(--quiet)' } as const;

const HEALTH_TIMEOUT_MS = 2_500;

/** The same readiness routine the public health endpoint calls. */
async function readinessCheck(): Promise<{ database: CheckState; scheduler: SchedulerStatus }> {
  try {
    const client = await createClient();
    if (!client) return { database: 'unavailable', scheduler: 'unknown' };
    const { data, error } = await client.rpc('platform_readiness');
    if (error) {
      const code = (error as { code?: unknown }).code;
      const schemaBehind = typeof code === 'string' && (code.startsWith('PGRST') || code === '42883');
      return { database: schemaBehind ? 'degraded' : 'unavailable', scheduler: 'unknown' };
    }
    const row = data?.[0];
    if (!row?.database_ready) return { database: 'unavailable', scheduler: 'unknown' };
    return { database: 'ok', scheduler: row.scheduler_status };
  } catch {
    return { database: 'unavailable', scheduler: 'unknown' };
  }
}

function billingCheck(): CheckState {
  try {
    const result = billingConfigResult();
    if (!result.enabled) return 'unavailable';
    return result.availablePlanKeys.length > 0 ? 'ok' : 'degraded';
  } catch {
    return 'unavailable';
  }
}

/**
 * The gateway's own liveness report, read over HTTP with a short deadline.
 *
 * A gateway that does not answer produces `null`, which the report renders as
 * "REST only" — the truth about what readers are getting — rather than as an
 * error the operator has to interpret. Nothing about the realtime architecture
 * is touched here; this is a read.
 */
async function gatewayCheck(): Promise<GatewayHealth | null> {
  const url = gatewayHealthUrl(process.env.NEXT_PUBLIC_MARKET_WS_URL);
  if (!url) return null;
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = await response.json() as Partial<{
      status: string; upstreamState: string; feed: string; uptime: number; timestamp: string;
    }>;
    if (body.status !== 'ready' && body.status !== 'degraded') return null;
    return {
      status: body.status,
      upstreamState: typeof body.upstreamState === 'string' ? body.upstreamState : 'unknown',
      feed: typeof body.feed === 'string' ? body.feed : 'unknown',
      uptimeSeconds: typeof body.uptime === 'number' ? body.uptime : -1,
      timestamp: typeof body.timestamp === 'string' ? body.timestamp : '—',
    };
  } catch {
    return null;
  }
}

function deploymentRevision(): { commitSha: string; buildTime: string | null } {
  const raw = process.env.PORTKHEAW_COMMIT_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? '';
  const commitSha = /^[0-9a-f]{40}$/i.test(raw) ? raw.toLowerCase() : 'unknown';
  const build = process.env.PORTKHEAW_BUILD_TIME;
  return {
    commitSha,
    buildTime: build && Number.isFinite(Date.parse(build)) ? new Date(build).toISOString() : null,
  };
}

export default async function AdminReliabilityPage() {
  // The gate, before anything is read. A non-operator produces no markup at all.
  await requireAdminPage();

  const client = await createClient();
  const [readiness, gateway, view, alerts] = await Promise.all([
    readinessCheck(), gatewayCheck(), client ? loadOpsLive(client, null) : null, client ? readAlertReadiness(client) : null,
  ]);
  const observed = Object.fromEntries(view?.report.services.map((state) => [state.id, state]) ?? []);
  const report = buildReliabilityReport({
    database: readiness.database,
    scheduler: readiness.scheduler,
    billing: billingCheck(),
    marketRest: {
      configured: marketDataGatewayConfigured(),
      provider: serverEnv.MARKET_DATA_PROVIDER ?? 'polygon',
    },
    marketGateway: {
      configured: gatewayHealthUrl(process.env.NEXT_PUBLIC_MARKET_WS_URL) !== null,
      health: gateway,
    },
    deployment: deploymentRevision(),
    observed,
  });

  /*
   * What each part reports about itself, beside what was seen to happen. The
   * live picture answers "is it working for readers"; these rows answer "is it
   * set up", with the technical detail one disclosure down.
   */
  const diagnostics = (<>
    {alerts && (
      <section className="ops-card ops-gap" data-testid="ops-alert-ready" data-ok={alerts.ok}>
        <div className="ops-row">
          <h2 className="ops-h2">แจ้งเตือนเมื่อระบบล่ม</h2>
          <span className="ops-tag" style={{ '--k': LEVEL_COLOR[alerts.ok ? 'ok' : 'degraded'] } as CSSProperties}>{alerts.ok ? 'พร้อม' : 'ยังไม่พร้อม'}</span>
        </div>
        <p>{alerts.text}</p>
        <p className="ops-dim">เปิด ปิด หรือส่งทดสอบได้ที่ <Link href="/settings" prefetch={false} className="underline underline-offset-4">หน้าตั้งค่า</Link></p>
      </section>
    )}
    <section className="ops-card ops-gap" data-testid="reliability-overall" data-level={report.overall}>
      <div className="ops-row">
        <h2 className="ops-h2">การตั้งค่าและเวอร์ชัน</h2>
        <span className="ops-tag" style={{ '--k': LEVEL_COLOR[report.overall] } as CSSProperties}>{RELIABILITY_LABEL[report.overall]}</span>
      </div>
      <ul className="ops-gap" data-testid="reliability-rows">
        {report.rows.map((row) => <StatusRow key={row.id} row={row} />)}
      </ul>
    </section>
  </>);

  return (
    <OpsPage title="ความพร้อมระบบ" subtitle="แสง 1 ดวง = 1 เหตุการณ์จริง">
      <OpsMonitor first={view} diagnostics={diagnostics} />
    </OpsPage>
  );
}

function StatusRow({ row }: { row: ReliabilityRow }) {
  return (
    <li className="min-w-0">
      <details className="ops-more" data-testid={`reliability-row-${row.id}`} data-level={row.level}>
        <summary className="ops-item">
          <span className="min-w-0"><b className="font-medium">{row.label}</b><small>{row.detail}</small></span>
          <span className="ops-tag" style={{ '--k': LEVEL_COLOR[row.level] } as CSSProperties}>{RELIABILITY_LABEL[row.level]}</span>
        </summary>
        <dl className="pb-3">
          {row.technical.map((item) => (
            <div key={item.label} className="ops-line"><dt className="ops-dim">{item.label}</dt><dd className="min-w-0 break-all">{item.value}</dd></div>
          ))}
        </dl>
      </details>
    </li>
  );
}

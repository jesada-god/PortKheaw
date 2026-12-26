'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createAlertAction, setAlertEnabledAction } from '@/app/alerts/actions';
import { findZoneAlert, ZONE_ALERT_COOLDOWN_MINUTES, zoneAlertRule } from '@/src/lib/alerts/zone-alert';
import type { ZoneRole } from '@/src/lib/analytics/supply-demand';
import { STOCK_ALERTS_CHANGED, type StockAlertsChange } from '@/src/lib/stock-context/alerts-changed';
import { stockContextSchema, type StockAlert, type StockContext } from '@/src/lib/stock-context/types';

export interface ZoneAlertZone { id: string; role: ZoneRole; low: number; high: number }

export interface ZoneAlertControls {
  status: 'signed-out' | 'unavailable' | 'ready';
  alerts: readonly StockAlert[];
  /** The zone being saved, if any. */
  savingId: string | null;
  error: { zoneId: string; message: string } | null;
  toggle(zone: ZoneAlertZone): void;
}

/**
 * The reader's own position and price alerts for one stock. Read once per stock;
 * a failed read leaves the chart as it is for someone with neither.
 */
export function useStockContext(symbol: string, enabled: boolean) {
  const [loaded, setLoaded] = useState<{ symbol: string; context: StockContext | null } | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<ZoneAlertControls['error']>(null);
  const saving = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void (async () => {
      let context: StockContext | null = null;
      try {
        const response = await fetch(`/api/stock-context/${encodeURIComponent(symbol)}`, { signal: controller.signal, cache: 'no-store' });
        if (response.ok) context = stockContextSchema.parse(await response.json());
      } catch { /* shown as unavailable */ }
      if (!controller.signal.aborted) setLoaded({ symbol, context });
    })();
    return () => controller.abort();
  }, [enabled, symbol]);

  const ready = enabled && loaded?.symbol === symbol;
  const context = ready ? loaded.context : null;

  const toggle = useCallback((zone: ZoneAlertZone) => {
    const rule = zoneAlertRule(zone);
    const alerts = context?.alerts;
    if (saving.current || !alerts || !rule) return;
    saving.current = true;
    setSavingId(zone.id);
    setError(null);
    void (async () => {
      const existing = findZoneAlert(alerts, zone);
      try {
        const result = existing
          ? await setAlertEnabledAction(existing.id, !existing.enabled)
          : await createAlertAction({ symbol, ...rule, cooldownMinutes: ZONE_ALERT_COOLDOWN_MINUTES, enabled: true });
        if (!result.ok) { setError({ zoneId: zone.id, message: result.message }); return; }
        const created = result.alert;
        window.dispatchEvent(new CustomEvent<StockAlertsChange>(STOCK_ALERTS_CHANGED, {
          detail: { symbol, delta: existing?.enabled ? -1 : 1 },
        }));
        setLoaded((previous) => {
          if (previous?.symbol !== symbol || !previous.context?.alerts) return previous;
          const list = previous.context.alerts;
          const next = existing
            ? list.map((alert) => (alert.id === existing.id ? { ...alert, enabled: !existing.enabled } : alert))
            : created ? [...list, { id: created.id, ...rule, enabled: true }] : list;
          return { symbol, context: { ...previous.context, alerts: next } };
        });
      } catch {
        setError({ zoneId: zone.id, message: 'บันทึกการแจ้งเตือนไม่สำเร็จ กรุณาลองอีกครั้ง' });
      } finally {
        saving.current = false;
        setSavingId(null);
      }
    })();
  }, [context, symbol]);

  const zoneAlerts: ZoneAlertControls | null = ready ? {
    status: context?.signedIn === false ? 'signed-out' : context?.alerts ? 'ready' : 'unavailable',
    alerts: context?.alerts ?? [],
    savingId,
    error,
    toggle,
  } : null;
  return { position: context?.signedIn ? context.position : null, zoneAlerts };
}

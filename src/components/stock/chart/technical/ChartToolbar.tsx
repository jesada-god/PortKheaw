'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { InfoHint } from '@/src/components/ui/InfoHint';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { LockedFeatureButton } from '@/src/components/subscription/LockedFeatureButton';
import { resolveAnchoredPanel, type AnchoredPanelPlacement } from '@/src/components/ui/anchored-panel';
import { useBackLayer } from '@/src/hooks/useBackLayer';
import { useHydrated } from '@/src/hooks/useHydrated';
import type { CandleInterval, CandleRange } from '@/src/lib/market-data/candles/contracts';
import type { ChartDisplayType, ChartPreferences } from '@/src/lib/analytics/timeframe';
import { CHART_TYPE_OPTIONS } from '@/src/lib/analytics/chart-types/catalog';
import { BENCHMARKS, type Benchmark } from '@/src/lib/analytics/benchmark-compare';
import { TOOL_BUTTON, TimeframeSelector } from './TimeframeSelector';

export type ToolbarToggleKey = Extract<
  keyof ChartPreferences,
  'ema20' | 'ema50' | 'ema100' | 'ema200' | 'rsi' | 'macd' | 'vpvr'
>;

/** Wide enough to contain an InfoHint popover (`w-64`), so no row can push a
 *  horizontal scrollbar inside the menu. */
const MENU_WIDTH = 288;
const MENU_MAX_HEIGHT = 420;

/**
 * A compact anchored menu that closes on outside click, Escape and selection.
 *
 * The panel is portalled to `document.body` and positioned as `fixed`. Anchored
 * absolutely inside the toolbar it was clipped by the chart card's
 * `overflow-hidden`, and its `right-0`/`100vw` sizing could reach past the card
 * and widen the page — the source of the stray horizontal scrollbar. Fixed
 * placement resolved against the real viewport can do neither.
 */
function Menu({ label, testId, children }: { label: ReactNode; testId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<AnchoredPanelPlacement | null>(null);
  useBackLayer(open, () => setOpen(false));
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const mounted = useHydrated();

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    setPlacement(resolveAnchoredPanel({
      rect: trigger.getBoundingClientRect(),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      width: MENU_WIDTH,
      preferredMaxHeight: MENU_MAX_HEIGHT,
      minHeight: 180,
    }));
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={testId}
        className={TOOL_BUTTON}
      >
        {label}
      </button>
      {mounted && open && placement && createPortal(
        <div
          ref={panelRef}
          role="menu"
          style={{ position: 'fixed', top: placement.top, left: placement.left, width: placement.width, maxHeight: placement.maxHeight }}
          // `pr-3.5` is the InfoHint's tap target, not decoration: its ⓘ expands to
          // ≥44px with an absolutely positioned `-inset-[13px]` pseudo-element, and
          // at the row's right edge that reached 5px past an 8px padding. In a
          // scroll container (overflow-y:auto forces overflow-x:auto) those 5px
          // became a horizontal scrollbar inside the menu.
          className="z-[110] overflow-y-auto overscroll-contain rounded-xl border border-slate-700 bg-[#0F1420] p-2 pr-3.5 shadow-2xl"
          data-testid={`${testId}-menu`}
        >
          {children}
        </div>,
        document.body,
      )}
    </div>
  );
}

const ROW = 'flex min-h-11 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';
const BENCHMARK_NAMES: Record<Benchmark, string> = { SPY: 'SPY (S&P 500)', QQQ: 'QQQ (Nasdaq 100)' };

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden="true" className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]' : 'border-[var(--border-strong)]'}`}>
      {checked && <Check size={12} strokeWidth={3} />}
    </span>
  );
}

type CheckRole = 'checkbox' | 'menuitemcheckbox';

function CheckRow({ label, checked, onToggle, hint, testId, role = 'menuitemcheckbox' }: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  hint?: ReactNode;
  testId?: string;
  role?: CheckRole;
}) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" role={role} aria-checked={checked} onClick={onToggle} className={`${ROW} ${checked ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`} data-testid={testId}>
        <CheckMark checked={checked} />
        <span className="min-w-0 truncate">{label}</span>
      </button>
      {hint}
    </div>
  );
}

/**
 * The switches for every study, shared by the toolbar menu and the clean-chart
 * tab so the two can never offer different ones.
 */
export function IndicatorToggles({ preferences, onToggle, role = 'checkbox' }: {
  preferences: ChartPreferences;
  onToggle(key: ToolbarToggleKey): void;
  /** `menuitemcheckbox` only inside a real menu. */
  role?: CheckRole;
}) {
  const emaAllOn = preferences.ema20 && preferences.ema50 && preferences.ema100 && preferences.ema200;
  const emaAnyOn = preferences.ema20 || preferences.ema50 || preferences.ema100 || preferences.ema200;
  const { can } = useEntitlement();

  const setAllEma = (next: boolean) => {
    (['ema20', 'ema50', 'ema100', 'ema200'] as const).forEach((key) => {
      if (preferences[key] !== next) onToggle(key);
    });
  };

  return (
    <>
      <div className="flex items-center justify-between gap-1">
        <span className="px-2 text-[13px] font-semibold text-[var(--text-muted)]">EMA</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAllEma(!emaAllOn)}
            aria-pressed={emaAnyOn}
            className="min-h-11 rounded-md px-2 text-[13px] text-[var(--text-secondary)] hover:bg-slate-800/70"
          >
            {emaAllOn ? 'ปิดทั้งหมด' : 'เปิดทั้งหมด'}
          </button>
          <InfoHint term="ema" align="end" />
        </div>
      </div>
      <CheckRow role={role} label="EMA 20" checked={preferences.ema20} onToggle={() => onToggle('ema20')} />
      <CheckRow role={role} label="EMA 50" checked={preferences.ema50} onToggle={() => onToggle('ema50')} />
      <CheckRow role={role} label="EMA 100" checked={preferences.ema100} onToggle={() => onToggle('ema100')} />
      <CheckRow role={role} label="EMA 200" checked={preferences.ema200} onToggle={() => onToggle('ema200')} />
      <div className="mt-1">
        <CheckRow role={role} label="RSI (14)" checked={preferences.rsi} onToggle={() => onToggle('rsi')} hint={<InfoHint term="rsi" align="end" />} />
        <CheckRow role={role} label="MACD (12, 26, 9)" checked={preferences.macd} onToggle={() => onToggle('macd')} hint={<InfoHint term="macd" align="end" />} />
        {/* Locked, it keeps its row and opens the upgrade prompt; nothing is calculated. */}
        <LockedFeatureButton
          capability="chart.vpvr"
          source="chart.toolbar-vpvr"
          pressed={preferences.vpvr}
          onActivate={() => onToggle('vpvr')}
          className={`${ROW} w-full ${preferences.vpvr && can('chart.vpvr') ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}
          data-testid="toggle-vpvr"
        >
          {can('chart.vpvr') && <CheckMark checked={preferences.vpvr} />}
          VPVR (วอลุ่มตามราคา)
        </LockedFeatureButton>
      </div>
    </>
  );
}

export interface ChartToolbarProps {
  interval: CandleInterval;
  range: CandleRange;
  preferences: ChartPreferences;
  /** Benchmarks this stock can be compared with; empty removes the button. */
  benchmarks: readonly Benchmark[];
  selectedBenchmarks: readonly Benchmark[];
  onSelectInterval(interval: CandleInterval): void;
  onSelectRange(range: CandleRange): void;
  onToggleFavoriteInterval(interval: CandleInterval): void;
  onToggleFavoriteRange(range: CandleRange): void;
  onChartType(type: ChartDisplayType): void;
  onToggle(key: ToolbarToggleKey): void;
  onToggleBenchmark(benchmark: Benchmark): void;
  onResetView(): void;
}

/**
 * The chart's control surface.
 *
 * Every control here is presentation-only: chart type, indicators, overlays and
 * favourites all re-derive from candles already in memory, so no button in this
 * toolbar can cause a market request. Only the timeframe picker changes what is
 * loaded, and only when the selected value actually changes.
 */
export function ChartToolbar({
  interval,
  range,
  preferences,
  benchmarks,
  selectedBenchmarks,
  onSelectInterval,
  onSelectRange,
  onToggleFavoriteInterval,
  onToggleFavoriteRange,
  onChartType,
  onToggle,
  onToggleBenchmark,
  onResetView,
}: ChartToolbarProps) {
  const { can } = useEntitlement();
  const active = (['ema20', 'ema50', 'ema100', 'ema200', 'rsi', 'macd'] as const).filter((key) => preferences[key]).length
    + (preferences.vpvr && can('chart.vpvr') ? 1 : 0);

  return (
    <div className="flex flex-wrap items-center gap-2 px-4" data-testid="chart-toolbar">
      <TimeframeSelector
        interval={interval}
        range={range}
        favoriteIntervals={preferences.favoriteIntervals}
        favoriteRanges={preferences.favoriteRanges}
        onSelectInterval={onSelectInterval}
        onSelectRange={onSelectRange}
        onToggleFavoriteInterval={onToggleFavoriteInterval}
        onToggleFavoriteRange={onToggleFavoriteRange}
      />

      <Menu testId="indicators-trigger" label={`อินดิเคเตอร์${active ? ` ${active}` : ''}`}>
        <IndicatorToggles preferences={preferences} onToggle={onToggle} role="menuitemcheckbox" />
        <h3 className="mt-3 px-2 text-[13px] font-semibold text-[var(--text-muted)]">ชนิดกราฟ</h3>
        {/* One shared catalog, so the menu, the saved choice and the series factory agree. */}
        {CHART_TYPE_OPTIONS.map((option) => (
          <div key={option.id} className="flex items-center gap-1">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={preferences.chartType === option.id}
              onClick={() => onChartType(option.id)}
              data-testid={`chart-type-${option.id}`}
              className={`${ROW} ${preferences.chartType === option.id ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}
            >
              <span aria-hidden="true" className="w-4 shrink-0 text-center text-xs">{preferences.chartType === option.id ? '●' : ''}</span>
              <span className="min-w-0 truncate">{option.label}</span>
            </button>
            {option.id === 'heikin-ashi' && <InfoHint term="heikinAshi" align="end" />}
          </div>
        ))}
        <button type="button" onClick={onResetView} className={`${ROW} mt-3 w-full`} data-testid="reset-view">↻ รีเซ็ตมุมมองกราฟ</button>
      </Menu>

      {benchmarks.length > 0 && (
        <Menu testId="compare-trigger" label={selectedBenchmarks.length ? `เทียบ ${selectedBenchmarks.join(', ')}` : 'เทียบหุ้น'}>
          {benchmarks.map((benchmark) => (
            <CheckRow
              key={benchmark}
              label={BENCHMARK_NAMES[benchmark]}
              checked={selectedBenchmarks.includes(benchmark)}
              onToggle={() => onToggleBenchmark(benchmark)}
              testId={`chart-compare-${benchmark}`}
            />
          ))}
        </Menu>
      )}
    </div>
  );
}

export default ChartToolbar;

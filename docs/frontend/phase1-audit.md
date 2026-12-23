# Frontend Phase 1 — Audit & Design System

Branch `feat/frontend-phase1-design-system` · backup tag `backup/pre-frontend-phase1` · 2026-12-23

## 1. Current UI architecture

| Layer | Where | State |
|---|---|---|
| Themes | `src/themes/` — 5 themes (`portkheaw` free; `bitswap`, `dokturek`, `cosmic`, `orchid` need `theme.premium`) × light/dark/system | Solid. One pure gate (`resolveTheme`), pre-paint bootstrap with CSP nonce, contrast tests over every palette. **Not changed.** |
| Design foundation | `src/themes/foundation.css` | Radius ranks, rhythm, container weights (`panel`, `panel-hero`, `panel-quiet`, `inset`), financial numerals (`figure-*`), data strips. Theme-independent. |
| Compatibility layer | `app/globals.css` `@layer utilities` | ~97 `!important` rules mapping legacy Tailwind slate/hex classes onto theme tokens. |
| Primitives | `src/components/ui/` | Button, Tabs, Modal, ResponsiveDialog, Select, Input, Switch, Skeleton, EmptyState, Toast, StatusLabel, KheawLoader… |
| Charts | `lightweight-charts` 5.2 (5 components), `recharts` (3 components), theme bridge in `src/themes/chart-theme.ts` | |
| Motion | `motion` 12 (only `FloatingDock`), CSS keyframes (price flash, Kheaw loader), global reduced-motion caps + in-app `data-reduce-motion` | |
| Pages | 50 `page.tsx` (10 admin) | |

## 2. Problems found (measured, not guessed)

| # | Problem | Evidence | Status |
|---|---|---|---|
| 1 | **Drawer had no entrance motion at all.** It used `animate-in slide-in-from-bottom zoom-in-95` — classes from `tailwindcss-animate`, which is not installed, so they compiled to nothing. | `grep` + no plugin in package.json | **Fixed** |
| 2 | **Price flash ignored the theme.** Fixed Tailwind emerald/red RGB, not `--positive`/`--negative`, so in light PortKheaw and all paid themes the flash was a different green/red from the price beside it. | `app/globals.css` | **Fixed** |
| 3 | **Toasts were see-through.** `bg-red-500/10` / `bg-emerald-500/10` (10% wash) — a toast over a price table showed the table through its text. Also Tailwind colours, not theme colours. | `Toast.tsx` | **Fixed** |
| 4 | **Duplicate toast ids.** `Date.now()` ids collide when two toasts fire in one millisecond → duplicate React key, closing one closed both. | `Toast.tsx` | **Fixed** |
| 5 | **Two legacy classes had no light-mode mapping** (`bg-slate-900/40`, `border-slate-700/60` on the zone trade-plan / S/R notes). `compat-tokens.test.ts` was already failing on `main`. | test failure on clean HEAD | **Fixed** |
| 6 | No shared motion vocabulary — durations chosen per file (200/300/500ms), no easing tokens. | `grep duration-` | **Fixed** (tokens added) |
| 7 | Dialog/Drawer still painted with hardcoded `#0F1420`/`#151B28`/`#D4FF00` via the `!important` compat layer. | `ResponsiveDialog.tsx`, `Drawer.tsx` | **Fixed** (semantic tokens) |
| 8 | 1,298 legacy palette classes + 249 hex colours in TSX still depend on the compat layer. Works, but every new legacy class is a light-mode bug waiting (see #5). | `grep` | Phase 2, page by page |
| 9 | Corner radius: 520 raw `rounded-*` vs 58 uses of the radius tokens. Top offenders: `SimulatorWorkspace` (31 × `rounded-xl`), `DashboardClient`, `StockPlannerWorkspace`. | `grep` | Phase 2 |
| 10 | Very large page components: `DashboardClient` 1,825 lines, `SimulatorWorkspace` 1,517. Hard to restyle safely. | `wc -l` | Phase 2 — split only where restyling needs it |
| 11 | Dead UI code: `Drawer`, `AssetCard`, `MockChart`, `Sparkline`, `DataSourceBadge` have **no importers**; `src/mocks/marketData.ts` is only reachable from the dead `DataSourceBadge`. | import count | Proposed removal — **needs approval** |
| 12 | No web font: Thai renders in whatever the OS has (Leelawadee UI / Thonburi / Noto Sans Thai), so the product looks different on every device. | `body { font-family }` | Proposal below — **needs approval** |
| 13 | `--color-accent-purple` is a raw `#8B5CF6` used for the "option" asset category in Portfolio — the only category colour outside the theme files. | `globals.css @theme` | Phase 2 |

## 3. Pre-existing test failures (on clean `main`, not caused by this work)

18 tests in 7 files fail on `main` before any change here:

- `StockPriceHeader.change` / `.session-integrity` (1 each) — expect "เชื่อมต่อแล้ว · รอข้อมูลสด" on a closed market; commit `6fca50c` intentionally hid that badge and the tests were not updated.
- `market-signal/gate` & `zones` (7 each) — golden snapshots out of date vs. current signal output.
- `dev/db-target` (1), `config/env/supabase-host` (suite) — environment-dependent.

Left untouched: they are business/data logic, outside a frontend pass.

## 4. What Phase 1 added

**Motion foundation** (`src/themes/foundation.css`)
- Durations: `--duration-instant` 90 · `fast` 140 · `base` 200 · `slow` 280 ms.
- Easing: `--ease-standard`, `--ease-enter`, `--ease-exit`, `--ease-spring` (CSS `linear()` spring, falls back to `enter`).
- Keyframes (transform/opacity only): `pk-fade-in`, `pk-dialog-in`, `pk-sheet-in`, `pk-panel-in-right`, `pk-toast-in`.
- Classes: `.motion-fade-in`, `.motion-dialog-in`, `.motion-sheet-in` (+ `--dialog` / `--panel` for `sm+`), `.motion-toast-in`, `.press`, `.panel-interactive`.
- Reduced motion: no new opt-out needed — the existing global caps shorten every animation to ~0ms, and every keyframe ends on the natural state.

**Components**
- `Button` — spring press feedback (`.press`), spinner `aria-hidden`.
- `Modal`, `ResponsiveDialog` — backdrop fades; bottom sheet on phones, settling dialog from `sm`.
- `ResponsiveDialog`, `Drawer` — semantic tokens instead of hardcoded hex; Drawer motion works.
- `Toast` — opaque theme surface, status icon + coloured edge, `role="alert"` for errors, errors stay 5s (others 3s), unique ids, 44px close target.
- `PortfolioSummaryCard`, `SecondaryPanels` — use the shared `.panel-interactive` hover instead of hand-written copies.

**Tests**: `src/themes/motion-foundation.test.ts`, `src/components/ui/Toast.test.tsx`.

## 5. Rules for Phase 2 (agreed defaults)

1. Never animate a price, a P&L or a portfolio value counting up. Use the price flash.
2. Never start SSR content at `opacity: 0` (hurts LCP). Animate only what arrives later.
3. Transform/opacity only. Use the duration/easing tokens; no raw `duration-300`.
4. New code uses semantic tokens (`var(--…)`), never slate/hex classes.
5. Radius by rank: `--radius-mark` / `control` / `panel` / `hero`.
6. Theme gate, theme bootstrap and `chart-theme.ts` are not touched.

## 6. Decisions needed from the owner

1. **Thai web font.** Recommendation: self-host *IBM Plex Sans Thai* or *Anuphan* via `next/font` (served from `'self'`, so CSP is fine; no npm dependency). Gives one consistent look on every device. Cost: ~40–60 KB font, a visible change on every page.
2. **Remove dead code** (#11): 5 unused components + the demo fixture.
3. **Fix or update the 18 pre-existing failing tests** — separate task, outside frontend scope.

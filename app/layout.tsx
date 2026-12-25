import type {Metadata, Viewport} from 'next';
import { headers } from 'next/headers';
import { IBM_Plex_Sans_Thai } from 'next/font/google';
import './globals.css';
import { PageSpeed } from '@/src/components/observability/PageSpeed';
import { AccountSync } from '@/src/components/layout/AccountSync';
import { NavigationRuntime } from '@/src/components/layout/NavigationRuntime';
import MainLayout from '@/src/components/layout/MainLayout';
import { StockBubblesRuntime } from '@/src/components/stock-bubbles/StockBubblesRuntime';
import { Toaster } from '@/src/components/ui/Toast';
import { LanguageProvider } from '@/src/i18n/LanguageProvider';
import { resolveRequestLanguage } from '@/src/i18n/server';
import { appConfig } from '@/src/config/app';
import { ThemeProvider } from '@/src/themes/ThemeProvider';
import { themeBootstrap } from '@/src/themes/bootstrap';
import { hasCapability } from '@/src/lib/subscription/capabilities';
import { OPEN_ACCESS } from '@/src/lib/subscription/open-access';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import { AdminPreviewBanner } from '@/src/components/subscription/AdminPreviewBanner';
import { resolvePageEntitlement } from '@/src/lib/subscription/page-entitlement';
import { ReleaseAnnouncementGate } from '@/src/components/release-notes/ReleaseAnnouncementGate';

/*
 * The product's one typeface, for Thai and Latin alike.
 *
 * Before this the app used the system stack, so Thai was set in Leelawadee UI on
 * Windows, Thonburi on Apple and Noto Sans Thai on Android — three different
 * products depending on the device. IBM Plex Sans Thai is loopless (reads as a
 * modern data tool rather than as a textbook), ships matching Latin glyphs, and
 * `next/font` self-hosts it from this origin at build time, so the
 * `font-src 'self'` CSP stays exactly as it is and no request leaves the site.
 *
 * Four weights, because those are the four the app uses (semibold 307 times,
 * bold 191, medium 172, normal for body). The handful of `font-black` /
 * `extrabold` figures resolve to 700 — the nearest real weight, never a
 * synthetic bold. `swap` keeps text visible while the font loads, and the
 * system stack after it in globals.css is the fallback metric-adjusted by
 * next/font, so the swap does not shift the layout.
 */
const plexSansThai = IBM_Plex_Sans_Thai({
  subsets: ['thai', 'latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-brand',
});

export const metadata: Metadata = {
  applicationName: appConfig.name,
  title: {
    default: `${appConfig.name} | ${appConfig.tagline}`,
    template: `%s | ${appConfig.name}`,
  },
  description: appConfig.description,
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [{ url: '/icon.svg', type: 'image/svg+xml' }, { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
    // iOS never reads the manifest for this one — it takes `apple-touch-icon`
    // at its own 180 and resamples anything else, so it gets the real 180.
    apple: [{ url: '/icons/apple-touch-icon-180.png', sizes: '180x180', type: 'image/png' }],
  },
  /*
   * `statusBarStyle` is deliberately `default`, not `black-translucent`.
   * Translucent paints the status bar text a fixed white and lets content run
   * underneath it: correct on the dark appearance, invisible on the light one,
   * where the bar sits on `#F4F7F3`. `default` hands the bar to iOS, which
   * fills it from `themeColor` below and picks a readable text colour for it —
   * so the one setting tracks both appearances instead of hard-coding one.
   */
  appleWebApp: { capable: true, title: appConfig.shortName, statusBarStyle: 'default' },
  /*
   * `capable: true` above renders only the standardised `mobile-web-app-capable`
   * — Next dropped the Apple-prefixed spelling because Chrome deprecated it.
   * iOS never followed: Safari reads `apple-mobile-web-app-capable` and nothing
   * else to decide whether a Home Screen launch opens standalone, and unlike
   * Android it does not consult the manifest's `display` at all. Without this
   * line the app installs on iOS and then opens inside Safari, address bar and
   * toolbar included — which is the whole thing this is meant to remove.
   *
   * Verified against the emitted <head>, not assumed; `mobile-web-app-capable`
   * is left to `capable` above so it is not printed twice.
   */
  other: { 'apple-mobile-web-app-capable': 'yes' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  /*
   * No `maximumScale`/`userScalable: false`. Pinch zoom is an accessibility
   * affordance and stays available; the accidental zoom this app used to suffer
   * came from two other causes, both fixed at the source in `globals.css` —
   * form controls under 16px (which iOS answers by zooming the page on focus)
   * and controls without `touch-action: manipulation` (which reserve a
   * double-tap-to-zoom gesture on every tap).
   */
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F4F7F3' },
    { media: '(prefers-color-scheme: dark)', color: '#070A08' },
  ],
};

/**
 * Pre-load bootstrap that disables Zod 4's JIT fast path IN THE BROWSER before
 * any Zod module evaluates. Zod's `allowsEval` probe calls `Function("")` to
 * feature-detect eval; under our strict CSP (no `'unsafe-eval'`) that call is
 * blocked and Chrome DevTools surfaces it as an "eval blocked" Issue
 * (zod #4461 / #5414). Zod reads `globalThis.__zod_globalConfig` when its core
 * module first loads, so pre-populating `jitless: true` here — a synchronous
 * inline script at the top of <body>, which runs during HTML parse BEFORE the
 * deferred app bundle — short-circuits the probe. Validation then uses the
 * interpreted path (identical results, no code-from-string). The server keeps
 * the JIT (no CSP there, so no violation and better throughput).
 */
const ZOD_JITLESS_BOOTSTRAP = '(globalThis.__zod_globalConfig=globalThis.__zod_globalConfig||{}).jitless=true;';

/*
  `data-appearance` is deliberately absent here. It is owned by THEME_BOOTSTRAP,
  which resolves the saved or system appearance from <head> before anything paints.
  The server cannot know that browser-only value. Hydration suppression is scoped
  to this root element because its attributes are intentionally bootstrap-owned;
  mismatches in the application subtree remain visible. `dark.css` styles the
  pre-script state so the markup is never token-less.
*/
export default async function RootLayout({children}: {children: React.ReactNode}) {
  const entitlement = await resolvePageEntitlement();
  /*
   * The per-request CSP nonce, minted in middleware.
   *
   * Both scripts below run before or alongside hydration and neither can be
   * moved into a bundle: the theme bootstrap has to execute in `<head>` before
   * the first paint or the reader sees a flash of the wrong theme, and the Zod
   * bootstrap has to be set before any module that reads it loads. Inline is the
   * requirement, so the nonce is what makes inline safe.
   *
   * Reading `headers()` costs nothing extra here — this layout already awaits
   * the reader's entitlement, so every page in the product was already rendered
   * per request. That is the fact that made a nonce policy affordable at all.
   */
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  /*
   * The paid-theme gate, resolved once per request from the same effective
   * access tier every other gate reads — so a trial, an expiry and an
   * administrator preview all move it together. `data-theme` is still rendered
   * as PortKheaw: the server cannot know which theme the reader saved, and this
   * flag is what lets the head script promote it to a paid one without ever
   * being able to flash one the reader is not entitled to.
   */
  const premiumThemesAllowed = hasCapability(entitlement.effectiveAccessTier, 'theme.premium');
  /*
   * The markup is Thai in both languages, so `lang` is too until the runtime has
   * put English on the page and says so itself. `data-language` only holds the
   * first paint back for that moment (see globals.css).
   */
  const { language, remembered } = await resolveRequestLanguage(entitlement.authenticated);
  return (
    <html lang="th" data-theme="portkheaw" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootstrap(premiumThemesAllowed) }} />
      </head>
      <body className={`${plexSansThai.variable} bg-[var(--bg)] text-[var(--text)] antialiased selection:bg-[var(--accent-soft)]`} data-language={language}>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: ZOD_JITLESS_BOOTSTRAP }} />
        <LanguageProvider language={language} remembered={remembered}>
        <ThemeProvider premiumThemesAllowed={premiumThemesAllowed}>
          <EntitlementProvider
            tier={entitlement.effectiveAccessTier}
            authenticated={entitlement.authenticated}
            trialOffer={entitlement.trialOffer}
            openAccess={OPEN_ACCESS}
          >
            <MainLayout
              authenticated={entitlement.authenticated}
              isAdmin={entitlement.isAdmin}
              banner={<AdminPreviewBanner entitlement={entitlement} />}
              announcement={entitlement.authenticated ? <ReleaseAnnouncementGate /> : null}
            >
              {children}
            </MainLayout>
            <NavigationRuntime />
            <AccountSync authenticated={entitlement.authenticated} />
            <PageSpeed />
            <StockBubblesRuntime authenticated={entitlement.authenticated} />
            <Toaster />
          </EntitlementProvider>
        </ThemeProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { ChevronDown, Lock } from 'lucide-react';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { plannerAcceptsAsset, type PlannerAssetType } from '@/src/lib/tools/planner-asset-scope';
import { StockPlanFigures, useStockPlanSummary } from '@/src/components/stock/StockPlanSummary';
import styles from './analysis.module.css';

/**
 * วางแผนเข้า–ออกหุ้นตัวนี้ — the one road from a stock to a plan about it.
 *
 * It sits in the Analysis tab, after มูลค่าเหมาะสม and the technical
 * signal, and nowhere else. Standing on its own between the price header and
 * the tab bar it read as another piece of navigation and as the loudest thing on
 * a page that exists to show a stock; here it is the next step from what the
 * reader has just finished reading — what the business and the chart say of this
 * instrument, and then their own plan.
 *
 * One button, because planning is the next step and not another card to read. A
 * reader who has already saved a plan gets its four figures under it, folded.
 *
 * It carries only the symbol. The Planner resolves its own baseline from the
 * canonical accepted price when it opens, so a quote passed through the URL here
 * would be a second copy that could be stale by the time the form rendered, and
 * the plan would be measured from a number nobody is looking at any more.
 *
 * Two gates, and neither is invented here:
 *
 *   * `plannerAcceptsAsset` — the planner's own scope, keyed on the instrument
 *     resolver's `assetType`. An index reaches this tab (Analysis is hidden
 *     only for crypto and commodities), and offering to plan one would be offering a workspace
 *     that refuses it on arrival. Nothing classifies by symbol letters here.
 *   * the entitlement matrix — a locked reader gets the same upgrade prompt every
 *     other locked surface opens, naming the plan the matrix returns, rather than
 *     a link into a workspace the server will refuse to render for them. It is
 *     also what decides whether the card reads a saved plan at all.
 */
export function PlanThisStockCta({
  symbol,
  assetType,
  currency,
}: {
  symbol: string;
  /** The resolver's own classification, as Stock Detail already holds it. */
  assetType: string | null;
  /** The currency the header quotes this instrument in, so the figures agree with it. */
  currency: string | null;
}) {
  const router = useRouter();
  const { can, requestUpgrade } = useEntitlement();
  const unlocked = can('planner.stock');
  const summary = useStockPlanSummary(symbol, unlocked, currency);

  /*
   * `unknown` is the planner's fail-safe value for "nobody has classified this",
   * and it is refused — which is exactly what an unresolved `assetType` is.
   */
  if (!plannerAcceptsAsset((assetType ?? 'unknown') as PlannerAssetType).supported) return null;

  const action = `${summary.hasPlan ? 'แก้ไขแผน' : 'วางแผน'}เข้า–ออกหุ้นตัวนี้`;

  return (
    <section data-testid="stock-detail-plan-section" aria-label="แผนเข้า–ออกหุ้น" className="px-5 pt-6">
      <button
        type="button"
        data-testid="stock-detail-plan-cta"
        data-locked={unlocked ? 'false' : 'true'}
        onClick={() => {
          if (unlocked) {
            router.push(`/tools/stock-planner?symbol=${encodeURIComponent(symbol)}`);
            return;
          }
          requestUpgrade({ capability: 'planner.stock', source: 'stock-detail.plan-cta' });
        }}
        className={styles.secondary}
      >
        {unlocked ? null : <Lock aria-hidden="true" size={16} className="shrink-0" />}
        <span className="min-w-0 break-words">{action}</span>
      </button>
      {summary.hasPlan ? (
        <details className={`${styles.disclosure} mt-1`}>
          <summary>ดูแผนของคุณ <ChevronDown aria-hidden="true" size={18} /></summary>
          <StockPlanFigures view={summary} />
          {summary.note && <p data-testid="stock-detail-plan-note" className={`${styles.small} mt-2`}>{summary.note}</p>}
        </details>
      ) : null}
    </section>
  );
}

export default PlanThisStockCta;

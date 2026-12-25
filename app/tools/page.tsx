'use client';
import Header from '@/src/components/layout/Header';
import { MarketInsightsPanel } from '@/src/components/dashboard/MarketInsights';
import { ChevronRight, Dices, FlaskConical, Lock, Target, type LucideIcon } from 'lucide-react';
import { ResumeSimulation } from '@/src/components/tools/ResumeSimulation';
import { useRouter } from 'next/navigation';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { PLAN_DISPLAY_NAME } from '@/src/lib/subscription/upgrade-copy';
import { TOOL_ASSET_SCOPE_LABEL, TOOL_CATALOG, TOOL_CATEGORIES, toolRequiredTier, type ToolCatalogEntry } from '@/src/lib/tools/catalog';

const TOOL_ICONS: Readonly<Record<string, LucideIcon>> = { 'what-if': FlaskConical, 'monte-carlo': Dices, 'stock-planner': Target };

export default function ToolsPage() {
  const router = useRouter();
  const { can, requestUpgrade, openAccess, signUpUnlocks } = useEntitlement();

  /*
    A locked card opens the same upgrade prompt every other locked surface opens,
    rather than routing to a workspace whose every control is padlocked. The
    prompt names the plan the matrix returned, so the badge and the dialog can
    never disagree.
  */
  function activate(tool: ToolCatalogEntry, unlocked: boolean) {
    if (unlocked) {
      router.push(tool.route);
      return;
    }
    requestUpgrade({ capability: tool.capability, source: `tools.card.${tool.id}` });
  }

  return (
    <div>
      <Header title="เครื่องมือ" subtitle="ทดลองสถานการณ์และดูความเสี่ยงก่อนตัดสินใจ" />

      <div className="w-full max-w-full min-w-0 space-y-8 p-4 md:p-8">
        <ResumeSimulation />
        {/*
          Each card leads with the question the tool answers, because a reader
          arrives with a question and not with the name of a technique. The name,
          the plan and the instrument follow it as facts.
        */}
        {TOOL_CATEGORIES.map((category) => {
          const tools = TOOL_CATALOG.filter((tool) => tool.category === category);
          if (tools.length === 0) return null;
          return (
            <section key={category} className="min-w-0">
              <h2 className="section-eyebrow">{category}</h2>
              <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {tools.map((tool) => {
                  const tier = toolRequiredTier(tool);
                  const unlocked = can(tool.capability);
                  const Icon = TOOL_ICONS[tool.id] ?? FlaskConical;
                  const planName = signUpUnlocks && !unlocked
                    ? 'สมัครฟรี'
                    : tier && !(openAccess && unlocked) ? PLAN_DISPLAY_NAME[tier] : null;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => activate(tool, unlocked)}
                      data-testid={`tool-card-${tool.id}`}
                      data-capability={tool.capability}
                      data-required-tier={tier ?? ''}
                      data-locked={unlocked ? 'false' : 'true'}
                      aria-label={unlocked ? tool.question : signUpUnlocks ? `${tool.question} — สมัครฟรีเพื่อใช้งาน` : `${tool.question} — ต้องใช้แพ็กเกจ ${planName ?? ''}`}
                      className="press group flex min-w-0 items-start gap-3 rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:p-5"
                    >
                      <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-[var(--accent-soft)] text-[var(--accent)]"><Icon size={20} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-base font-bold leading-snug text-[var(--text)]">{tool.question}</span>
                        <span className="mt-1.5 block break-words text-sm leading-relaxed text-[var(--text-secondary)]">{tool.description}</span>
                        <span className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                          {planName && (
                            <span className={`inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-mark)] px-2 py-0.5 font-bold ${unlocked ? 'bg-[var(--surface-elevated)] text-[var(--text-muted)]' : 'bg-[var(--accent-soft)] text-[var(--accent)]'}`}>
                              {!unlocked && <Lock aria-hidden="true" size={10} />}
                              {planName}
                            </span>
                          )}
                          <span>{tool.title}</span>
                          {/* The one thing a reader cannot infer from the name: which instrument it takes. */}
                          <span data-testid={`tool-scope-${tool.id}`}>{TOOL_ASSET_SCOPE_LABEL[tool.assetScope]}</span>
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" size={18} className="mt-3 shrink-0 text-[var(--text-muted)]" />
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        {/* Moved here from the Home page; see MarketInsights.tsx. */}
        <MarketInsightsPanel />
      </div>
    </div>
  );
}

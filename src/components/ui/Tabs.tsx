'use client';
import * as React from "react"
import { useReducedMotion } from "@/src/hooks/useReducedMotion"
import { cn } from "@/src/utils/cn"

interface TabsProps {
  tabs: string[]
  activeTab: string
  /** What a tab is called on screen, when that differs from its key. */
  labels?: Readonly<Record<string, string>>
  onChange: (tab: string) => void
  className?: string
}

/** The rule's own width. It is scaled from here, so its width never animates. */
const RULE_PX = 100
const RULE_STYLE = { width: RULE_PX }

/**
 * The app's tab strip, as an underlined rail rather than a row of pills.
 *
 * The pills it replaces were the most template-looking control in the product:
 * `text-[10px] uppercase tracking-widest` inside a bordered capsule, which is a
 * treatment that says "generic dashboard" before it says which section you are
 * in — and at 10px micro-caps the names were also the hardest text on the page
 * to read. Names are now set at their natural case and size, and the thing that
 * marks the current one is a 2px accent rule sitting on the strip's own
 * baseline: the pattern an analysis tool uses, and one that costs no box.
 *
 * Structure is two elements for one reason. The rule belongs to the OUTER
 * element and the scroll belongs to the inner one, because `overflow-x: auto`
 * computes `overflow-y: auto` as well, and a marker that hangs even a pixel
 * below its scroll container gets clipped by it. `-mb-px` slides the rail down
 * so each tab's own bottom border lands exactly on the shared rule.
 *
 * The marker is one element per strip, INSIDE the scroller, so it scrolls with the
 * names and is never cut off; it travels by transform. Belonging to its own strip
 * is also why two strips on a page cannot trade markers, as a shared `layoutId`
 * would let them. Until it has been measured the chosen tab draws its own border,
 * which is what the server sends.
 *
 * Deliberately still plain `<button>`s. Adding `role="tablist"`/`role="tab"`
 * would promise a matching `tabpanel` and roving focus that the call sites do
 * not implement, which reads worse to a screen reader than honest buttons.
 */
export function Tabs({ tabs, activeTab, labels, onChange, className }: TabsProps) {
  const scrollerRef = React.useRef<HTMLDivElement>(null)
  const ruleRef = React.useRef<HTMLSpanElement>(null)
  const [placed, setPlaced] = React.useState(false)
  const reducedMotion = useReducedMotion()

  /** Puts the rule under the chosen tab. False when that tab is not in the strip. */
  const place = React.useCallback((travel: boolean) => {
    const rule = ruleRef.current
    const tab = scrollerRef.current?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!rule) return null
    rule.style.transition = travel ? "transform var(--duration-slow) var(--ease-enter)" : "none"
    rule.style.opacity = tab?.offsetWidth ? "1" : "0"
    if (tab) rule.style.transform = `translateX(${tab.offsetLeft}px) scaleX(${tab.offsetWidth / RULE_PX})`
    return tab ?? null
  }, [])

  const settled = React.useRef(false)
  React.useLayoutEffect(() => {
    const travel = settled.current && !reducedMotion
    const tab = place(travel)
    const scroller = scrollerRef.current
    const measured = Boolean(tab?.offsetWidth)
    setPlaced(measured)
    if (settled.current && tab && scroller) {
      // Sideways only: `scrollIntoView` would also move the page.
      const cutOff = tab.offsetLeft < scroller.scrollLeft
        || tab.offsetLeft + tab.offsetWidth > scroller.scrollLeft + scroller.clientWidth
      if (cutOff) {
        scroller.scrollTo?.({
          left: tab.offsetLeft - (scroller.clientWidth - tab.offsetWidth) / 2,
          behavior: travel ? "smooth" : "instant",
        })
      }
    }
    settled.current = measured
  }, [activeTab, place, reducedMotion])

  // A late font, a new label or a strip that was hidden: the rule follows at once.
  React.useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller || typeof ResizeObserver === "undefined") return
    let first = true
    const observer = new ResizeObserver(() => {
      // The first report is the size already used, and may arrive mid-travel.
      if (first && settled.current) { first = false; return }
      first = false
      settled.current = Boolean(place(false)?.offsetWidth)
      setPlaced(settled.current)
    })
    for (const tab of scroller.querySelectorAll("button")) observer.observe(tab)
    return () => observer.disconnect()
  }, [place, tabs.length])

  return (
    <div className={cn("min-w-0 border-b border-[var(--hairline)]", className)}>
      <div ref={scrollerRef} className="relative -mb-px flex min-w-0 gap-5 overflow-x-auto scrollbar-hide sm:gap-6">
        {tabs.map((tab) => {
          const active = activeTab === tab
          return (
            <button
              key={tab}
              type="button"
              onClick={() => onChange(tab)}
              aria-current={active ? 'true' : undefined}
              className={cn(
                "shrink-0 whitespace-nowrap border-b-2 px-0.5 text-sm font-semibold transition-colors",
                active
                  ? cn(placed ? "border-transparent" : "border-[var(--accent)]", "text-[var(--text)]")
                  : "border-transparent text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              )}
            >
              {labels?.[tab] ?? tab}
            </button>
          )
        })}
        <span
          ref={ruleRef}
          aria-hidden="true"
          data-testid="tabs-rule"
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 origin-left bg-[var(--accent)] opacity-0"
          style={RULE_STYLE}
        />
      </div>
    </div>
  )
}

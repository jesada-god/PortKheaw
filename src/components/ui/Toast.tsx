'use client';
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { animate } from 'motion/mini'
import { create } from 'zustand'
import { AlertCircle, CheckCircle2, Info, X, type LucideIcon } from 'lucide-react'
import { useReducedMotion } from '@/src/hooks/useReducedMotion'
import { cn } from '@/src/utils/cn'
import { canAnimate } from './overlay-motion'

interface Toast {
  id: string
  title: string
  message?: string
  type?: 'success' | 'error' | 'info'
  /** One follow-up, such as "ย้อนกลับ". A toast that carries one stays long enough to reach it. */
  action?: { label: string; onClick: () => void }
}

interface ToastStore {
  toasts: Toast[]
  addToast: (toast: Omit<Toast, 'id'>) => void
  removeToast: (id: string) => void
}

/*
 * How long a toast stays. An error keeps the reader's attention longer than a
 * confirmation because it is usually the one they have to act on, and three
 * seconds is shorter than it takes to read a two-line Thai error message.
 */
export const TOAST_DURATION_MS = 3000
export const TOAST_ERROR_DURATION_MS = 5000
export const TOAST_ACTION_DURATION_MS = 7000

/*
 * A counter rather than `Date.now()`: two toasts raised in the same
 * millisecond (a save that reports success and a follow-up warning) used to get
 * the same id, so React saw a duplicate key and dismissing one removed both.
 */
let toastSequence = 0

export const useToast = create<ToastStore>((set) => ({
  toasts: [],
  addToast: (toast) => {
    toastSequence += 1
    const id = `toast-${toastSequence}`
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }))
    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
    }, toast.action ? TOAST_ACTION_DURATION_MS : toast.type === 'error' ? TOAST_ERROR_DURATION_MS : TOAST_DURATION_MS)
  },
  removeToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}))

/*
 * The status is carried by the icon and a tinted edge, and the toast itself is
 * an OPAQUE surface. The old fills were `bg-red-500/10` and `bg-emerald-500/10`
 * — 10% washes with nothing behind them, so a toast floating over a price table
 * showed the table's figures through its own text. The colours were also the
 * Tailwind palette rather than the theme's `--negative`/`--positive`.
 */
const TONE: Record<NonNullable<Toast['type']>, { icon: LucideIcon; color: string; edge: string }> = {
  success: { icon: CheckCircle2, color: 'text-[var(--positive)]', edge: 'before:bg-[var(--positive)]' },
  error: { icon: AlertCircle, color: 'text-[var(--negative)]', edge: 'before:bg-[var(--negative)]' },
  info: { icon: Info, color: 'text-[var(--info)]', edge: 'before:bg-[var(--info)]' },
}

const EXIT_MS = 140
/** Swiped past this share of its width, or faster than this (px per second), a toast goes. */
const SWIPE_SHARE = 0.35
const SWIPE_SPEED = 500
const SLOP_PX = 6

export function Toaster() {
  const { toasts, removeToast } = useToast()
  const reducedMotion = useReducedMotion()
  /*
   * What is on screen: the store's list, plus any toast still on its way out. The
   * store stays the truth about what there IS to say, so nothing else in the app has
   * to know that leaving takes a moment.
   */
  const [shown, setShown] = useState<Toast[]>(toasts)
  if (toasts.some((toast) => !shown.includes(toast))) {
    setShown([...shown, ...toasts.filter((toast) => !shown.includes(toast))])
  }

  // The ones left behind glide into the space instead of jumping to it.
  const listRef = useRef<HTMLDivElement>(null)
  const tops = useRef(new Map<Element, number>())
  useLayoutEffect(() => {
    const now = new Map<Element, number>()
    for (const item of listRef.current?.children ?? []) {
      const top = (item as HTMLElement).offsetTop - (listRef.current?.offsetHeight ?? 0)
      const before = tops.current.get(item)
      now.set(item, top)
      if (before !== undefined && before !== top && !reducedMotion && canAnimate(item)) {
        animate(item, { transform: [`translate3d(0, ${before - top}px, 0)`, 'none'] }, { duration: 0.2, ease: [0.2, 0, 0, 1] })
      }
    }
    tops.current = now
  }, [shown, reducedMotion])

  /*
   * Above the dock at every width. The old `sm:bottom-4` assumed the bottom
   * strip was a mobile-only navigation; the capsule is there on desktop too, and
   * a toast pinned to the viewport edge would sit behind it.
   */
  return (
    <div ref={listRef} aria-live="polite" className="fixed left-4 right-4 bottom-[calc(var(--dock-clearance)+0.25rem)] sm:left-auto sm:right-4 z-50 flex flex-col gap-2 pointer-events-none">
      {shown.map((toast) => (
        <ToastItem
          key={toast.id}
          toast={toast}
          leaving={!toasts.includes(toast)}
          reducedMotion={reducedMotion}
          onDismiss={() => removeToast(toast.id)}
          onGone={() => setShown((current) => current.filter((item) => item !== toast))}
        />
      ))}
    </div>
  )
}

function ToastItem({ toast, leaving, reducedMotion, onDismiss, onGone }: {
  toast: Toast
  leaving: boolean
  reducedMotion: boolean
  onDismiss: () => void
  onGone: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  /** How far, and which way, a swipe had taken it when it was let go. */
  const swiped = useRef(0)
  const gone = useRef(onGone)
  useLayoutEffect(() => { gone.current = onGone })
  useLayoutEffect(() => {
    if (!leaving) return
    const item = ref.current
    if (reducedMotion || !canAnimate(item)) { gone.current(); return }
    const x = swiped.current
    const away = x === 0 ? 'translate3d(0, 8px, 0) scale(0.98)' : `translate3d(${x + Math.sign(x) * item.offsetWidth}px, 0, 0)`
    animate(item, { opacity: 0, transform: away }, { duration: EXIT_MS / 1000, ease: [0.4, 0, 1, 1] })
    const timer = window.setTimeout(() => gone.current(), EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [leaving, reducedMotion])

  const onPointerDown = (event: ReactPointerEvent) => {
    const item = ref.current
    // A mouse has the close button, and keeps its drag for selecting the words.
    if (!item || leaving || event.pointerType === 'mouse' || !event.isPrimary || (event.target as Element).closest('button')) return
    const { pointerId, clientX: startX, timeStamp: startedAt } = event
    let x = 0
    const track = (moved: PointerEvent) => {
      if (moved.pointerId !== pointerId) return
      if (moved.type === 'pointermove') {
        x = moved.clientX - startX
        if (Math.abs(x) > SLOP_PX) {
          item.style.transform = `translate3d(${x}px, 0, 0)`
          item.style.opacity = String(1 - Math.min(0.6, Math.abs(x) / item.offsetWidth))
        }
        return
      }
      for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.removeEventListener(type, track)
      const speed = Math.abs(x) / Math.max(1, moved.timeStamp - startedAt) * 1000
      if (moved.type === 'pointerup' && Math.abs(x) > SLOP_PX && (Math.abs(x) > item.offsetWidth * SWIPE_SHARE || speed > SWIPE_SPEED)) {
        swiped.current = x
        onDismiss()
      } else if (reducedMotion || !canAnimate(item)) {
        item.style.transform = ''
        item.style.opacity = ''
      } else if (Math.abs(x) > SLOP_PX) {
        animate(item, { opacity: 1, transform: 'none' }, { duration: 0.2, ease: [0.16, 1, 0.3, 1] })
      }
    }
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, track)
  }

  const tone = TONE[toast.type ?? 'info']
  const Icon = tone.icon
  return (
    <div
      ref={ref}
      inert={leaving}
      onPointerDown={onPointerDown}
      // An error interrupts; a confirmation waits its turn.
      role={toast.type === 'error' ? 'alert' : 'status'}
      data-testid="toast"
      data-toast-type={toast.type ?? 'info'}
      className={cn(
        'motion-toast-in pointer-events-auto relative flex w-full touch-pan-y items-start gap-3 overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border-strong)] bg-[var(--surface)] py-3 pl-4 pr-2 text-[var(--text)] shadow-[var(--shadow)] sm:w-auto sm:min-w-[300px] sm:max-w-md',
        "before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:content-['']",
        tone.edge,
      )}
    >
      <Icon aria-hidden="true" size={18} className={cn('mt-0.5 flex-none', tone.color)} />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <h4 className="text-sm font-semibold leading-5">{toast.title}</h4>
        {toast.message && <p className="mt-0.5 text-xs leading-5 text-[var(--text-secondary)]">{toast.message}</p>}
      </div>
      {toast.action && <button
        type="button"
        onClick={() => { onDismiss(); toast.action!.onClick() }}
        className="-my-1.5 min-h-9 flex-none rounded-full border border-[var(--border-strong)] px-3 text-xs font-bold text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)]"
      >
        {toast.action.label}
      </button>}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="ปิดข้อความแจ้งเตือน"
        className="-my-2.5 flex min-h-11 min-w-11 flex-none items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
      >
        <X aria-hidden="true" size={16} />
      </button>
    </div>
  )
}

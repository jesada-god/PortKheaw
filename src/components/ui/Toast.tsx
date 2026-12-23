'use client';
import { create } from 'zustand'
import { AlertCircle, CheckCircle2, Info, X, type LucideIcon } from 'lucide-react'
import { cn } from '@/src/utils/cn'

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

export function Toaster() {
  const { toasts, removeToast } = useToast()

  /*
   * Above the dock at every width. The old `sm:bottom-4` assumed the bottom
   * strip was a mobile-only navigation; the capsule is there on desktop too, and
   * a toast pinned to the viewport edge would sit behind it.
   */
  return (
    <div aria-live="polite" className="fixed left-4 right-4 bottom-[calc(var(--dock-clearance)+0.25rem)] sm:left-auto sm:right-4 z-50 flex flex-col gap-2 pointer-events-none">
      {toasts.map((toast) => {
        const tone = TONE[toast.type ?? 'info']
        const Icon = tone.icon
        return (
          <div
            key={toast.id}
            // An error interrupts; a confirmation waits its turn.
            role={toast.type === 'error' ? 'alert' : 'status'}
            data-testid="toast"
            data-toast-type={toast.type ?? 'info'}
            className={cn(
              'motion-toast-in pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border-strong)] bg-[var(--surface)] py-3 pl-4 pr-2 text-[var(--text)] shadow-[var(--shadow)] sm:w-auto sm:min-w-[300px] sm:max-w-md',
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
              onClick={() => { removeToast(toast.id); toast.action!.onClick() }}
              className="-my-1.5 min-h-9 flex-none rounded-full border border-[var(--border-strong)] px-3 text-xs font-bold text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              {toast.action.label}
            </button>}
            <button
              type="button"
              onClick={() => removeToast(toast.id)}
              aria-label="ปิดข้อความแจ้งเตือน"
              className="-my-2.5 flex min-h-11 min-w-11 flex-none items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

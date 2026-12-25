'use client';

import type { MouseEvent, ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { stockDetailHref } from '@/src/lib/instruments/routes';
import { InstrumentLogo } from './InstrumentLogo';

/** What a row already has on screen, in the words and formats that row uses. */
export interface StockPeek {
  symbol: string;
  companyName: string | null;
  logoUrl: string | null;
  price: ReactNode;
  change: ReactNode;
  /** The day's line. Left out when there is no real one to draw. */
  chart?: ReactNode;
  details?: ReactNode;
}

/**
 * Whether a tap on a stock link should open the sheet instead of the page.
 *
 * The row stays an ordinary link: a new tab, a middle click, a copied address and a
 * wide screen all keep working because this declines every one of them. Asked at the
 * moment of the tap, so nothing has to be measured or re-rendered beforehand.
 */
export function opensPeek(event: MouseEvent): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  return window.matchMedia?.('(max-width: 767.98px)').matches ?? false;
}

/**
 * A stock at a glance, on a phone, without leaving the list.
 *
 * It is given everything it shows and asks the server for nothing, not even the
 * page behind its button (`prefetch={false}`): opening it costs no more than the tap.
 * Back closes it, through `useDialogA11y` like every other dialog. Following the button
 * replaces the sheet's history entry, so Back from the stock page lands on the list.
 */
export function StockPeekSheet({ stock, onClose }: { stock: StockPeek | null; onClose: () => void }) {
  return (
    <Modal
      isOpen={stock !== null}
      onClose={onClose}
      title={stock?.symbol ?? ''}
      footer={stock && (
        <Link
          href={stockDetailHref(stock.symbol)}
          prefetch={false}
          data-testid="stock-peek-open"
          className="press flex min-h-12 w-full items-center justify-center gap-1 rounded-[var(--radius-control)] bg-[var(--accent)] px-4 text-sm font-bold text-[var(--accent-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)]"
        >
          ดูรายละเอียดเต็ม <ChevronRight aria-hidden="true" size={16} />
        </Link>
      )}
    >
      {stock && (
        <div className="space-y-4" data-testid={`stock-peek-${stock.symbol}`}>
          <div className="flex min-w-0 items-center gap-3">
            <InstrumentLogo symbol={stock.symbol} companyName={stock.companyName ?? stock.symbol} logoUrl={stock.logoUrl} size={36} appearance="plain" />
            <span className="min-w-0 flex-1 text-sm leading-6 text-[var(--text-secondary)]">{stock.companyName ?? stock.symbol}</span>
            <span className="shrink-0 text-right">
              <span className="figure-data block text-lg font-bold text-[var(--text)]">{stock.price}</span>
              <span className="block">{stock.change}</span>
            </span>
          </div>
          {stock.chart}
          {stock.details}
        </div>
      )}
    </Modal>
  );
}

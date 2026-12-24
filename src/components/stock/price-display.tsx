'use client';

import { createContext, useContext, useMemo } from 'react';
import type { PriceDisplayCurrency } from './price-header';

/**
 * The one way money is written on the stock page.
 *
 * The USD/THB switch applies to every price, level and per-share figure, never
 * to a ratio, a percentage or a volume.
 */
export interface PriceDisplay {
  /** The code printed after a price. `null` while it is unknown. */
  currency: string | null;
  /** Source price × this = shown price. */
  scale: number;
  /** Decimals for this instrument: two, or more for one priced under 1. */
  decimals: number;
  /** `206.87 USD`; `null` when there is no value. */
  format: (value: number | null | undefined, digits?: { min?: number; max?: number }) => string | null;
}

/** Decided by the instrument's own price, so its change and levels match it. */
export function priceDecimals(price: number | null | undefined): number {
  if (price === null || price === undefined || !(price > 0) || price >= 1) return 2;
  // Four decimals would print the smallest coins as 0.0000.
  return price < 0.001 ? 8 : 4;
}

export function createPriceDisplay(
  sourceCurrency: string | null,
  selected: PriceDisplayCurrency,
  usdThbRate: number | null,
  decimals = 2,
): PriceDisplay {
  const source = sourceCurrency?.toUpperCase() ?? null;
  const converts = selected === 'THB'
    && source === 'USD'
    && usdThbRate !== null
    && Number.isFinite(usdThbRate)
    && usdThbRate > 0;
  // Without a verified rate the prices stay in dollars, and say so.
  const scale = converts ? usdThbRate : 1;
  const currency = converts ? 'THB' : source;
  return {
    currency,
    scale,
    decimals,
    format: (value, { min = decimals, max = min } = {}) => {
      if (value === null || value === undefined || !Number.isFinite(value)) return null;
      const number = (value * scale).toLocaleString('en-US', {
        minimumFractionDigits: min,
        maximumFractionDigits: Math.max(min, max),
      });
      return currency ? `${number} ${currency}` : number;
    },
  };
}

const Context = createContext<PriceDisplay | null>(null);
export const PriceDisplayProvider = Context.Provider;

/** The one display a page provides; stable until the currency, rate or precision changes. */
export function usePagePriceDisplay(
  sourceCurrency: string | null,
  selected: PriceDisplayCurrency,
  rate: number | null,
  price: number | null,
): PriceDisplay {
  const decimals = priceDecimals(price);
  return useMemo(
    () => createPriceDisplay(sourceCurrency, selected, rate, decimals),
    [sourceCurrency, selected, rate, decimals],
  );
}

/** Falls back to the caller's own currency where no page provides one. */
export function usePriceDisplay(sourceCurrency: string | null): PriceDisplay {
  const provided = useContext(Context);
  return useMemo(() => provided ?? createPriceDisplay(sourceCurrency, 'USD', null), [provided, sourceCurrency]);
}

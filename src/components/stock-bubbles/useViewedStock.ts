'use client';

import { useEffect } from 'react';
import { leaveStock, updateViewedPrice, viewStock } from './current-stock';

/** Tells the bubbles which stock is open. It becomes one when the page is left, however that happens. */
export function useViewedStock({ symbol, name, logo, price, prevClose }: {
  symbol: string;
  name: string;
  logo: string | null;
  /** The header's own price and comparison base, so both show one percentage. */
  price: number | null;
  prevClose: number | null;
}) {
  useEffect(() => leaveStock, [symbol]);
  useEffect(() => { viewStock({ symbol, name, logo: logo ?? undefined }); }, [symbol, name, logo]);
  // Apart from the above: a tick must not close the fan or write to storage.
  useEffect(() => {
    if (price !== null && prevClose !== null) updateViewedPrice(symbol, { price, prevClose });
  }, [symbol, name, logo, price, prevClose]);
}

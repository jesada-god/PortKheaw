export interface BubblePrice {
  price: number;
  /** The close the day's change is measured from. */
  prevClose: number;
}

export interface BubbleStock extends Partial<BubblePrice> {
  symbol: string;
  name?: string;
  logo?: string;
  pct?: number;
}

export interface StockBubblesInstance {
  view(stock: BubbleStock): void;
  leave(): void;
  update(symbol: string, patch: Partial<Omit<BubbleStock, 'symbol'>>): void;
  symbols(): string[];
  /** Last viewed first, the open stock included. */
  recent(): BubbleStock[];
  /** Shows this list instead. */
  adopt(list: BubbleStock[]): void;
  clear(): void;
  destroy(): void;
}

export interface StockBubblesOptions {
  onOpen?: (stock: BubbleStock) => void;
  onChange?: (symbols: string[]) => void;
  max?: number;
  top?: number;
  bottom?: number;
  /** The stock whose page is loading right now; it is never drawn as a bubble. */
  viewing?: string | null;
  storageKey?: string;
}

declare global {
  interface Window {
    /** Set by importing `stock-bubbles.js`, which only works in a browser. */
    StockBubbles?: { create(options?: StockBubblesOptions): StockBubblesInstance };
  }
}

import { createContext } from 'react';

/**
 * Where the page header keeps room for the reader's cost, which the chart is the
 * one to load. Without a header the cost stays above the chart.
 */
export const ChartHeaderSlot = createContext<HTMLElement | null>(null);

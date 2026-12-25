import 'server-only';
import calibrationFile from './calibration.json';
import type { Calibration } from './engine';
import type { UniverseCompany } from './store';
import rows from './universe.json';

/** The largest US-listed filers by revenue, whose multiples make the industry groups. */
export const VALUATION_UNIVERSE: readonly UniverseCompany[] = (rows as Array<[string, string, string, string]>)
  .map(([symbol, cik, sic, name]) => ({ symbol, cik, sic, name }));

/** Written by `npm run valuation:backtest -- --write`; never by hand. */
export const CALIBRATION = calibrationFile as Calibration & { modelVersion: string };

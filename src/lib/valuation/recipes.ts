import type { Category, MethodId } from './config';
import members from './profiles.json';

/**
 * What kind of business a company is, and how that kind is valued.
 *
 * A company's kind is a judgement, not a calculation: `profiles.json` holds it for
 * every company in the universe and may be edited by hand; a company outside it is
 * asked of the model once (`sources/profile-model.ts`). Only the kind is ever chosen
 * that way. Every number still comes from the accounts and the formulas.
 */
export type ProfileId = keyof typeof members;

export interface Recipe {
  weights: Partial<Record<MethodId, number>>;
  /** Profit goes up and down with a cycle: the normal margin is taken over up to ten years. */
  cycle: boolean;
}

/** Kinds left on the industry formulas, and the formula their reason describes. */
export const KEPT_FORMULA: Partial<Record<ProfileId, Category>> = { bank: 'financial', capital: 'financial', property: 'reit' };

export const PROFILE_IDS = Object.keys(members) as ProfileId[];
export const isProfileId = (value: unknown): value is ProfileId => typeof value === 'string' && Object.hasOwn(members, value);

const BY_SYMBOL = new Map(PROFILE_IDS.flatMap((id) => (members[id] as string[]).map((symbol) => [symbol, id] as const)));
export const profileOf = (symbol: string): ProfileId | null => BY_SYMBOL.get(symbol) ?? null;

const SALES_PROFIT = { 'own-ps': 0.4, 'own-pe': 0.4, dcf: 0.2 };
const MIXED = { 'own-pe': 0.3, 'own-ev-ebitda': 0.3, 'own-ps': 0.2, dcf: 0.2 };
const SALES = { 'own-ps': 0.5, 'sector-ev-sales': 0.2, dcf: 0.3 };
const PROFIT = { 'own-pe': 0.5, 'sector-pe': 0.2, dcf: 0.3 };
const ENTERPRISE = { 'own-ev-ebitda': 0.6, 'sector-ev-ebitda': 0.2, 'own-pb': 0.2 };
const PROFIT_ENTERPRISE = { 'own-pe': 0.4, 'own-ev-ebitda': 0.4, 'sector-pe': 0.1, 'sector-ev-ebitda': 0.1 };
const BOOK_PROFIT = { 'own-pb': 0.5, 'own-pe': 0.5 };
const CYCLE = { 'own-ev-ebitda': 0.4, 'own-pb': 0.4, 'own-pe': 0.2 };
const EARNINGS_BOOK = { 'own-pe': 0.6, 'sector-pe': 0.2, 'own-pb': 0.2 };
const steady = (weights: Recipe['weights']): Recipe => ({ weights, cycle: false });

/**
 * Each recipe was picked from a short list on the tuning years and kept only if the
 * later years did not contradict it (docs/fair-value.md). `bank`, `capital` and
 * `property` have none: nothing tried beat the formulas they already had.
 */
export const RECIPES: Partial<Record<ProfileId, Recipe>> = {
  insurer: steady(EARNINGS_BOOK), 'managed-care': steady(EARNINGS_BOOK),
  toll: steady(PROFIT),
  chip: steady(SALES_PROFIT), software: steady(SALES_PROFIT), medtech: steady(SALES_PROFIT), 'health-service': steady(SALES_PROFIT),
  retail: steady(SALES_PROFIT), service: steady(SALES_PROFIT),
  hardware: steady({ 'own-ps': 0.4, 'own-ev-ebitda': 0.4, 'own-pe': 0.2 }),
  pharma: steady(MIXED), platform: steady(MIXED), leisure: steady(MIXED), distributor: steady(MIXED),
  young: steady(SALES), staples: steady(SALES), 'telecom-media': steady(SALES),
  industrial: steady(PROFIT_ENTERPRISE), freight: steady(PROFIT_ENTERPRISE), midstream: steady(PROFIT_ENTERPRISE),
  defense: steady(ENTERPRISE), vehicle: steady(ENTERPRISE), airline: steady(ENTERPRISE), material: steady(ENTERPRISE),
  builder: steady(BOOK_PROFIT), lessor: steady(BOOK_PROFIT), utility: steady(BOOK_PROFIT),
  oil: { weights: CYCLE, cycle: true }, refiner: { weights: CYCLE, cycle: true },
};

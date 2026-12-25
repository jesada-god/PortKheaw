import { z } from 'zod';
import type { OptionsChain } from '@/src/lib/market-data/options/contracts';
import type { OptionToolContext } from '@/src/lib/tools/handoff';

/** One open contract from the reader's ledger, as the simulator's picker lists it. */
export const heldOptionSchema = z.object({
  id: z.string().min(1),
  portfolioName: z.string(),
  symbol: z.string().min(1).max(20),
  optionKind: z.enum(['call', 'put']),
  side: z.enum(['long', 'short']),
  strike: z.number().positive(),
  expiration: z.iso.date(),
  contracts: z.number().int().positive(),
  multiplier: z.number().positive(),
  /** Their own average premium per share: the cost they paid, not today's quote. */
  premium: z.number().nonnegative(),
});
export type HeldOption = z.infer<typeof heldOptionSchema>;

/**
 * The held contract plus whatever today's chain can add to it. A chain that did
 * not load, or that holds no matching contract, leaves the market fields empty
 * and the simulator asks for them; nothing is estimated here.
 */
export function heldOptionContext(held: HeldOption, chain: OptionsChain | null): OptionToolContext {
  const contract = (held.optionKind === 'call' ? chain?.calls : chain?.puts)
    ?.find((item) => item.expiration === held.expiration && Math.abs(item.strike - held.strike) < 1e-8) ?? null;
  return {
    type: 'option',
    symbol: held.symbol,
    optionKind: held.optionKind,
    side: held.side,
    strike: held.strike,
    expiration: held.expiration,
    contracts: held.contracts,
    multiplier: held.multiplier,
    premium: held.premium,
    mark: contract?.mark ?? null,
    underlyingPrice: chain?.spot ?? null,
    impliedVolatility: contract?.impliedVolatility ?? null,
    contractSymbol: contract?.contractSymbol ?? null,
    portfolioId: null,
  };
}

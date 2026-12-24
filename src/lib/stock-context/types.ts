import { z } from 'zod';

const alertSchema = z.object({
  id: z.string(), condition: z.enum(['above', 'below']), targetValue: z.number(), enabled: z.boolean(),
});
/** A price rule the reader already has on this symbol. */
export type StockAlert = z.infer<typeof alertSchema>;

const positionSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('held'),
    quantity: z.number().positive(),
    averageCost: z.number().nonnegative(),
    /** A split the reader has not recorded was applied to the figures. */
    splitApplied: z.boolean(),
    /** False when split history could not be read, so the cost is as recorded. */
    splitsChecked: z.boolean(),
  }),
  z.object({ status: z.literal('none') }),
  /** Held, but a split makes the true cost unknowable. */
  z.object({ status: z.literal('split-unclear') }),
  z.object({ status: z.literal('unavailable') }),
]);
export type StockPosition = z.infer<typeof positionSchema>;

/** What belongs to the signed-in reader on one stock's chart. */
export const stockContextSchema = z.object({
  signedIn: z.boolean(),
  position: positionSchema,
  /** `null` when they could not be read. */
  alerts: z.array(alertSchema).nullable(),
});
export type StockContext = z.infer<typeof stockContextSchema>;

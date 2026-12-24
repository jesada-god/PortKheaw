import { z } from 'zod';
import historyFile from '@/src/data/market-event-history.json';
import { marketEventKindSchema } from './types';

/**
 * OLD NUMBERS, WRITTEN BY `npm run backfill:event-history`.
 *
 * `published` is what a release said on the day, by calendar event id: the live
 * feed forgets a release after about ninety days, and never had some of them.
 * `history` is each series as it stands now, after revisions, oldest first.
 */
const fileSchema = z.object({
  published: z.record(z.string(), z.number().finite()),
  history: z.partialRecord(marketEventKindSchema, z.array(z.object({
    period: z.string().min(1),
    value: z.number().finite(),
  }))),
});
export type ReleaseArchive = z.infer<typeof fileSchema>;
export const EMPTY_ARCHIVE: ReleaseArchive = { published: {}, history: {} };

const parsed = fileSchema.safeParse(historyFile);
if (!parsed.success) console.error('[market-events] market-event-history.json is not valid; no old numbers are shown');
export const RELEASE_ARCHIVE: ReleaseArchive = parsed.success ? parsed.data : EMPTY_ARCHIVE;

'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createPortfolioTransactionAction } from './actions';
import { CSV_IMPORT_CHUNK_ROWS } from '@/src/lib/portfolio/csv-import';

export type ImportPortfolioTransactionsResult =
  | { ok: true; imported: number }
  | { ok: false; imported: number; failedIndex: number; message: string };

/*
 * The browser sends rows it already previewed; nothing here trusts that. Each
 * row goes through `createPortfolioTransactionAction` — the same parse, the
 * same delisted-symbol guard, the same ledger RPC with its ownership,
 * entitlement and non-negative-position checks — one at a time, oldest first.
 *
 * It stops at the first refusal rather than skipping it: a refused buy would
 * make every later sell of that symbol fail for a reason the owner never saw.
 * Every row carries its own idempotency key, so sending the same file again
 * after fixing the bad row writes only what is missing.
 */
const rowSchema = z.object({
  type: z.enum(['acquisition', 'disposal', 'deposit', 'withdrawal', 'dividend', 'fee']),
  symbol: z.string().max(20),
  quantity: z.string().max(40),
  price: z.string().max(40),
  fee: z.string().max(40),
  amount: z.string().max(40),
  occurredAt: z.string().max(40),
  note: z.string().max(500),
  idempotencyKey: z.string().uuid(),
});

const schema = z.object({
  portfolioId: z.string().uuid(),
  timezone: z.string().trim().min(1).max(64),
  // One chunk per call keeps each request well inside the function time limit.
  rows: z.array(rowSchema).min(1).max(CSV_IMPORT_CHUNK_ROWS),
});

export async function importPortfolioTransactionsAction(raw: unknown): Promise<ImportPortfolioTransactionsResult> {
  const input = schema.safeParse(raw);
  if (!input.success) {
    return { ok: false, imported: 0, failedIndex: 0, message: 'ข้อมูลที่นำเข้าไม่ถูกต้อง กรุณาเลือกไฟล์ใหม่' };
  }
  const keys = new Set(input.data.rows.map((row) => row.idempotencyKey));
  if (keys.size !== input.data.rows.length) {
    return { ok: false, imported: 0, failedIndex: 0, message: 'ข้อมูลที่นำเข้าไม่ถูกต้อง กรุณาเลือกไฟล์ใหม่' };
  }

  let imported = 0;
  for (const [index, row] of input.data.rows.entries()) {
    const result = await createPortfolioTransactionAction({
      ...row,
      portfolioId: input.data.portfolioId,
      timezone: input.data.timezone,
      originalCurrency: 'USD',
    });
    if (!result.ok) {
      if (imported > 0) revalidatePath('/portfolio');
      const field = result.fields ? Object.values(result.fields)[0] : undefined;
      return { ok: false, imported, failedIndex: index, message: field ? `${result.message}: ${field}` : result.message };
    }
    imported += 1;
  }
  revalidatePath('/portfolio');
  revalidatePath('/portfolio/transactions');
  revalidatePath('/');
  return { ok: true, imported };
}

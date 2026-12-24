import type { PortfolioTransaction } from './types';

/*
 * "ส่งออกเป็น CSV" — the whole ledger, out, as a file the owner keeps.
 *
 * The first nine columns are exactly what "นำเข้าจากไฟล์ CSV" reads (date,
 * time, type, symbol, quantity, price, fee, amount, note), so a stock/cash
 * export imports straight back. Money is written in USD — the ledger's own
 * normalised figures — because that is what the importer assumes; the
 * original currency and rate follow as reference columns, with the option and
 * portfolio details, which the importer ignores.
 */

const TYPE_WORD: Record<PortfolioTransaction['type'], string> = {
  acquisition: 'buy',
  disposal: 'sell',
  initial_position: 'initial_position',
  dividend: 'dividend',
  deposit: 'deposit',
  withdrawal: 'withdrawal',
  fee: 'fee',
  adjustment: 'adjustment',
  transfer_out: 'transfer_out',
  transfer_in: 'transfer_in',
  buy_to_open: 'buy_to_open',
  sell_to_close: 'sell_to_close',
  sell_to_open: 'sell_to_open',
  buy_to_close: 'buy_to_close',
  exercise: 'exercise',
  assignment: 'assignment',
  expired: 'expired',
  split: 'split',
};

export const CSV_EXPORT_HEADER = [
  'date', 'time', 'type', 'symbol', 'quantity', 'price', 'fee', 'amount', 'note',
  'portfolio', 'original_currency', 'fx_rate', 'broker',
  'underlying', 'contract', 'option_kind', 'option_side', 'strike', 'expiration', 'multiplier',
] as const;

/**
 * One cell, quoted when it must be, and defused when it could run.
 *
 * Text a spreadsheet would read as a formula (=, +, -, @, tab, CR at the start)
 * gets a leading apostrophe. Only free text is defused — a negative number is a
 * number, and the importer has to read it back as one.
 */
export function csvCell(value: string | number | null | undefined, { text = false } = {}): string {
  let cell = value === null || value === undefined ? '' : String(value);
  if (text && /^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

function localParts(instant: string, timeZone: string): { date: string; time: string } {
  const parsed = new Date(instant);
  if (Number.isNaN(parsed.valueOf())) return { date: instant.slice(0, 10), time: '' };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(parsed).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

const usd = (normalized: string | null | undefined, raw: string | null | undefined) => normalized ?? raw ?? '';

export function buildLedgerCsv({
  transactions,
  portfolioNames,
  timeZone,
}: {
  transactions: readonly PortfolioTransaction[];
  portfolioNames: Readonly<Record<string, string>>;
  timeZone: string;
}): string {
  const rows = [...transactions]
    .sort((left, right) => (left.occurredAtTime ?? left.occurredAt).localeCompare(right.occurredAtTime ?? right.occurredAt)
      || left.createdAt.localeCompare(right.createdAt))
    .map((transaction) => {
      const when = transaction.occurredAtTime
        ? localParts(transaction.occurredAtTime, timeZone)
        : { date: transaction.occurredAt.slice(0, 10), time: '' };
      return [
        csvCell(when.date),
        csvCell(when.time),
        csvCell(TYPE_WORD[transaction.type] ?? transaction.type),
        csvCell(transaction.symbol, { text: true }),
        csvCell(transaction.quantity),
        csvCell(usd(transaction.normalizedPriceUsd, transaction.price)),
        csvCell(usd(transaction.normalizedFeeUsd, transaction.fee)),
        csvCell(usd(transaction.normalizedAmountUsd, transaction.amount)),
        csvCell(transaction.note, { text: true }),
        csvCell(portfolioNames[transaction.portfolioId] ?? '', { text: true }),
        csvCell(transaction.originalCurrency ?? 'USD'),
        csvCell(transaction.fxRateAtTransaction),
        csvCell(transaction.broker, { text: true }),
        csvCell(transaction.underlyingSymbol, { text: true }),
        csvCell(transaction.contractSymbol, { text: true }),
        csvCell(transaction.optionKind),
        csvCell(transaction.optionSide),
        csvCell(transaction.strikePrice),
        csvCell(transaction.expirationDate),
        csvCell(transaction.contractSymbol ? transaction.multiplier : ''),
      ].join(',');
    });
  // BOM so Excel opens the Thai notes as UTF-8 rather than as mojibake.
  return `\uFEFF${[CSV_EXPORT_HEADER.join(','), ...rows].join('\r\n')}\r\n`;
}

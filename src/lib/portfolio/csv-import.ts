import { portfolioTransactionSchema } from './validation';
import type { PortfolioTransactionType } from './types';

/*
 * "นำเข้าจากไฟล์ CSV" — turn a broker export or a hand-made sheet into ledger
 * rows, without typing each trade.
 *
 * Deliberately forgiving about the SHAPE (column order, English or Thai
 * headers, "Buy"/"ซื้อ", 1,234.50, 31/12/2026) and strict about the CONTENT:
 * every row is checked with the very schema the add-transaction form uses, and
 * a row that fails is shown with its reason and never sent. Only plain stock
 * and cash rows are accepted; options and transfers have their own flows.
 */

export const CSV_IMPORT_MAX_ROWS = 500;
export const CSV_IMPORT_MAX_BYTES = 512 * 1024;
/** Rows per server call; the sheet sends a file in chunks of this size. */
export const CSV_IMPORT_CHUNK_ROWS = 50;

export type CsvImportType = Extract<PortfolioTransactionType,
  'acquisition' | 'disposal' | 'deposit' | 'withdrawal' | 'dividend' | 'fee'>;

export const CSV_IMPORT_TYPE_LABELS: Record<CsvImportType, string> = {
  acquisition: 'ซื้อ',
  disposal: 'ขาย',
  deposit: 'ฝากเงิน',
  withdrawal: 'ถอนเงิน',
  dividend: 'ปันผล',
  fee: 'ค่าธรรมเนียม',
};

export const CSV_IMPORT_TEMPLATE = [
  'date,type,symbol,quantity,price,fee,amount',
  '2026-01-05,deposit,,,,,1000',
  '2026-01-06,buy,AAPL,5,180.50,1,',
  '2026-02-10,sell,AAPL,2,195,1,',
  '2026-03-01,dividend,AAPL,,,,1.20',
].join('\n');

const TYPE_ALIASES: Record<string, CsvImportType> = {
  buy: 'acquisition', bought: 'acquisition', purchase: 'acquisition', acquisition: 'acquisition', ซื้อ: 'acquisition',
  sell: 'disposal', sold: 'disposal', sale: 'disposal', disposal: 'disposal', ขาย: 'disposal',
  deposit: 'deposit', 'cash in': 'deposit', ฝาก: 'deposit', ฝากเงิน: 'deposit',
  withdrawal: 'withdrawal', withdraw: 'withdrawal', 'cash out': 'withdrawal', ถอน: 'withdrawal', ถอนเงิน: 'withdrawal',
  dividend: 'dividend', div: 'dividend', ปันผล: 'dividend', เงินปันผล: 'dividend',
  fee: 'fee', fees: 'fee', commission: 'fee', ค่าธรรมเนียม: 'fee',
};

type Column = 'date' | 'time' | 'type' | 'symbol' | 'quantity' | 'price' | 'fee' | 'amount' | 'note' | 'status';

const HEADER_ALIASES: Record<string, Column> = {
  date: 'date', 'trade date': 'date', วันที่: 'date', 'transaction date': 'date', datetime: 'date',
  time: 'time', เวลา: 'time',
  type: 'type', action: 'type', side: 'type', ประเภท: 'type', รายการ: 'type', 'transaction type': 'type',
  symbol: 'symbol', ticker: 'symbol', หุ้น: 'symbol', สัญลักษณ์: 'symbol', instrument: 'symbol',
  quantity: 'quantity', qty: 'quantity', shares: 'quantity', units: 'quantity', จำนวน: 'quantity', จำนวนหุ้น: 'quantity',
  price: 'price', ราคา: 'price', 'unit price': 'price', 'price per share': 'price',
  fee: 'fee', fees: 'fee', commission: 'fee', ค่าธรรมเนียม: 'fee',
  amount: 'amount', จำนวนเงิน: 'amount', 'net amount': 'amount', value: 'amount', cash: 'amount',
  note: 'note', notes: 'note', memo: 'note', หมายเหตุ: 'note',
  /*
   * Broker exports. Webull: Side, Filled, Avg Price, Filled Time, Status.
   * Interactive Brokers (Flex / activity CSV): Buy/Sell, TradeDate, Date/Time,
   * TradePrice, T. Price, IBCommission, Comm/Fee — where sells carry a negative
   * quantity and fees a negative amount, both read here as unsigned.
   */
  'buy/sell': 'type',
  filled: 'quantity', 'filled qty': 'quantity', 'total qty': 'quantity',
  'avg price': 'price', 'average price': 'price', 'filled price': 'price', 'tradeprice': 'price', 't. price': 'price',
  'filled time': 'date', 'placed time': 'date', 'tradedate': 'date', 'date/time': 'date', 'execution time': 'date',
  'comm/fee': 'fee', ibcommission: 'fee', 'commission/fee': 'fee',
  status: 'status', สถานะ: 'status',
};

/*
 * When a file has two columns for the same thing, the one that describes what
 * actually HAPPENED wins: Webull's "Avg Price" (the fill) over "Price" (the
 * limit asked for), "Filled" over "Total Qty", "Filled Time" over "Placed Time".
 */
const HEADER_PRIORITY: Record<string, number> = {
  'avg price': 2, 'average price': 2, 'filled price': 2,
  filled: 2, 'filled qty': 2,
  'filled time': 2, 'execution time': 2,
};

/** Order states that mean the trade really happened. Anything else is skipped with a reason. */
const FILLED_STATUSES = new Set(['', 'filled', 'executed', 'complete', 'completed', 'done', 'partially filled', 'สำเร็จ', 'จับคู่แล้ว']);

/** RFC 4180-ish: quoted fields, doubled quotes, commas/newlines inside quotes, `;` or tab delimiters. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = [',', ';', '\t']
    .map((candidate) => ({ candidate, count: firstLine.split(candidate).length }))
    .sort((left, right) => right.count - left.count)[0].candidate;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === delimiter) { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field); field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

/** "1,234.50", "$1,234.50", "(12.00)", "-12" → plain decimal string; '' stays ''. Unsigned for the ledger. */
function number(raw: string | undefined): string {
  const value = (raw ?? '').trim().replace(/[$฿\s]/g, '').replace(/^\((.*)\)$/, '$1').replace(/^-/, '');
  if (value === '') return '';
  return value.includes(',') && value.includes('.') ? value.replace(/,/g, '') : value.replace(/,(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
}

/**
 * Returns `YYYY-MM-DD` or null. Accepts ISO, `DD/MM/YYYY`, `DD-MM-YYYY`, and
 * Buddhist years (> 2400); `MM/DD/YYYY` when the file is known to be American.
 */
function date(raw: string, monthFirst = false): string | null {
  const value = raw.trim();
  let year: number; let month: number; let day: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(value);
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(value);
  const compact = /^(\d{4})(\d{2})(\d{2})(?:\D|$)/.exec(value);
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy && monthFirst) [month, day, year] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else if (dmy) [day, month, year] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else if (compact) [year, month, day] = [Number(compact[1]), Number(compact[2]), Number(compact[3])];
  else return null;
  if (year > 2400) year -= 543;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Whether the file writes its slashed dates month first.
 *
 * Decided once for the whole file, from the dates themselves: a first part
 * above 12 can only be a day, a second part above 12 can only be a day. When
 * every date is ambiguous (all parts 12 or below) a US broker's own columns
 * decide it, and otherwise the Thai day-first reading stands.
 */
function monthFirstDates(values: string[], americanBroker: boolean): boolean {
  let dayFirstSeen = false;
  let monthFirstSeen = false;
  for (const value of values) {
    const match = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{4}/.exec(value.trim());
    if (!match) continue;
    if (Number(match[1]) > 12) dayFirstSeen = true;
    if (Number(match[2]) > 12) monthFirstSeen = true;
  }
  if (dayFirstSeen !== monthFirstSeen) return monthFirstSeen;
  return americanBroker;
}

/** Offset of `timeZone` from UTC at `instant`, in minutes. */
function zoneOffsetMinutes(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant).map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - instant.valueOf()) / 60_000);
}

/**
 * A New York wall-clock time ("EST"/"EDT"/"ET" in the cell), re-read on the
 * owner's own clock — a 09:31 EST fill is 21:31 in Bangkok, possibly the next
 * day, and the ledger stores the owner's local time.
 */
function fromNewYork(day: string, clock: { hour: number; minute: number }, timeZone: string) {
  const [year, month, date] = day.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, date, clock.hour, clock.minute);
  const instant = new Date(guess - zoneOffsetMinutes(new Date(guess), 'America/New_York') * 60_000);
  const local = new Date(instant.valueOf() + zoneOffsetMinutes(instant, timeZone) * 60_000);
  return {
    day: `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`,
    clock: { hour: local.getUTCHours(), minute: local.getUTCMinutes() },
  };
}

function time(raw: string | undefined): { hour: number; minute: number } | null {
  const match = /(\d{1,2}):(\d{2})/.exec(raw ?? '');
  if (!match) return null;
  const hour = Number(match[1]); const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

export interface CsvImportRow {
  /** 1-based line in the file, header included, so the owner can find it. */
  line: number;
  type: CsvImportType | null;
  symbol: string;
  quantity: string;
  price: string;
  fee: string;
  amount: string;
  occurredAt: string;
  note: string;
  error: string | null;
  /**
   * Why the row is left out on purpose — an order the broker cancelled or never
   * filled. Not an error: it does not block the rest of the file.
   */
  skipped?: string | null;
}

export interface CsvImportPreview {
  rows: CsvImportRow[];
  /** A problem with the file as a whole; when set there are no rows. */
  fileError: string | null;
}

export function previewCsvImport({
  text,
  portfolioId,
  timezone,
}: {
  text: string;
  portfolioId: string;
  timezone: string;
}): CsvImportPreview {
  if (new TextEncoder().encode(text).length > CSV_IMPORT_MAX_BYTES) {
    return { rows: [], fileError: 'ไฟล์ใหญ่เกิน 512 KB กรุณาแบ่งเป็นหลายไฟล์' };
  }
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], fileError: 'ไม่พบข้อมูล ต้องมีแถวหัวตารางและอย่างน้อย 1 รายการ' };
  const headerNames = table[0].map((cell) => cell.trim().toLowerCase());
  const header = headerNames.map((name) => HEADER_ALIASES[name] ?? null);
  for (const required of ['date', 'type'] as const) {
    if (!header.includes(required)) {
      return { rows: [], fileError: `ไม่พบคอลัมน์ ${required === 'date' ? 'วันที่ (date)' : 'ประเภท (type)'} ในแถวแรก` };
    }
  }
  if (table.length - 1 > CSV_IMPORT_MAX_ROWS) {
    return { rows: [], fileError: `นำเข้าได้ครั้งละไม่เกิน ${CSV_IMPORT_MAX_ROWS} รายการ` };
  }

  // The best column for each field, by HEADER_PRIORITY when there are two.
  const columnIndex = new Map<Column, number>();
  header.forEach((column, index) => {
    if (!column) return;
    const current = columnIndex.get(column);
    if (current === undefined || (HEADER_PRIORITY[headerNames[index]] ?? 1) > (HEADER_PRIORITY[headerNames[current]] ?? 1)) {
      columnIndex.set(column, index);
    }
  });
  const cell = (row: string[], column: Column) => {
    const index = columnIndex.get(column);
    return index === undefined ? '' : (row[index] ?? '').trim();
  };
  const americanBroker = headerNames.some((name) => name === 'filled time' || name === 'placed time');
  const monthFirst = monthFirstDates(table.slice(1).map((row) => cell(row, 'date')), americanBroker);

  // Rows on the same day keep the file's order: each is one second after the
  // one before, so a buy listed above a sell is replayed before it.
  const perDay = new Map<string, number>();
  const rows = table.slice(1).map((raw, index): CsvImportRow => {
    const line = index + 2;
    const type = TYPE_ALIASES[cell(raw, 'type').toLowerCase()] ?? null;
    const dateCell = cell(raw, 'date');
    let day = date(dateCell, monthFirst);
    let clock = time(cell(raw, 'time')) ?? time(dateCell.slice(10)) ?? { hour: 12, minute: 0 };
    if (day && /\b(?:EST|EDT|ET)\b/i.test(`${dateCell} ${cell(raw, 'time')}`)) {
      ({ day, clock } = fromNewYork(day, clock, timezone));
    }
    const status = cell(raw, 'status').toLowerCase();
    const key = `${day}T${clock.hour}:${clock.minute}`;
    const second = Math.min(59, perDay.get(key) ?? 0);
    perDay.set(key, second + 1);
    const occurredAt = day
      ? `${day}T${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`
      : '';
    const stock = type === 'acquisition' || type === 'disposal';
    const base: CsvImportRow = {
      line,
      type,
      symbol: stock || type === 'dividend' ? cell(raw, 'symbol').toUpperCase() : '',
      quantity: stock ? number(cell(raw, 'quantity')) : '',
      price: stock ? number(cell(raw, 'price')) : '',
      fee: stock ? number(cell(raw, 'fee')) || '0' : '',
      amount: stock ? '' : number(cell(raw, 'amount')) || (type === 'fee' ? number(cell(raw, 'fee')) : ''),
      occurredAt,
      note: cell(raw, 'note').slice(0, 500),
      error: null,
    };
    if (!FILLED_STATUSES.has(status)) return { ...base, skipped: `ข้าม: คำสั่งไม่ได้จับคู่ (สถานะ ${cell(raw, 'status')})` };
    if (!type) return { ...base, error: `ไม่รู้จักประเภท "${cell(raw, 'type')}"` };
    if (!day) return { ...base, error: `วันที่ "${cell(raw, 'date')}" ไม่ถูกต้อง` };
    const checked = portfolioTransactionSchema.safeParse(toTransactionInput(base, portfolioId, timezone, '00000000-0000-4000-8000-000000000000'));
    if (!checked.success) {
      const issue = checked.error.issues[0];
      const field = String(issue.path[0] ?? '');
      const names: Record<string, string> = { symbol: 'Symbol', quantity: 'จำนวน', price: 'ราคา', fee: 'ค่าธรรมเนียม', amount: 'จำนวนเงิน', occurredAt: 'วันที่' };
      return { ...base, error: `${names[field] ?? 'ข้อมูล'}: ${issue.message}` };
    }
    return base;
  });
  return { rows, fileError: null };
}

export function toTransactionInput(row: CsvImportRow, portfolioId: string, timezone: string, idempotencyKey: string) {
  return {
    portfolioId,
    type: row.type ?? 'deposit',
    symbol: row.symbol,
    quantity: row.quantity,
    price: row.price,
    fee: row.fee,
    amount: row.amount,
    originalCurrency: 'USD' as const,
    occurredAt: row.occurredAt,
    timezone,
    note: row.note || 'นำเข้าจาก CSV',
    idempotencyKey,
  };
}

/** Oldest first, file order within a moment, so every sell lands after the buys it closes. */
export function importOrder(rows: CsvImportRow[]): CsvImportRow[] {
  return [...rows].sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.line - right.line);
}

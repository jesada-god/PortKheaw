/**
 * Does a number the model wrote exist in the story it was given?
 *
 * Both sides are reduced to plain values first, so `$17 billion`, `17B` and
 * `1.7 หมื่นล้าน` are the same number, as are `1,000` and `1000`.
 */

const UNITS: Readonly<Record<string, number>> = {
  'ล้านล้าน': 1e12, 'แสนล้าน': 1e11, 'หมื่นล้าน': 1e10, 'พันล้าน': 1e9, 'ล้าน': 1e6, 'แสน': 1e5, 'หมื่น': 1e4, 'พัน': 1e3,
  trillion: 1e12, tn: 1e12, trn: 1e12, t: 1e12,
  billion: 1e9, bn: 1e9, bln: 1e9, b: 1e9,
  million: 1e6, mn: 1e6, mln: 1e6, mm: 1e6, m: 1e6,
  thousand: 1e3, k: 1e3,
};
const WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  double: 2, doubled: 2, twice: 2, triple: 3, tripled: 3, hundred: 100, dozen: 12,
};

const THAI_UNIT = 'ล้านล้าน|แสนล้าน|หมื่นล้าน|พันล้าน|ล้าน|แสน|หมื่น|พัน(?!ธ)';
const ENGLISH_UNIT = 'trillion|billion|million|thousand|trn|bln|mln|tn|bn|mn|mm|[tbmk]';
const NUMBER = new RegExp(
  `(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?|\\.\\d+)(?:[\\s-]?(?:(${THAI_UNIT})|(${ENGLISH_UNIT})(?![a-z])))?`,
  'gi',
);
const WORD_NUMBER = new RegExp(`\\b(${Object.keys(WORDS).join('|')})\\b(?:[\\s-](trillion|billion|million|thousand)\\b)?`, 'gi');

interface ParsedNumber { bare: number; value: number; hasUnit: boolean }

export function parseNumbers(text: string): ParsedNumber[] {
  const normalized = text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));
  return [...normalized.matchAll(NUMBER)].map((match) => {
    const bare = Number(match[1]!.replace(/,/g, ''));
    const unit = UNITS[(match[2] ?? match[3] ?? '').toLowerCase()];
    return { bare, value: bare * (unit ?? 1), hasUnit: unit !== undefined };
  });
}

const same = (left: number, right: number) => Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left), Math.abs(right));

export interface SourceNumbers { has(text: string): boolean; unsupported(text: string): boolean }

/** `has`: the text holds a number and every one is sourced. `unsupported`: at least one is not. */
export function sourceNumbers(source: string): SourceNumbers {
  const values: number[] = [];
  const bares: number[] = [];
  for (const number of parseNumbers(source)) { values.push(number.value); bares.push(number.bare); }
  for (const match of source.matchAll(WORD_NUMBER)) {
    const bare = WORDS[match[1]!.toLowerCase()]!;
    values.push(bare * (UNITS[(match[2] ?? '').toLowerCase()] ?? 1));
    bares.push(bare);
  }
  const found = (number: ParsedNumber) => {
    if (values.some((value) => same(value, number.value))) return true;
    if (number.hasUnit) return false;
    // The unit may sit in the label ("พันล้านดอลลาร์") and only the figure here.
    if (bares.some((bare) => same(bare, number.value))) return true;
    // A Buddhist-era year for a year the story gives in the common era.
    return Number.isInteger(number.value) && number.value >= 2500 && number.value <= 2643
      && values.some((value) => same(value, number.value - 543));
  };
  return {
    has: (text) => { const numbers = parseNumbers(text); return numbers.length > 0 && numbers.every(found); },
    unsupported: (text) => parseNumbers(text).some((number) => !found(number)),
  };
}

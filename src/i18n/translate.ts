/**
 * Thai interface text -> English, as a pure function.
 *
 * The product is written in Thai, and Thai strings are used in its logic and its
 * tests. So the source stays Thai, and English is applied to what is shown: this
 * file turns one displayed string into its English version, and `dom-runtime.ts`
 * applies it to the page. With Thai selected neither of them runs.
 *
 * A string is translated whole or left alone. Anything this cannot fully account
 * for (a news summary, a name the reader typed) comes back unchanged rather than
 * half English.
 */

/** Thai letters and marks. Leaves out the baht sign, which English keeps too. */
const THAI = /[\u0E01-\u0E3A\u0E40-\u0E5B]/;
const THAI_ALL = /[\u0E01-\u0E3A\u0E40-\u0E5B]/g;
const NUMERIC_THAI_DATE = /\b(\d{1,2}\/\d{1,2}\/)(25\d{2})\b/g;
const BUDDHIST_OFFSET = 543;

/** Above this a string is prose, and matching it piece by piece costs too much. */
const MAX_LENGTH = 1_500;
const MAX_WORDS = 48;
const CACHE_LIMIT = 6_000;

export type Dictionary = Readonly<Record<string, string>>;
export type Translate = (text: string) => string;

/** "สูง" alone is a high; before "กว่า" it compares. */
const COMPARATIVE: Readonly<Record<string, string>> = { สูง: 'higher', ต่ำ: 'lower' };

interface Pattern {
  literals: string[];
  /** Placeholder names, in the order the captures appear. */
  names: string[];
  /** The fixed text after each capture. */
  next: string[];
  english: string;
  regex: RegExp | null;
  source: string;
  weight: number;
}

export function hasThai(text: string): boolean {
  return THAI.test(text);
}

/** Whether a displayed string could change at all. Cheap: it runs on every text node. */
export function needsTranslation(text: string): boolean {
  return THAI.test(text) || (text.includes('/25') && new RegExp(NUMERIC_THAI_DATE.source).test(text));
}

const thaiLength = (text: string) => text.match(THAI_ALL)?.length ?? 0;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MONTHS: ReadonlyArray<readonly [string, string, string]> = [
  ['ม.ค.', 'มกราคม', 'January'], ['ก.พ.', 'กุมภาพันธ์', 'February'], ['มี.ค.', 'มีนาคม', 'March'],
  ['เม.ย.', 'เมษายน', 'April'], ['พ.ค.', 'พฤษภาคม', 'May'], ['มิ.ย.', 'มิถุนายน', 'June'],
  ['ก.ค.', 'กรกฎาคม', 'July'], ['ส.ค.', 'สิงหาคม', 'August'], ['ก.ย.', 'กันยายน', 'September'],
  ['ต.ค.', 'ตุลาคม', 'October'], ['พ.ย.', 'พฤศจิกายน', 'November'], ['ธ.ค.', 'ธันวาคม', 'December'],
];
const MONTH_EN = new Map<string, string>(MONTHS.flatMap(([short, long, english]) => [
  [short, english.slice(0, 3)] as const, [long, english] as const,
]));
const MONTH_WORDS = [...MONTH_EN.keys()].map(escapeRegex).join('|');
const MONTH_WITH_YEAR = new RegExp(`(${MONTH_WORDS})(?:(\\s*)(?:พ\\.ศ\\.\\s*)?(\\d{4}|\\d{2})(?![\\d:.,%]))?`, 'g');

const WEEKDAYS: ReadonlyArray<readonly [string, string, string]> = [
  ['อา.', 'อาทิตย์', 'Sunday'], ['จ.', 'จันทร์', 'Monday'], ['อ.', 'อังคาร', 'Tuesday'], ['พ.', 'พุธ', 'Wednesday'],
  ['พฤ.', 'พฤหัสบดี', 'Thursday'], ['ศ.', 'ศุกร์', 'Friday'], ['ส.', 'เสาร์', 'Saturday'],
];
const WEEKDAY_LONG = new Map(WEEKDAYS.map(([, long, english]) => [long, english]));
const WEEKDAY_SHORT = new Map(WEEKDAYS.map(([short, , english]) => [short, english.slice(0, 3)]));
const WEEKDAY_LONG_PATTERN = new RegExp(`(?:วัน)?(${[...WEEKDAY_LONG.keys()].join('|')})(?:\\s*ที่(?=\\s*\\d))?`, 'g');
const WEEKDAY_SHORT_PATTERN = new RegExp(
  `(^|[\\s(])(${[...WEEKDAY_SHORT.keys()].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})(?=,?\\s*\\d)`, 'g',
);

function christianYear(year: string): string {
  const value = Number(year);
  if (year.length === 4) return value >= 2400 && value < 2700 ? String(value - BUDDHIST_OFFSET) : year;
  // A two-digit Buddhist year: 69 is 2569, which is 2026.
  return value >= 60 ? String(2500 + value - BUDDHIST_OFFSET) : year;
}

const SCALES: Readonly<Record<string, readonly [number, string]>> = {
  ล้านล้าน: [1, 'T'], แสนล้าน: [100, 'B'], หมื่นล้าน: [10, 'B'], พันล้าน: [1, 'B'],
  ล้าน: [1, 'M'], แสน: [100, 'K'], หมื่น: [10, 'K'], พัน: [1, 'K'],
};
const SCALED_NUMBER = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${Object.keys(SCALES).join('|')})(?![\\u0E01-\\u0E3A\\u0E40-\\u0E5B])`, 'g');

/** Dates, clock times and scaled numbers: the text a formatter made, which no dictionary can list. */
export function translateFormats(text: string): string {
  let result = text.replace(NUMERIC_THAI_DATE, (_, day: string, year: string) => day + christianYear(year));
  if (!THAI.test(result)) return result;
  result = result
    .replace(/ไตรมาส\s*([1-4])\/(\d{4})/g, (_, quarter: string, year: string) => `Q${quarter}/${christianYear(year)}`)
    .replace(MONTH_WITH_YEAR, (_, month: string, gap: string | undefined, year: string | undefined) => (
      MONTH_EN.get(month)! + (year ? (gap || ' ') + christianYear(year) : '')
    ))
    .replace(WEEKDAY_LONG_PATTERN, (_, day: string) => WEEKDAY_LONG.get(day)!)
    .replace(WEEKDAY_SHORT_PATTERN, (_, before: string, day: string) => before + WEEKDAY_SHORT.get(day)!)
    .replace(/(?:เวลา\s*)?(\d{1,2}[:.]\d{2}(?::\d{2})?)\s*น\./g, '$1')
    .replace(/เวลา\s*(?=\d{1,2}:\d{2})/g, '')
    .replace(SCALED_NUMBER, (_, digits: string, scale: string) => {
      const [factor, suffix] = SCALES[scale];
      if (factor === 1) return digits + suffix;
      const decimals = Math.max(0, (digits.split('.')[1]?.length ?? 0) - Math.log10(factor));
      return (Number(digits.replace(/,/g, '')) * factor).toLocaleString('en-US', {
        minimumFractionDigits: decimals, maximumFractionDigits: Math.max(decimals, 2),
      }) + suffix;
    });
  return result;
}

function compile(source: string, english: string): Pattern {
  const literals = source.split(/\{\w+\}/);
  return {
    literals: literals.filter(Boolean),
    names: source.match(/\{\w+\}/g) ?? [],
    next: literals.slice(1),
    english,
    regex: null,
    source,
    weight: thaiLength(literals.join('')),
  };
}

function regexOf(pattern: Pattern): RegExp {
  if (!pattern.regex) {
    const literals = pattern.source.split(/\{\w+\}/);
    // Between "{0} {1}" only the last word belongs to the second: "3 ธ.ค. 2569" and "1".
    const body = literals.map((literal, index) => {
      if (index === literals.length - 1) return escapeRegex(literal);
      const greedy = index + 1 < literals.length - 1 && !THAI.test(literals[index + 1]) && !literals[index + 1].trim();
      return escapeRegex(literal) + (greedy ? '([\\s\\S]*)' : '([\\s\\S]*?)');
    });
    pattern.regex = new RegExp(`^${body.join('')}$`);
  }
  return pattern.regex;
}

/** Where interface text joins two phrases. The separators are kept as they are. */
const SEPARATORS = /(\s+[·|—–/]\s+|\s*\n\s*|:\s+|,\s+|\s*[()“”]\s*|\s*…\s*)/;
const SOFT_SEPARATOR = /\s·\s/;

const COUNTED = /(?<![\d.,:/–-])1 (event|item|day|hour|minute|second|month|year|week|stock|share|contract|bar|portfolio|transaction|time|point|list|unit|trade|account|quarter)s\b/g;

/** Two phrases that were separate sentences in Thai, where a space was enough to say so. */
function join(left: string, right: string): string {
  if (!left || !right) return left || right;
  const sentences = /^[A-Z]/.test(right) && /[a-z0-9)%]$/i.test(left)
    && left.trim().split(' ').length > 2 && right.trim().split(' ').length > 2;
  return `${left.trimEnd()}${sentences ? '. ' : ' '}${right.trimStart()}`;
}

export function createTranslator(dictionary: Dictionary): Translate {
  const exact = new Map<string, string>();
  const patterns: Pattern[] = [];
  for (const [source, english] of Object.entries(dictionary)) {
    if (/\{\w+\}/.test(source)) patterns.push(compile(source, english));
    else exact.set(source, english);
  }
  // Most specific first, so "ขาดทุน {0} จาก {1}" is tried before "ขาดทุน {0}".
  patterns.sort((a, b) => b.weight - a.weight);
  const cache = new Map<string, string>();

  const possible = (text: string, from: readonly Pattern[]) => from.filter(
    (pattern) => pattern.literals.every((literal) => text.includes(literal)),
  );

  /** English when every Thai part is accounted for, otherwise null. */
  function whole(text: string, from: readonly Pattern[], depth: number): string | null {
    if (!THAI.test(text)) return text;
    const known = exact.get(text);
    if (known !== undefined) return known;
    const formatted = translateFormats(text);
    if (!THAI.test(formatted)) return formatted;
    if (depth > 4) return null;
    const matched = match(text, from, depth, false);
    if (matched !== null) return matched;
    if (formatted === text) return null;
    return exact.get(formatted) ?? match(formatted, from, depth, false);
  }

  function match(text: string, from: readonly Pattern[], depth: number, partial: boolean): string | null {
    const total = thaiLength(text);
    for (const pattern of possible(text, from)) {
      const found = regexOf(pattern).exec(text);
      if (!found) continue;
      const values = new Map<string, string>();
      let complete = true;
      for (let index = 0; index < pattern.names.length; index += 1) {
        const captured = found[index + 1];
        const english = (pattern.next[index].startsWith('กว่า') && COMPARATIVE[captured]) || phrase(captured.trim(), from, depth + 1);
        if (english === null) complete = false;
        // The space belonged to the capture (" · …"), and the English around it needs it too.
        values.set(pattern.names[index], (/^\s/.test(captured) ? ' ' : '') + (english ?? captured.trim()));
      }
      // A name the reader typed may stay Thai inside our sentence, but only when the
      // sentence is clearly ours: most of a headline is not made of two of our words.
      if (!complete && !(partial && pattern.weight >= 6 && pattern.weight >= total * 0.3)) continue;
      return pattern.english.replace(/\{\w+\}/g, (name) => values.get(name) ?? '').replace(/ {2,}/g, ' ').replace(/ +(?=[,.](?:\s|$))/g, '');
    }
    return null;
  }

  /** `whole`, then split at separators, then as consecutive known phrases. */
  function phrase(text: string, from: readonly Pattern[], depth: number): string | null {
    const direct = whole(text, from, depth);
    if (direct !== null) return direct;
    if (depth > 4) return null;
    const pieces = text.split(SEPARATORS);
    if (pieces.length > 1) {
      const parts = pieces.map((piece, index) => {
        if (index % 2 === 1 || !piece.trim()) return piece;
        return whole(piece.trim(), from, depth + 1) ?? sequence(piece.trim(), from, depth + 1);
      });
      if (parts.every((part) => part !== null)) return parts.join('');
    }
    return sequence(text, from, depth);
  }

  function sequence(text: string, from: readonly Pattern[], depth: number): string | null {
    const words = text.split(' ');
    if (words.length < 2 || words.length > MAX_WORDS || depth > 2) return null;
    const relevant = possible(text, from);
    const reach: Array<string | null> = Array(words.length + 1).fill(null);
    reach[words.length] = '';
    for (let start = words.length - 1; start >= 0; start -= 1) {
      for (let end = words.length; end > start; end -= 1) {
        const rest = reach[end];
        if (rest === null || (start === 0 && end === words.length)) continue;
        const english = whole(words.slice(start, end).join(' '), relevant, depth + 2);
        if (english === null) continue;
        reach[start] = join(english, rest);
        break;
      }
    }
    return reach[0];
  }

  function translateCore(text: string): string {
    if (text.length > MAX_LENGTH) return exact.get(text) ?? text;
    const relevant = possible(text, patterns);
    const formatted = translateFormats(text);
    const relevantFormatted = formatted === text ? relevant : possible(formatted, patterns);
    const complete = phrase(text, relevant, 0) ?? (formatted === text ? null : phrase(formatted, relevantFormatted, 0));
    if (complete !== null) return complete;
    const partial = match(text, relevant, 0, true);
    if (partial !== null) return partial;
    // "a · b" is always two separate facts, so one can be English without the other.
    if (SOFT_SEPARATOR.test(text)) return text.split(/(\s·\s)/).map((part, index) => (index % 2 ? part : translate(part))).join('');
    // A date next to something unknown still has to be read on the right calendar.
    return thaiLength(formatted) < thaiLength(text) && thaiLength(formatted) <= 12 ? formatted : text;
  }

  function translate(text: string): string {
    if (!needsTranslation(text)) return text;
    const cached = cache.get(text);
    if (cached !== undefined) return cached;
    const lead = /^\s*/.exec(text)![0];
    const tail = lead.length === text.length ? '' : /\s*$/.exec(text)![0];
    const inner = text.slice(lead.length, text.length - tail.length);
    const flat = inner.replace(/\s+/g, ' ');
    let english = exact.get(flat);
    if (english === undefined && /\n/.test(inner)) {
      english = inner.split(/(\n\s*)/).map((line, index) => (index % 2 ? line : translate(line))).join('');
      if (THAI.test(english)) {
        const joined = translateCore(flat);
        if (joined !== flat) english = joined;
      }
    }
    if (english === undefined && / \| /.test(flat)) english = flat.split(' | ').map(translate).join(' | ');
    english ??= translateCore(flat);
    english = english.replace(COUNTED, '1 $1');
    const result = english === flat ? text : (lead && !/^\s*[:,.]/.test(english) ? lead + english.trimStart() : english).replace(/\s*$/, (end) => tail || end);
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(text, result);
    return result;
  }

  return translate;
}

import { createHash } from 'node:crypto';

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•',
  middot: '·', copy: '©', reg: '®', trade: '™', deg: '°', euro: '€', pound: '£', yen: '¥', cent: '¢',
  times: '×', plusmn: '±', frac12: '½', frac14: '¼', frac34: '¾',
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,9});/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      const valid = code >= 0x20 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : ' ';
    }
    return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** Longer than any news story; bounds the work a malformed body can cause. */
const MAX_HTML_CHARS = 400_000;
export const MAX_NEWS_CONTENT_CHARS = 60_000;

/**
 * Article HTML to plain text.
 *
 * The result is stored, hashed and sent to the model. It is never rendered as
 * HTML: decoding runs after the tags are removed, so an escaped `&lt;script&gt;`
 * comes out as visible characters and nothing more.
 */
export function htmlToText(html: string): string {
  const text = html
    .slice(0, MAX_HTML_CHARS)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|noscript|iframe|svg|template|head)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(?:td|th)\s*>/gi, ' ')
    .replace(/<\/?(?:p|div|br|hr|h[1-6]|ul|ol|table|tr|section|article|blockquote|figure|figcaption|pre)\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/<![^>]*>/g, '');
  return decodeEntities(text)
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_NEWS_CONTENT_CHARS);
}

/** Identity of the text itself. Times and links are deliberately not part of it. */
export function newsContentHash(title: string, content: string): string {
  return createHash('sha256').update(`${title}\n\n${content}`, 'utf8').digest('hex');
}

/** Below this a body is a teaser, not a story. */
export const FULL_CONTENT_MIN_CHARS = 300;

/**
 * Whether there was a whole story to summarise. Our decision, not the model's:
 * empty, very short, cut by our own limit or visibly cut off means `limited`.
 */
export function sourceDepthOf(title: string, content: string): 'full' | 'limited' {
  const body = content.trim();
  if (body.length >= MAX_NEWS_CONTENT_CHARS) return 'limited';
  if (body.length < FULL_CONTENT_MIN_CHARS || body === title.trim()) return 'limited';
  if (/(?:…|\.\.\.|\[\+?\d+ chars\]|\b(?:read|see) (?:more|the full (?:story|article))[^\n]{0,40})$/i.test(body)) return 'limited';
  return 'full';
}

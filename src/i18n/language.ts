export type Language = 'th' | 'en';

export const LANGUAGE_COOKIE = 'pk-lang';
export const LANGUAGE_COOKIE_MAX_AGE = 31_536_000;

export function parseLanguage(value: unknown): Language | null {
  return value === 'th' || value === 'en' ? value : null;
}

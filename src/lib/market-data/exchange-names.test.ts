import { describe, expect, it } from 'vitest';
import { exchangeDisplayName } from './exchange-names';

describe('exchangeDisplayName', () => {
  it.each([
    ['NasdaqGS', 'NASDAQ'],
    ['NasdaqGM', 'NASDAQ'],
    ['NasdaqCM', 'NASDAQ'],
    ['NASDAQ Global Select', 'NASDAQ'],
    ['NYSEArca', 'NYSE Arca'],
    ['New York Stock Exchange Arca', 'NYSE Arca'],
    ['NYSE American', 'NYSE American'],
    ['Cboe US', 'Cboe'],
  ])('writes %s as %s', (given, shown) => {
    expect(exchangeDisplayName(given)).toBe(shown);
  });

  it('leaves other names alone and never invents one', () => {
    expect(exchangeDisplayName('NYSE')).toBe('NYSE');
    expect(exchangeDisplayName('SET')).toBe('SET');
    expect(exchangeDisplayName(' ')).toBeNull();
    expect(exchangeDisplayName(null)).toBeNull();
  });
});

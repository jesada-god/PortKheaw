import { describe, expect, it } from 'vitest';
import { displayCompanyName } from './display-name';

describe('displayCompanyName', () => {
  it.each([
    ['AST SpaceMobile, Inc. Class A Common Stock', 'AST SpaceMobile'],
    ['NVIDIA Corporation Common Stock', 'NVIDIA'],
    ['Apple Inc.', 'Apple'],
    ['Alphabet Inc. Class C Capital Stock', 'Alphabet'],
    ['Taiwan Semiconductor Manufacturing Company Ltd. American Depositary Shares', 'Taiwan Semiconductor Manufacturing'],
    ['Tesla, Inc.', 'Tesla'],
    ['SPDR S&P 500 ETF Trust', 'SPDR S&P 500 ETF Trust'],
  ])('%s → %s', (raw, expected) => {
    expect(displayCompanyName(raw)).toBe(expected);
  });

  it('never returns an empty name', () => {
    expect(displayCompanyName('Common Stock')).toBe('Common Stock');
    expect(displayCompanyName('')).toBe('');
    expect(displayCompanyName(null)).toBe('');
  });
});

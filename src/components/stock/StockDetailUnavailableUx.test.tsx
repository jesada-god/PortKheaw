import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CompanyProfile, MarketDataApiError, Quote } from '@/src/lib/market-data/types';
import { sessionResult, snapshotOf } from '@/src/test/fixtures/market-snapshot';
import { CompanyProfileCard } from './CompanyProfileCard';
import { buildStockPriceHeaderModel } from './price-header';
import { StockPriceHeader } from './StockPriceHeader';

vi.stubGlobal('React', React);

const unavailableFreshness = {
  status: 'unavailable' as const,
  asOf: null,
  maxAgeSeconds: null,
};

const rateLimitedProfile: MarketDataApiError = {
  code: 'rate-limited',
  message: 'Profile quota exceeded',
  retryable: true,
  retryAfterSeconds: 30,
};

function occurrences(value: string, search: string): number {
  return value.split(search).length - 1;
}

describe('Stock Detail unavailable UX', () => {
  it('deduplicates Profile errors and keeps missing fields non-technical', () => {
    const html = renderToStaticMarkup(
      <CompanyProfileCard
        symbol="RKLB"
        profile={null}
        freshness={unavailableFreshness}
        error={rateLimitedProfile}
        loading={false}
        retryAt={0}
        onRetry={vi.fn()}
        language="en"
      />,
    );

    expect(occurrences(html, 'Company profile is temporarily unavailable')).toBe(1);
    expect(occurrences(
      html,
      'The data provider rate limit was reached. Please try again later.',
    )).toBe(1);
    expect(occurrences(html, 'ยังไม่มีรายละเอียดบริษัทสำหรับแปล')).toBe(1);
    // Fields no source filled are not drawn.
    expect(html).not.toContain('data-profile-field');
    expect(html).not.toContain('rate-limited');
    expect(html).not.toContain('Profile quota exceeded');
  });

  it('hides the language toggle when there is no description to translate', () => {
    const html = renderToStaticMarkup(
      <CompanyProfileCard
        symbol="RKLB"
        profile={null}
        freshness={unavailableFreshness}
        error={null}
        loading={false}
        retryAt={0}
        onRetry={vi.fn()}
      />,
    );

    expect(html).not.toContain('aria-label="Company Profile language"');
    expect(html).toContain('ยังไม่มีรายละเอียดบริษัทสำหรับแปล');
  });

  it('disables Profile Retry while the provider cooldown is active', () => {
    const html = renderToStaticMarkup(
      <CompanyProfileCard
        symbol="RKLB"
        profile={null}
        freshness={unavailableFreshness}
        error={rateLimitedProfile}
        loading={false}
        retryAt={Date.now() + 30_000}
        onRetry={vi.fn()}
        language="en"
      />,
    );

    expect(html).toMatch(
      /<button type="button" disabled=""[^>]*>Wait for the retry period, then try again<\/button>/,
    );
  });

  it('shows a cached Profile after a provider rate limit with status and timestamp', () => {
    const cachedProfile: CompanyProfile = {
      symbol: 'RKLB',
      name: 'Rocket Lab USA, Inc.',
      description: 'Rocket Lab provides launch services.',
      exchange: 'NASDAQ',
      currency: 'USD',
      country: 'USA',
      sector: 'Industrials',
      industry: 'Aerospace & Defense',
      website: 'https://www.rocketlabusa.com/',
      marketCapitalization: 20_000_000_000,
      employees: 2_100,
      fiscalYearEnd: 'December',
      latestQuarter: '2026-06-30',
    };
    const html = renderToStaticMarkup(
      <CompanyProfileCard
        symbol="RKLB"
        profile={cachedProfile}
        freshness={{
          status: 'stale',
          asOf: '2026-06-30T00:00:00.000Z',
          cachedAt: '2026-07-19T08:30:00.000Z',
          maxAgeSeconds: 86_400,
        }}
        error={null}
        loading={false}
        retryAt={0}
        onRetry={vi.fn()}
        language="en"
      />,
    );

    expect(html).toContain('Rocket Lab provides launch services.');
    // Freshness and as-of wait behind the ⓘ; the vendor is nowhere in the markup.
    expect(html).toContain('data-testid="profile-provenance"');
    expect(html).not.toContain('Stale');
    expect(html).not.toContain('Alpha Vantage');
    expect(html).not.toContain('data-profile-provider');
    expect(html).not.toContain('Company profile is temporarily unavailable');
  });

  it('shows secondary Profile data normally, with no fallback badge in the way', () => {
    const fallbackProfile: CompanyProfile = {
      symbol: 'RKLB',
      name: 'Rocket Lab USA, Inc.',
      description: 'Rocket Lab provides launch services.',
      exchange: 'NASDAQ',
      currency: 'USD',
      country: 'US',
      sector: 'Industrials',
      industry: 'Aerospace & Defense',
      website: null,
      marketCapitalization: null,
      employees: null,
      fiscalYearEnd: null,
      latestQuarter: null,
    };
    const html = renderToStaticMarkup(
      <CompanyProfileCard
        symbol="RKLB"
        profile={fallbackProfile}
        freshness={{
          status: 'cached',
          asOf: null,
          cachedAt: '2026-07-20T00:00:00.000Z',
          maxAgeSeconds: 86_400,
        }}
        fallbackUsed
        error={null}
        loading={false}
        retryAt={0}
        onRetry={vi.fn()}
        language="en"
      />,
    );

    expect(html).toContain('Rocket Lab provides launch services.');
    expect(html).not.toContain('Fallback source');
    expect(html).not.toContain('data-profile-provider');
    expect(html).not.toContain('Company profile is temporarily unavailable');
  });

  it('switches every Profile card label between Thai and English', () => {
    const localizedProfile: CompanyProfile = {
      symbol: 'RKLB',
      name: 'Rocket Lab USA, Inc.',
      description: 'Rocket Lab provides launch services.',
      exchange: 'NASDAQ',
      currency: 'USD',
      country: 'USA',
      sector: 'Industrials',
      industry: 'Aerospace & Defense',
      website: null,
      marketCapitalization: null,
      employees: null,
      fiscalYearEnd: null,
      latestQuarter: null,
    };
    const baseProps = {
      symbol: 'RKLB',
      profile: localizedProfile,
      freshness: {
        status: 'cached' as const,
        asOf: '2026-07-19T00:00:00.000Z',
        maxAgeSeconds: 86_400,
      },
      provider: 'alpha-vantage',
      error: null,
      loading: false,
      retryAt: 0,
      onRetry: vi.fn(),
    };
    const thai = renderToStaticMarkup(
      <CompanyProfileCard {...baseProps} language="th" />,
    );
    const english = renderToStaticMarkup(
      <CompanyProfileCard {...baseProps} language="en" />,
    );

    for (const label of ['ข้อมูลบริษัท', 'ประเทศ', 'สกุลเงิน']) {
      expect(thai).toContain(label);
    }
    for (const label of ['Company Profile', 'Country', 'Currency']) {
      expect(english).toContain(label);
    }
    // No source gave a headcount or a fiscal year end, so neither field is drawn.
    expect(thai).not.toContain('จำนวนพนักงาน');
    expect(english).not.toContain('Employees');
    expect(thai).not.toContain('สิ้นสุดปีบัญชี');
    expect(english).not.toContain('Fiscal year end');
    const withYearEnd = renderToStaticMarkup(
      <CompanyProfileCard {...baseProps} profile={{ ...baseProps.profile, fiscalYearEnd: 'January' }} language="th" />,
    );
    expect(withYearEnd).toContain('สิ้นสุดปีบัญชี');
    expect(withYearEnd).toContain('มกราคม');
    for (const thaiLabel of ['ข้อมูลบริษัท', 'ประเทศ', 'จำนวนพนักงาน', 'สกุลเงิน', 'สิ้นสุดปีบัญชี']) {
      expect(english).not.toContain(thaiLabel);
    }
  });

  it('shows the fallback price and session date, keeping fallback/debug wording out of the primary row', () => {
    const quote: Quote = {
      symbol: 'RKLB',
      price: 42,
      open: 40,
      high: 43,
      low: 39,
      previousClose: null,
      change: null,
      changePercent: null,
      volume: 1_000,
      latestTradingDay: '2026-07-17',
      currency: null,
    };
    const html = renderToStaticMarkup(
      <StockPriceHeader
        symbol="RKLB"
        exchange="NASDAQ"
        sourceCurrency="USD"
        model={buildStockPriceHeaderModel({
          snapshot: snapshotOf({
            symbol: 'RKLB',
            // The market-status provider could not be verified at all, so the
            // resolver falls back to the CLOSED price rules.
            session: sessionResult('UNKNOWN', {
              evaluatedAt: '2026-07-18T00:00:00.000Z',
              exchangeDate: '2026-07-17',
            }),
            quote: {
              data: quote,
              freshness: {
                status: 'end-of-day',
                asOf: '2026-07-17T00:00:00.000Z',
                maxAgeSeconds: 86_400,
              },
              provider: 'nasdaq',
            },
            now: '2026-07-18T00:00:00.000Z',
          }),
          evaluatedAt: '2026-07-18T00:00:00.000Z',
          fallbackLabel: 'Previous trading day',
        })}
        providerConfigured
        quoteError={{
          code: 'rate-limited',
          message: 'Quote quota exceeded',
          retryable: true,
        }}
        quoteLoading={false}
        quoteRetryAt={0}
        onRetryQuote={vi.fn()}
        fxQuote={null}
        evaluatedAt="2026-07-18T00:00:00.000Z"
      />,
    );

    expect(html).toContain('42.00');
    expect(html).toContain('USD');
    /**
     * The row is dated by the session the PROVIDER assigned it — `latestTradingDay:
     * '2026-07-17'` — not by classifying its timestamp.
     *
     * An end-of-day row is routinely stamped `2026-07-17T00:00:00Z`, which is
     * midnight UTC and therefore 20:00 ET on the SIXTEENTH. Classifying that instant
     * answers a question about the wrong day and labelled the 17th's close "16/07".
     */
    expect(html).toContain('17/07');
    expect(html).not.toContain('rate-limited');
    expect(html).not.toContain('Quote quota exceeded');
    expect(html).not.toContain('Unavailable');
    expect(html).not.toContain('ไม่พบข้อมูล');
    expect(occurrences(html, 'ไม่ทราบสถานะตลาด')).toBe(1);
    // Provenance belongs behind the ⓘ control, never in the price hierarchy.
    expect(html).not.toContain('ข้อมูลจากวันซื้อขายก่อนหน้า');
    expect(html).not.toContain('ราคาปิด intraday ล่าสุด');
    expect(html).not.toContain('nasdaq');
  });
});

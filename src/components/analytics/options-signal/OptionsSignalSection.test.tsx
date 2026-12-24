// @vitest-environment jsdom
import { rvolConfirmationFormula } from '@/src/lib/analytics/options-signal/calculations';
import { OPTIONS_SIGNAL_CONFIG } from '@/src/lib/analytics/options-signal/config';

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import type { OptionsSignalDto } from '@/src/lib/analytics/options-signal/dto';
import type { OptionsSignalFactorId, OptionsSignalFactorScore, OptionsSignalType } from '@/src/lib/analytics/options-signal/types';
import type { SubscriptionTier } from '@/src/lib/subscription/subscription-types';
import { OPTIONS_SIGNAL_PRESENTATION } from './presentation';
import { OPTIONS_SIGNAL_STATUS } from '@/src/lib/presentation/status';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  requestOptionsSignal: vi.fn(),
}));

vi.mock('./signal-client', async () => {
  const actual = await vi.importActual<typeof import('./signal-client')>('./signal-client');
  return { ...actual, requestOptionsSignal: mocks.requestOptionsSignal };
});

const { OptionsSignalSection } = await import('./OptionsSignalSection');

const AS_OF = '2026-07-27T20:00:00.000Z';
const BREAKDOWN_SECRET = 'ELITE_BREAKDOWN_SECRET';

function factor(
  id: OptionsSignalFactorId,
  points: number,
  maxPoints: number,
  detail: string,
): OptionsSignalFactorScore {
  return {
    id,
    points,
    maxPoints,
    normalized: points / maxPoints,
    state: 'DELAYED',
    available: true,
    measurement: 'measured',
    fallbackReason: null,
    partial: false,
    detail,
    reason: null,
    provider: 'fixture-market-data',
    asOf: AS_OF,
  };
}

const summary: OptionsSignalDto['summary'] = {
  symbol: 'AAPL',
  timeframe: '1D',
  calculatedAt: '2026-07-28T00:00:00.000Z',
  latestCandleAt: '2026-07-27',
  finalizedCandles: 250,
  status: 'available',
  signalType: 'CALL_WATCH',
  directionScore0to100: 82,
  scoreFormula: '(+64 + 100) ÷ (2 × 100) × 100 = 82',
  confidenceScore: 74,
  underlyingBias: 'bullish',
  asOf: AS_OF,
  staleMix: false,
  liquidityGrade: 'good',
  configVersion: '2026.08.19',
  historyDegraded: false,
  reason: null,
};

const eliteSignal: OptionsSignalDto = {
  summary,
  breakdown: {
    reasoning: [
      { id: 'trend-up', polarity: 'positive', text: BREAKDOWN_SECRET },
      { id: 'earnings', polarity: 'caution', text: 'อีก 28 วันมี Earnings' },
    ],
    suggestedOptionsSetup: {
      status: 'suggested',
      direction: 'call',
      dteMin: 30,
      dteMax: 45,
      deltaMin: 0.35,
      deltaMax: 0.5,
      rationale: 'ใช้ Call เมื่อแนวโน้มและโมเมนตัมยืนยันกัน',
      warnings: ['จำกัดความเสี่ยงต่อสถานะ'],
    },
    diagnostics: {
      trendVeto: { applied: false, opposition: 0, multiplier: 1, pointsBeforeVeto: 0 },
      factors: {
        macro: factor('macro', 12, 20, 'SPY และ QQQ อยู่เหนือ EMA20'),
        trend: factor('trend', 18, 25, 'ราคาอยู่เหนือ EMA20 และ EMA50'),
        momentum: factor('momentum', 14, 20, 'Squeeze fired bullish พร้อม RVOL'),
        sentiment: factor('sentiment', 8, 15, 'Put/Call OI = 0.72'),
        riskReward: factor('riskReward', 12, 20, 'Call R:R = 2.4'),
      },
      rawDirectionPoints: 64,
      availableWeight: 100,
      totalWeight: 100,
      directionScore0to100: 82,
      scoreFormula: '(+64 + 100) ÷ (2 × 100) × 100 = 82',
      directionBalance: 64,
      directionScaleFormula: '+64 ÷ 100 × 100 = +64 → สเกล ±100 ปัดเป็น +64 · +64 ÷ 2 + 50 = 82 → สเกล 0–100 ปัดเป็น 82',
      coverage: 1,
      completeness: {
        value: 0.74,
        inputs: [
          { id: 'trend.ema50', group: 'trend', label: 'EMA50 ของหุ้น', available: true, counted: true, note: null },
          { id: 'pricing.own-baseline', group: 'pricing', label: 'ฐานเทียบความแพงของตัวเอง (IV Rank / IV percentile)', available: false, counted: false, note: 'ขาดอีก 59 วัน' },
        ],
        missing: ['ฐานเทียบความแพงของตัวเอง (IV Rank / IV percentile)'],
        notCounted: [],
      },
      agreement: 0.86,
      evidenceStrength: 0.8,
      confidenceBase: 0.74,
      confidenceFormula: 'ความครบ^0.2 × ความสอดคล้อง^0.55 × ความหนักแน่น^0.25 = 1.00^0.2 × 0.74^0.55 × 0.74^0.25 = 0.74 → 74%',
      penalties: [],
      penaltyTotal: 0,
      dataSufficiency: {
        passed: true,
        missing: [],
        primeEligible: false,
        /*
         * The ENGINE'S OWN spelling. This fixture used to carry an invented
         * `CONFIDENCE_BELOW_PRIME`, which no code path can produce — so the
         * section rendered a slug that only existed in this file, and the
         * §8 translation could have shipped broken with this test green.
         */
        primeBlockers: ['confidence-below-prime', 'score-below-prime'],
      },
      riskReward: {
        reachability: 1,
        price: 110,
        support: 105,
        resistance: 122,
        upsidePercent: 10.91,
        downsidePercent: 4.55,
        callRewardRisk: 2.4,
        putRewardRisk: 0.42,
        scoredSide: 'call',
        setupQuality: 1,
        upsideAtr: 1.2,
        downsideAtr: 0.5,
        upsideExpectedMoves: 0.9,
        downsideExpectedMoves: 0.38,
        expectedMove: 13.3,
        expectedMoveDte: 24,
        expectedMoveHorizonWarning: null,
        state: 'DELAYED',
      },
      iv: {
        level: 'normal',
      levelSuppressedReason: null,
        basis: 'iv-vs-realized',
        ivRank: null,
        ivPercentile: null,
        percentilePending: { observations: 12, required: 60, missingDays: 48 },
        percentileStoreUnavailable: false,
        impliedVolatility: 0.38,
        realizedVolatility: 0.32,
        realizedWindowDays: 30,
        dte: 24,
        ratio: 1.19,
        observations: 250,
        state: 'DELAYED',
        reason: null,
        source: 'fixture-options',
        fetchedAt: AS_OF,
      },
      event: {
        reportDate: '2026-08-25',
        daysToEarnings: 28,
        timeOfDay: 'post-market',
        state: 'DELAYED',
        reason: null,
        source: 'fixture-earnings',
        fetchedAt: AS_OF,
      },
      liquidity: {
        grade: 'good',
        score: 88,
        medianOpenInterest: 2_400,
        medianVolume: 310,
        medianSpreadPercent: 2.4,
        contractsExamined: 14,
        expiration: '2026-08-21',
        marketOpenAtCapture: true,
        offHoursAssessment: null,
      closedSpreadWarning: null,
        state: 'DELAYED',
        reason: null,
        detail: 'OI กลาง 2,400 · Volume กลาง 310',
      },
      squeeze: {
        breakdown: { rawAtr: 2.4, saturation: 1, clamped: 1, afterSqueeze: 1, multiplier: 0.98 },
        state: 'FIRED_BULLISH',
        momentum: 2.4,
        normalizedMomentum: 1,
        normalizedMomentumCapped: true,
        relativeVolume: 1.8,
        confirmation: 0.8,
      confirmationFormula: rvolConfirmationFormula(1.06),
      },
      macro: {
        benchmarks: [
          { symbol: 'SPY', close: 500, ema20: 480, aboveEma20: true },
          { symbol: 'QQQ', close: 400, ema20: 390, aboveEma20: true },
        ],
      },
      provenance: {
        asOf: AS_OF,
        newestAsOf: '2026-07-27T22:00:00.000Z',
        spreadHours: 2,
        spreadSessions: 0,
        staleMix: false,
        sources: [
          { id: 'trend', provider: 'fixture-market-data', asOf: AS_OF, fetchedAt: null },
          { id: 'pricing', provider: 'fixture-options', asOf: '2026-07-27T22:00:00.000Z', fetchedAt: '2026-07-27T22:04:00.000Z' },
        ],
      },
      gates: { ivWarning: false, ivWarningReasons: [], downgrades: [] },
    },
  },
};

const proSignal: OptionsSignalDto = { summary, breakdown: null };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mocks.requestOptionsSignal.mockReset();
  mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: proSignal });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderFor(tier: SubscriptionTier, symbol = 'AAPL', active = true) {
  await act(async () => {
    root.render(
      <EntitlementProvider tier={tier} authenticated trialOffer="used">
        <OptionsSignalSection symbol={symbol} active={active} />
      </EntitlementProvider>,
    );
  });
}

describe('OptionsSignalSection gated DTO rendering', () => {
  it('keeps Basic locked and never starts a Signal request', async () => {
    await renderFor('basic');

    expect(container.querySelector('[data-testid="options-signal-locked"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="locked-options.signal.summary"]')).not.toBeNull();
    expect(mocks.requestOptionsSignal).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('74');
    expect(container.textContent).not.toContain(BREAKDOWN_SECRET);
  });

  it('does not load while the Analysis tab is inactive', async () => {
    await renderFor('pro', 'AAPL', false);
    expect(mocks.requestOptionsSignal).not.toHaveBeenCalled();
  });

  it('renders only the gauge and summary for Pro', async () => {
    await renderFor('pro');

    const section = container.querySelector('section[aria-label="Options Signal Engine"]');
    expect(section?.getAttribute('data-signal')).toBe('CALL_WATCH');
    // The READING, which is what a Pro reader gets. The confidence score behind
    // it is Elite's, and it is no longer printed on anybody's card.
    expect(container.textContent).toContain(OPTIONS_SIGNAL_PRESENTATION.CALL_WATCH.short);
    expect(container.querySelector('[data-testid="options-signal-breakdown-locked"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="locked-options.signal.breakdown"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Macro');
    expect(container.textContent).not.toContain('Risk/Reward');
    expect(container.textContent).not.toContain(BREAKDOWN_SECRET);
    expect(mocks.requestOptionsSignal).toHaveBeenCalledWith('AAPL', expect.any(AbortSignal));
  });

  it('renders the complete breakdown for Elite and opens its detail dialog', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');

    /*
     * THE FACTOR NAMES ARE NOT ON THE CARD ANY MORE, and this is where that is
     * asserted from the entitled side.
     *
     * `Macro +12/ 20 · Trend +18/ 25 · …` used to sit under the state line for
     * an Elite reader, and this test read them off `container` before opening
     * anything. They moved into the dialog with the two headline scores, for
     * the same reason: +12 out of 20 is only usable next to another +12 out of
     * 20, and the weights differ per factor so the five do not add to anything
     * visible either.
     *
     * The Pro case a few lines above still asserts their ABSENCE, and that
     * assertion is the one carrying the entitlement guarantee — it is unchanged,
     * because the card never showed them to Pro in the first place.
     */
    expect(container.textContent).not.toContain('Macro');
    expect(container.textContent).not.toContain('Risk/Reward');
    expect(container.textContent).not.toMatch(/[+\-]\d+\s*\/\s*\d+/);
    expect(container.querySelector('[data-testid="options-signal-breakdown-locked"]')).toBeNull();

    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    expect(trigger).toBeDefined();
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    // Everything the card stopped showing is here, with the sentence explaining it.
    expect(document.body.textContent).toContain('Macro');
    expect(document.body.textContent).toContain('Risk/Reward');
    expect(document.body.textContent).toContain(BREAKDOWN_SECRET);
    expect(document.body.textContent).toContain('คะแนนทิศทางมาจากอะไร');
    /*
     * The heading names the mechanism the POINTS come from. It said "TTM
     * Squeeze" on a card whose Squeeze read OFF and whose whole +9 came from the
     * momentum histogram — a title claiming one thing while another did the
     * scoring. The squeeze is still reported; it is a damping state, not the
     * source.
     */
    expect(document.body.textContent).toContain('Momentum (TTM histogram + สถานะ Squeeze)');
    // …and the RVOL curve names itself, instead of being "a continuous curve".
    expect(document.body.querySelector('[data-testid="options-signal-rvol-formula"]')?.textContent)
      .toContain('เส้นโค้งโลจิสติก');
    expect(document.body.textContent).toContain('Confidence');
  });

  it('writes section 8 in Thai and keeps the engine slug on the element', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    const list = document.body.querySelector('[data-testid="options-signal-prime-blockers"]');
    expect(list).not.toBeNull();
    const items = [...(list?.querySelectorAll('li') ?? [])];

    // The reader gets Thai, with both sides of the comparison…
    expect(items.map((item) => item.textContent).join(' ')).toContain('Confidence ยังไม่ถึงเกณฑ์ PRIME');
    expect(items.map((item) => item.textContent).join(' '))
      .toContain(`ต้องการ ≥ ${OPTIONS_SIGNAL_CONFIG.quality.primeConfidence}`);
    // …and no raw slug survives anywhere in the rendered text of the list.
    expect(list?.textContent).not.toContain('confidence-below-prime');
    expect(list?.textContent).not.toContain('score-below-prime');

    // …while anything that searched by slug still finds it, on the element.
    expect(items.map((item) => item.getAttribute('data-blocker-id')))
      .toEqual(['confidence-below-prime', 'score-below-prime']);
  });

  it('states the PRIME score floor on the ruler the floor is actually written on', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    /*
     * `score-below-prime` compares |directionBalance| against 55, NOT the 0-100
     * figure on the card. With the fixture's balance of +64 and a card score of
     * 82, a reader told only "score-below-prime" beside an 82 would read the
     * card number against 55, conclude 82 ≥ 55, and find the page contradicting
     * itself. Section 1 now prints the bipolar figure, and section 8 quotes it.
     */
    const balance = document.body.querySelector('[data-testid="options-signal-direction-balance"]');
    expect(balance?.textContent).toContain('+64');
    expect(balance?.textContent).toContain('±100');

    const blocker = document.body.querySelector('[data-blocker-id="score-below-prime"]');
    // The card's own figure and the threshold converted onto its scale, so a
    // reader comparing the two numbers in front of them gets the right verdict.
    expect(blocker?.textContent).toContain('82 / 100');
    expect(blocker?.textContent).toContain(`≥ ${50 + OPTIONS_SIGNAL_CONFIG.quality.primeScore / 2}`);
    // The engine's own comparison is still named, second.
    expect(blocker?.textContent).toContain('|64| ≥ 55');
    expect(blocker?.textContent).toContain('−100..+100');
  });

  it('lists the three confidence terms in the order the exponents are applied', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    /*
     * A reader retypes this section into a calculator top to bottom. The formula
     * line and the three tiles under it therefore have to name the terms in the
     * same order, and that order has to be the one `config.exponents` applies —
     * otherwise everyone who checks the page gets a different answer from the
     * page, and the page is the thing that is wrong.
     *
     * Asserted against the rendered DOM rather than against source order,
     * because CSS grid can reorder what source order suggests.
     */
    const body = document.body.textContent ?? '';
    const formula = document.body
      .querySelector('[data-testid="options-signal-confidence-formula"]')?.textContent ?? '';

    const { exponents } = OPTIONS_SIGNAL_CONFIG.confidence;
    expect(formula).toContain(`ความครบ^${exponents.coverage}`);
    expect(formula).toContain(`ความสอดคล้อง^${exponents.agreement}`);
    expect(formula).toContain(`ความหนักแน่น^${exponents.strength}`);
    expect(formula.indexOf('ความครบ')).toBeLessThan(formula.indexOf('ความสอดคล้อง'));
    expect(formula.indexOf('ความสอดคล้อง')).toBeLessThan(formula.indexOf('ความหนักแน่น'));

    // The tiles, after the formula, in the same order as the formula.
    const tiles = body.slice(body.indexOf(formula) + formula.length);
    expect(tiles.indexOf('ความครบของข้อมูล')).toBeGreaterThanOrEqual(0);
    expect(tiles.indexOf('ความครบของข้อมูล')).toBeLessThan(tiles.indexOf('ความสอดคล้อง'));
    expect(tiles.indexOf('ความสอดคล้อง')).toBeLessThan(tiles.indexOf('ความหนักแน่น'));
    // …and the deduction is named as a later step, not as a fourth term.
    expect(tiles.indexOf('ความหนักแน่น')).toBeLessThan(tiles.indexOf('คะแนนก่อนหักลบ'));
  });

  it('shows the coverage fraction that section 8 can block PRIME on', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    // `coverage-below-floor` quotes this percentage. Before it had a line of its
    // own, the blocker cited a number that appeared nowhere on the page.
    const line = document.body.querySelector('[data-testid="options-signal-coverage"]');
    expect(line?.textContent).toContain('100 / 100');
    expect(line?.textContent).toContain('100%');
    // …and it is named apart from section 7's completeness, which is a different
    // fraction that reads differently on the same card.
    expect(line?.textContent).toContain('คนละตัวกับ');
  });

  it('does not render an in-memory Elite breakdown after entitlement drops to Pro', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    expect(container.textContent).toContain(BREAKDOWN_SECRET);

    await renderFor('pro');
    expect(container.textContent).not.toContain(BREAKDOWN_SECRET);
    expect(container.querySelector('[data-testid="options-signal-breakdown-locked"]')).not.toBeNull();
  });

  it('shows a server denial as a locked surface and never fabricates a result', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'locked', message: 'ต้องอัปเกรดแพ็กเกจ' });
    await renderFor('pro');

    expect(container.querySelector('[data-testid="options-signal-locked"]')).not.toBeNull();
    expect(container.textContent).toContain('ต้องอัปเกรดแพ็กเกจ');
    expect(container.textContent).not.toContain('74');
  });

  it('reports insufficient data from the projected summary', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({
      status: 'ready',
      signal: {
        summary: {
          ...summary,
          status: 'insufficient-data',
          signalType: null,
          confidenceScore: 0,
          underlyingBias: null,
          reason: 'มีแท่งราคาที่ปิดแล้วไม่พอ',
        },
        breakdown: null,
      },
    });
    await renderFor('pro');

    expect(container.querySelector('section')?.getAttribute('data-signal')).toBe('insufficient-data');
    expect(container.textContent).toContain('ข้อมูลไม่เพียงพอ');
    expect(container.textContent).toContain('มีแท่งราคาที่ปิดแล้วไม่พอ');
  });

  it('restarts against the new symbol instead of carrying the previous signal over', async () => {
    mocks.requestOptionsSignal.mockImplementation(async (symbol: string) => ({
      status: 'ready',
      signal: symbol === 'AAPL'
        ? proSignal
        : {
          summary: {
            ...summary,
            symbol,
            status: 'insufficient-data',
            signalType: null,
            confidenceScore: 0,
            underlyingBias: null,
            reason: 'ข้อมูลของสัญลักษณ์ใหม่ยังไม่พอ',
          },
          breakdown: null,
        },
    }));

    await renderFor('pro', 'AAPL');
    expect(container.querySelector('section')?.getAttribute('data-signal')).toBe('CALL_WATCH');

    await renderFor('pro', 'NVDA');
    expect(container.querySelector('section')?.getAttribute('data-signal')).toBe('insufficient-data');
    expect(mocks.requestOptionsSignal).toHaveBeenLastCalledWith('NVDA', expect.any(AbortSignal));
  });

  /*
   * THE CARD NO LONGER CARRIES EITHER NUMBER, AND THAT IS THE POINT.
   *
   * Four tests used to live here, and all four were defending a layout that
   * existed to make two scores legible side by side: that the card and the
   * dialog printed the SAME direction score (they had once disagreed, the card
   * showing confidence and the dialog the signed sum), that the two were
   * labelled as different things, and that each number sat in a container
   * holding only its own label so `82` could not be read as Confidence's.
   *
   * Every one of those was solving a problem the numbers created by being on the
   * card at all. A score out of 100 invites a reader to compare two stocks by
   * their scores, and 82 against 79 is not three points of anything a reader
   * means. So the card states which of the seven readings this is, and both
   * numbers moved into the dialog — where the formula, the deductions and the
   * factor table sit beside them.
   *
   * What is asserted now is that pair of facts, and nothing about geometry.
   */
  it('states the reading on the card and keeps both scores off it', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');

    const card = container.querySelector('section[aria-label="Options Signal Engine"]')!;
    expect(card.getAttribute('data-status')).toBe(OPTIONS_SIGNAL_STATUS.CALL_WATCH);
    expect(container.querySelector('[data-testid="options-signal-state-headline"]')?.textContent)
      .toContain(OPTIONS_SIGNAL_PRESENTATION.CALL_WATCH.short);

    // Neither score, and neither of the words that introduced them.
    const text = card.textContent ?? '';
    expect(text).not.toContain('คะแนนทิศทาง');
    expect(text).not.toContain('/ 100');
    expect(text).not.toContain('82');
    expect(text).not.toContain('74');
  });

  it('keeps both scores, and the arithmetic behind them, inside the dialog', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');

    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    expect(document.body.querySelector('[data-testid="options-signal-score-modal"]')?.textContent)
      .toContain('82');
    expect(document.body.querySelector('[data-testid="options-signal-score-formula"]')?.textContent)
      .toBe('(+64 + 100) ÷ (2 × 100) × 100 = 82');
    // Confidence too, with the formula that produced it.
    const dialog = document.body.textContent ?? '';
    expect(dialog).toContain('Confidence');
    expect(dialog).toContain('74');
  });

  /*
   * The IV never appears without the contract it came off.
   *
   * It is now read at the ~45-day horizon rather than the front expiration,
   * because the pricing verdict is a comparison — against realized volatility
   * and against the 30-60 day setup the card recommends — and both sides of a
   * comparison have to share a horizon. Where the horizon chain cannot be
   * resolved the card falls back to the front expiration, and then this label is
   * the only thing that says which one a reader is looking at. Either way it has
   * to be printed, which is what this asserts.
   */
  it('names the contract horizon the IV was read at, on the card and in the dialog', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');

    // The fixture's IV is read at 24 DTE against a 30-day realized window.
    expect(container.textContent).toContain('IV สัญญา 24 วัน เทียบความผันผวนจริง');

    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const modal = document.body.querySelector('[role="dialog"]');
    // The dialog names both horizons: the contract's, and the window it is held
    // against. Two different numbers of days that used to look like one.
    expect(modal?.textContent).toContain('IV สัญญา 24 วัน เทียบความผันผวนจริง 30 วัน');
    expect(modal?.textContent).toContain('อายุสัญญาที่ใช้เทียบ (DTE)');
  });

  /*
   * TWO SENTENCES ABOUT DIRECTION, FOUR CENTIMETRES APART.
   *
   * Risk:Reward is scored for the side the other four factors lean toward, and
   * that lean is read BEFORE the Risk:Reward points join the sum and before the
   * trend veto attenuates the total. So a card can honestly print "หลักฐานอื่น
   * ชี้ขาขึ้น จึงวัดจากฝั่ง Call" under a SIDEWAYS badge. Nothing about the
   * ordering is wrong and none of it changes here; what changes is that the page
   * now reconciles the two instead of leaving a reader to.
   */
  describe('a Risk:Reward measured on one side under a badge that says another', () => {
    const sidewaysWithCallGeometry: OptionsSignalDto = {
      ...eliteSignal,
      summary: { ...summary, signalType: 'SIDEWAYS', underlyingBias: 'neutral', directionScore0to100: 54 },
      breakdown: {
        ...eliteSignal.breakdown!,
        diagnostics: {
          ...eliteSignal.breakdown!.diagnostics,
          trendVeto: { applied: true, opposition: 0.7, multiplier: 0.65, pointsBeforeVeto: 22 },
          factors: {
            ...eliteSignal.breakdown!.diagnostics.factors,
            riskReward: factor('riskReward', 12, 20, 'หลักฐานอื่นชี้ขาขึ้น จึงวัดจากฝั่ง Call · R:R Call 2.40'),
          },
        },
      },
    };

    it('explains that the two come from different steps, and names the veto that separated them', async () => {
      mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: sidewaysWithCallGeometry });
      await renderFor('elite');
      const trigger = [...container.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
      await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

      const note = document.body.querySelector('[data-testid="options-signal-rr-direction-note"]');
      expect(note).not.toBeNull();
      const text = note?.textContent ?? '';
      // The side it was measured on, the badge it ended on, and the step between.
      expect(text).toContain('Call');
      expect(text).toContain('SIDEWAYS');
      expect(text).toContain('trend veto');
      expect(text).toContain('× 0.65');

      // And it sits beside the sentence that causes the confusion, not only at
      // the bottom of the Risk:Reward block a screen and a half below it.
      expect(document.body.querySelector('[data-testid="options-signal-rr-direction-note-factor"]')?.textContent)
        .toBe(text);
    });

    /*
     * The veto is one of the two steps between the lean and the label, and it is
     * the only one with a number a reader can see. Adding the Risk:Reward points
     * can carry the total across the neutral band on its own, and a note that
     * blamed the veto for that would be a third claim not matching the
     * arithmetic — so the wording changes when the veto did not fire.
     */
    it('does not blame the veto when the veto never fired', async () => {
      mocks.requestOptionsSignal.mockResolvedValue({
        status: 'ready',
        signal: {
          ...sidewaysWithCallGeometry,
          breakdown: {
            ...sidewaysWithCallGeometry.breakdown!,
            diagnostics: {
              ...sidewaysWithCallGeometry.breakdown!.diagnostics,
              trendVeto: { applied: false, opposition: 0, multiplier: 1, pointsBeforeVeto: 0 },
            },
          },
        },
      });
      await renderFor('elite');
      const trigger = [...container.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
      await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

      const text = document.body.querySelector('[data-testid="options-signal-rr-direction-note"]')?.textContent ?? '';
      expect(text).toContain('SIDEWAYS');
      expect(text).toContain('คะแนน R:R ถูกรวมเข้าไป');
      expect(text).not.toContain('แนวโน้มสวนทาง');
      expect(text).not.toContain('×');
    });

    it('says nothing at all when the two agree, so the note is never wallpaper', async () => {
      mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
      await renderFor('elite');
      const trigger = [...container.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
      await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

      // CALL_WATCH with a call-side geometry: nothing to reconcile.
      expect(document.body.querySelector('[data-testid="options-signal-rr-direction-note"]')).toBeNull();
      expect(document.body.querySelector('[data-testid="options-signal-rr-direction-note-factor"]')).toBeNull();
      // The standing explanation of the ORDER is there either way, because a
      // reader who has never seen the two differ still has to know they can.
      expect(document.body.textContent).toContain('ลำดับการคำนวณ');
    });
  });

  it('shows the reading to a Pro reader who has no breakdown at all', async () => {
    await renderFor('pro');
    /*
     * `signalType` lives in the SUMMARY, which is the half of the payload a Pro
     * reader receives — so the card still says what it read, even though the
     * factor table and both scores are behind the Elite gate. The score used to
     * be what this test checked; the reading is strictly more useful to a reader
     * who cannot open the breakdown that would explain a number.
     */
    expect(container.querySelector('[data-testid="options-signal-state-headline"]')?.textContent)
      .toContain(OPTIONS_SIGNAL_PRESENTATION.CALL_WATCH.short);
    expect(container.querySelector('[data-testid="options-signal-breakdown-locked"]')).not.toBeNull();
  });

  it('states the liquidity, and warns about it only when it is not good', async () => {
    await renderFor('pro');
    expect(container.querySelector('[data-testid="options-signal-provenance"]')?.textContent).toContain('สภาพคล่องดี');
    expect(container.querySelector('[data-testid="options-signal-liquidity-badge"]')).toBeNull();

    mocks.requestOptionsSignal.mockResolvedValue({
      status: 'ready',
      signal: { summary: { ...summary, liquidityGrade: 'thin' }, breakdown: null },
    });
    await renderFor('pro', 'NVDA');
    expect(container.querySelector('[data-testid="options-signal-liquidity-badge"]')?.textContent).toBe('สภาพคล่องต้องระวัง');
  });

  it('says the sources come from different days only when the payload says the sources diverged', async () => {
    await renderFor('pro');
    expect(container.querySelector('[data-testid="options-signal-stale-mix"]')).toBeNull();

    mocks.requestOptionsSignal.mockResolvedValue({
      status: 'ready',
      signal: { summary: { ...summary, staleMix: true }, breakdown: null },
    });
    await renderFor('pro', 'NVDA');
    expect(container.querySelector('[data-testid="options-signal-stale-mix"]')?.textContent).toBe('ข้อมูลแต่ละส่วนมาจากคนละวัน จึงนับเวลาตามส่วนที่เก่าที่สุด');
    expect(container.textContent).not.toContain('STALE-MIX');
  });

  it('prints every date in one Thai form, with the พ.ศ. year and no ISO date', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    const text = document.body.textContent ?? '';
    expect(text).toContain('2569');
    // The configuration version is an identifier, not a date.
    expect(text.replaceAll(summary.configVersion, '')).not.toMatch(/\b2026\b|\d{4}-\d{2}-\d{2}/);
  });

  it('says how many days an IV percentile still needs instead of "unavailable"', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    expect(document.body.textContent).toContain('ต้องการข้อมูลอีก 48 วัน');
  });

  it('marks a clamped momentum ratio and prints three decimals', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    expect(document.body.textContent).toContain('1.000 (capped)');
  });

  it('quotes the support and resistance distances in ATR beside the percentages', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    // ATR rows say ATR. They used to print "×", which is the expected-move unit.
    expect(document.body.textContent).toContain('1.20 ATR / 0.50 ATR');
    expect(document.body.textContent).toContain('Expected Move');
  });

  it('prints both distances unsigned, with the direction carried by the label', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    /*
     * The row and the factor sentence above it are the pair that contradicted
     * each other: `+10.91% / +4.55%` beside `ลงถึงแนวรับ -4.55%`. Neither sign
     * was right, because a distance to a level does not have one.
     */
    const text = document.body.textContent ?? '';
    expect(text).toContain('10.91% / 4.55%');
    expect(text).not.toContain('+10.91%');
    expect(text).not.toContain('-4.55%');
    expect(text).not.toContain('+4.55%');
  });

  it('renders nothing broken when every diagnostic number is absent', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({
      status: 'ready',
      signal: {
        summary: { ...summary, directionScore0to100: null, scoreFormula: null, asOf: null, liquidityGrade: null },
        breakdown: null,
      },
    });
    await renderFor('pro');
    const text = container.textContent ?? '';
    expect(text).not.toContain('NaN');
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('Infinity');
    /*
     * A null score used to reach the card as an em dash. It reaches nothing now,
     * because the card carries no score at all — so what this asserts instead is
     * that the reading is still stated: a payload missing every diagnostic
     * number must not leave the reader with a blank card.
     */
    expect(container.querySelector('[data-testid="options-signal-state-headline"]')?.textContent)
      .toContain(OPTIONS_SIGNAL_PRESENTATION.CALL_WATCH.short);
  });

  it('shows the expected move with the horizon it was priced over', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    // A distance without a deadline is not a statement about this contract.
    expect(document.body.textContent).toContain('เหลือ 24 วัน');
  });

  it('raises the horizon warning when the payload carries one', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    let trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(document.body.querySelector('[data-testid="options-signal-em-horizon-warning"]')).toBeNull();

    mocks.requestOptionsSignal.mockResolvedValue({
      status: 'ready',
      signal: {
        ...eliteSignal,
        breakdown: {
          ...eliteSignal.breakdown!,
          diagnostics: {
            ...eliteSignal.breakdown!.diagnostics,
            riskReward: {
              ...eliteSignal.breakdown!.diagnostics.riskReward,
              expectedMoveHorizonWarning: 'แนวต้านอยู่ไกล 3.33 เท่าของ Expected Move',
            },
          },
        },
      },
    });
    await renderFor('elite', 'NVDA');
    trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(document.body.querySelector('[data-testid="options-signal-em-horizon-warning"]')?.textContent)
      .toContain('3.33');
  });

  it('says liquidity cannot be judged, rather than judging it, on a closed book', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({
      status: 'ready',
      signal: {
        summary: { ...summary, liquidityGrade: 'unknown' },
        breakdown: {
          ...eliteSignal.breakdown!,
          diagnostics: {
            ...eliteSignal.breakdown!.diagnostics,
            liquidity: {
              ...eliteSignal.breakdown!.diagnostics.liquidity,
              grade: 'unknown',
              score: null,
              medianSpreadPercent: 42,
              marketOpenAtCapture: false,
              offHoursAssessment: { standingPassed: false },
              closedSpreadWarning: 'สเปรดกว้างผิดปกติแม้เผื่อผลของตลาดปิดแล้ว (42% ตอนปิด) ถ้าหดลงครึ่งหนึ่งตอนเปิดก็ยังเกินเกณฑ์ 5%',
            },
          },
        },
      },
    });
    await renderFor('elite');

    // The badge stops making a claim instead of making a false one.
    const badge = container.querySelector('[data-testid="options-signal-liquidity-badge"]');
    expect(badge?.textContent).toContain('ประเมินไม่ได้');
    expect(badge?.textContent).not.toContain('ต้องระวัง');

    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    // ...and the measurement behind it is still on screen, labelled.
    expect(document.body.querySelector('[data-testid="options-signal-liquidity-closed"]')).not.toBeNull();
    expect(document.body.textContent).toContain('ถ้าดูเฉพาะ OI และ Volume');

    /*
     * NO GRADE AND NO SCORE ANYWHERE IN THIS BOX.
     *
     * It used to print "สภาพคล่องดี · 100 / 100" one line under "คะแนนรวม: —",
     * which is a refusal to judge and a full mark in the same breath — and the
     * full mark is the half a reader keeps.
     */
    const box = document.body
      .querySelector('[data-testid="options-signal-liquidity-section"]')?.textContent ?? '';
    expect(box).not.toBe('');
    expect(box).not.toContain('สภาพคล่องพอใช้');
    expect(box).not.toContain('สภาพคล่องดี');
    expect(box).not.toContain('/ 100');

    // The closed-book spread survives as an upper bound rather than vanishing.
    expect(document.body.querySelector('[data-testid="options-signal-liquidity-spread-warning"]')?.textContent)
      .toContain('กว้างผิดปกติแม้เผื่อผลของตลาดปิด');
  });

  it('shows an outage as an outage, never as the accumulating countdown', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({
      status: 'ready',
      signal: {
        summary: { ...summary, historyDegraded: true },
        breakdown: {
          ...eliteSignal.breakdown!,
          diagnostics: {
            ...eliteSignal.breakdown!.diagnostics,
            iv: {
              ...eliteSignal.breakdown!.diagnostics.iv,
              percentilePending: null,
              percentileStoreUnavailable: true,
            },
          },
        },
      },
    });
    await renderFor('elite');

    expect(container.querySelector('[data-testid="options-signal-history-degraded"]')?.textContent)
      .toContain('ใช้ไม่ได้ชั่วคราว');

    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    expect(document.body.querySelector('[data-testid="options-signal-percentile-outage"]')).not.toBeNull();
    expect(document.body.textContent).toContain('อ่านประวัติไม่สำเร็จ');
    // The countdown must be nowhere on the page: it would never count down.
    expect(document.body.textContent).not.toContain('ต้องการข้อมูลอีก');
  });

  it('keeps the countdown when the store is merely young', async () => {
    mocks.requestOptionsSignal.mockResolvedValue({ status: 'ready', signal: eliteSignal });
    await renderFor('elite');
    expect(container.querySelector('[data-testid="options-signal-history-degraded"]')).toBeNull();

    const trigger = [...container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    await act(async () => trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(document.body.textContent).toContain('ต้องการข้อมูลอีก 48 วัน');
    expect(document.body.querySelector('[data-testid="options-signal-percentile-outage"]')).toBeNull();
  });

  it('keeps all seven signal labels paired with beginner-facing Thai copy', () => {
    const types = Object.keys(OPTIONS_SIGNAL_PRESENTATION) as OptionsSignalType[];
    expect(types).toHaveLength(7);
    for (const type of types) {
      expect(OPTIONS_SIGNAL_PRESENTATION[type].headline.length).toBeGreaterThan(10);
      // CONFLICTED carries a Thai gloss in its title, because the English word
      // alone does not tell a beginner what to do differently about it.
      expect(OPTIONS_SIGNAL_PRESENTATION[type].title).toContain(type.replaceAll('_', ' '));
    }
  });

  it('does not let SIDEWAYS and CONFLICTED read as the same thing', () => {
    const sideways = OPTIONS_SIGNAL_PRESENTATION.SIDEWAYS;
    const conflicted = OPTIONS_SIGNAL_PRESENTATION.CONFLICTED;
    /*
     * They sit at the same score and call for opposite reactions, so a reader
     * must be able to tell them apart at a glance rather than by reading. "Doing
     * nothing" is the wrong impression for a chart whose factors are pulling
     * against each other.
     *
     * The mark and the colour used to be written into this table by hand; they
     * now come from `OPTIONS_SIGNAL_STATUS`, so that half of the separation is
     * asserted there, once, alongside every other surface that reads the same
     * five levels. What is left here is the half this file owns — the wording,
     * which has to make the same distinction the marks do.
     */
    expect(OPTIONS_SIGNAL_STATUS.CONFLICTED).not.toBe(OPTIONS_SIGNAL_STATUS.SIDEWAYS);
    expect(conflicted.thai).not.toBe(sideways.thai);
    expect(conflicted.headline).toContain('ตีกัน');
    expect(sideways.headline).toContain('เงียบ');
  });
});

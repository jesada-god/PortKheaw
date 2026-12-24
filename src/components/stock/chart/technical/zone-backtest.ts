/**
 * What the backtest behind the zones found: 50 US stocks, five sectors,
 * walk-forward with no look-ahead, judged on holdout tickers from 2022 against a
 * random day matched on side, width, distance and trend.
 *
 * Re-run on 2026-12-24 with the point-in-time touch statistics: 70.9% bounce
 * against 70.8% for the random day over 16,669 unseen touches, and −0.104 R per
 * trade after costs over 7,467 (95% CI −0.132 to −0.076). Nothing to soften.
 */
export const ZONE_BACKTEST_FINDING =
  'ผลทดสอบย้อนหลังหุ้นสหรัฐ 50 ตัว: เข้าที่โซนได้ผลไม่ต่างจากสุ่มจังหวะ และไม่กำไรหลังหักต้นทุน จึงไม่ใช่สัญญาณซื้อขาย';
export const ZONE_PLAN_LIMITS = 'ราคาอาจกระโดดข้าม stop ทำให้ขาดทุนเกินที่คำนวณ และตัวเลขนี้ยังไม่รวมค่าธรรมเนียม';

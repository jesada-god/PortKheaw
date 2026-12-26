'use client';

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { LineChart, Table2 } from 'lucide-react';
import { historyRequestClient } from '@/src/components/stock/history-request';
import {
  buildValueHistory,
  valueHistorySymbols,
  type DailyClose,
  type ValueHistoryPoint,
} from '@/src/lib/portfolio/value-history';
import type { PortfolioTransaction } from '@/src/lib/portfolio/types';
import type { HistoricalRange } from '@/src/lib/market-data/types';

const RANGES: { key: HistoricalRange; label: string }[] = [
  { key: '1m', label: '1 เดือน' },
  { key: '3m', label: '3 เดือน' },
  { key: '1y', label: '1 ปี' },
];

const WIDTH = 640;
const HEIGHT = 180;
const PAD = { top: 12, right: 8, bottom: 22, left: 8 };

function shortDate(date: string) {
  return new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * มูลค่าพอร์ตย้อนหลัง: one line, the portfolio's value at each close, with a
 * crosshair that snaps to the nearest day and a table view for the same
 * numbers. Hidden entirely while balances are masked: the shape of the line is
 * itself a statement about money.
 */
export function PortfolioValueHistory({
  ledgers,
  showBalances,
  money,
  signed,
}: {
  ledgers: PortfolioTransaction[][];
  showBalances: boolean;
  money: (value: number | null) => string;
  signed: (value: number | null) => string;
}) {
  const [range, setRange] = useState<HistoricalRange>('3m');
  const [closes, setCloses] = useState<{ range: HistoricalRange; data: Record<string, DailyClose[]> } | null>(null);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [tableOpen, setTableOpen] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  const symbols = useMemo(() => valueHistorySymbols(ledgers), [ledgers]);
  const symbolKey = symbols.join(',');

  useEffect(() => {
    if (!showBalances || symbols.length === 0) return;
    const controller = new AbortController();
    let active = true;
    void (async () => {
      const data: Record<string, DailyClose[]> = {};
      let missing = 0;
      // Four at a time: a long history should not fire thirty requests at once.
      for (let start = 0; start < symbols.length; start += 4) {
        await Promise.all(symbols.slice(start, start + 4).map(async (symbol) => {
          try {
            const body = await historyRequestClient.request(symbol, range, { signal: controller.signal });
            if (body.data && 'prices' in body.data) {
              data[symbol] = body.data.prices.map((price) => ({ date: price.date, close: price.close }));
            } else missing += 1;
          } catch {
            missing += 1;
          }
        }));
        if (!active) return;
      }
      if (!active) return;
      setFailed(missing === symbols.length);
      setCloses({ range, data });
    })();
    return () => { active = false; controller.abort(); };
    // `symbolKey` stands for `symbols`, which is re-derived each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, showBalances, symbolKey]);

  const history = useMemo(() => {
    if (!closes) return null;
    const dates = [...new Set(Object.values(closes.data).flatMap((list) => list.map((item) => item.date)))].sort();
    return buildValueHistory({ ledgers, closes: closes.data, dates });
  }, [closes, ledgers]);

  if (symbols.length === 0) return null;

  const points = history?.points ?? [];
  const valued = points.filter((point): point is ValueHistoryPoint & { value: number } => point.value !== null);
  const loading = !closes || closes.range !== range;

  const values = valued.map((point) => point.value);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const span = max - min || Math.max(1, Math.abs(max) * 0.05);
  const x = (index: number) => PAD.left + (points.length <= 1 ? 0 : index / (points.length - 1)) * (WIDTH - PAD.left - PAD.right);
  const y = (value: number) => PAD.top + (1 - (value - (min - span * 0.08)) / (span * 1.16)) * (HEIGHT - PAD.top - PAD.bottom);

  // Gaps break the line instead of being drawn through.
  let path = '';
  points.forEach((point, index) => {
    if (point.value === null) return;
    const previous = points[index - 1];
    path += `${!previous || previous.value === null ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`;
  });

  const first = valued[0];
  const last = valued.at(-1);
  const investedChange = first && last
    ? points.find((point) => point.date === last.date)!.invested - points.find((point) => point.date === first.date)!.invested
    : null;
  // What the investments did. Money put in or taken out moves the line, but it is not growth.
  const growth = first && last && investedChange !== null ? last.value - first.value - investedChange : null;
  const active = hover === null ? null : points[hover];

  function pointer(event: ReactPointerEvent<SVGSVGElement>) {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box || points.length === 0) return;
    const ratio = ((event.clientX - box.left) / box.width * WIDTH - PAD.left) / (WIDTH - PAD.left - PAD.right);
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(ratio * (points.length - 1)))));
  }

  return <section className="panel min-w-0 p-4" data-testid="portfolio-value-history">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className="flex items-center gap-1.5 text-sm font-bold text-[var(--text)]">
          <LineChart aria-hidden="true" size={16} className="text-[var(--accent)]" /> มูลค่าพอร์ตย้อนหลัง
        </h2>
        {showBalances && growth !== null && <p className="mt-0.5 text-xs text-[var(--text-muted)]">
          กำไร/ขาดทุนช่วงนี้ <span className="figure font-semibold text-[var(--text-secondary)]">{signed(growth)}</span>
          {investedChange !== null && investedChange !== 0 && <> · เงินเติม/ถอน <span className="figure">{signed(investedChange)}</span> ไม่นับเป็นกำไร</>}
        </p>}
      </div>
      <div className="flex items-center gap-1" role="group" aria-label="ช่วงเวลา">
        {RANGES.map((item) => <button
          key={item.key}
          type="button"
          aria-pressed={range === item.key}
          onClick={() => { setRange(item.key); setHover(null); }}
          className={`min-h-9 rounded-full px-3 text-xs font-semibold transition-colors ${range === item.key
            ? 'bg-[var(--accent-soft)] text-[var(--text)]'
            : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}
        >{item.label}</button>)}
      </div>
    </div>

    {!showBalances
      ? <p className="mt-4 text-sm text-[var(--text-muted)]">ซ่อนยอดเงินอยู่ กดรูปตาเพื่อดูกราฟ</p>
      : failed
        ? <p className="mt-4 text-sm text-[var(--text-muted)]">ยังโหลดราคาย้อนหลังไม่ได้ ลองใหม่อีกครั้งภายหลัง</p>
        : <>
          <div className={`relative mt-3 transition-opacity ${loading ? 'opacity-50' : ''}`}>
            {valued.length < 2
              ? <p className="flex h-[180px] items-center justify-center text-sm text-[var(--text-muted)]">
                {loading ? 'กำลังคำนวณ…' : 'ยังมีข้อมูลไม่พอสำหรับช่วงนี้'}
              </p>
              : <svg
                ref={svgRef}
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                className="h-[180px] w-full touch-pan-y"
                preserveAspectRatio="none"
                role="img"
                aria-label={`มูลค่าพอร์ตย้อนหลัง ${first ? shortDate(first.date) : ''} ถึง ${last ? shortDate(last.date) : ''} จาก ${money(first?.value ?? null)} เป็น ${money(last?.value ?? null)}`}
                onPointerMove={pointer}
                onPointerDown={pointer}
                onPointerLeave={() => setHover(null)}
              >
                <line x1={PAD.left} x2={WIDTH - PAD.right} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                <path d={`${path}L${x(points.length - 1)},${HEIGHT - PAD.bottom}L${x(points.findIndex((point) => point.value !== null))},${HEIGHT - PAD.bottom}Z`} fill="var(--accent)" opacity="0.1" />
                <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                {active && active.value !== null && <>
                  <line x1={x(hover!)} x2={x(hover!)} y1={PAD.top} y2={HEIGHT - PAD.bottom} stroke="var(--text-muted)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                  <circle cx={x(hover!)} cy={y(active.value)} r="4" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                </>}
                <text x={PAD.left} y={HEIGHT - 6} fontSize="11" fill="var(--text-muted)">{first ? shortDate(first.date) : ''}</text>
                <text x={WIDTH - PAD.right} y={HEIGHT - 6} fontSize="11" fill="var(--text-muted)" textAnchor="end">{last ? shortDate(last.date) : ''}</text>
              </svg>}
            {active && <div
              className="pointer-events-none absolute top-0 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs shadow-[var(--shadow)]"
              style={{ left: `${Math.min(70, Math.max(0, (x(hover!) / WIDTH) * 100 - 15))}%` }}
              role="status"
            >
              <p className="figure font-bold text-[var(--text)]">{money(active.value)}</p>
              <p className="text-[var(--text-muted)]">{shortDate(active.date)} · ทุนสุทธิ {money(active.invested)}</p>
            </div>}
          </div>
          {history?.optionsAtCost && <p className="mt-2 text-[11px] text-[var(--text-muted)]">ออปชันที่เปิดอยู่คิดที่ราคาทุน เพราะไม่มีราคาย้อนหลังของสัญญา</p>}
          {valued.length >= 2 && <button
            type="button"
            onClick={() => setTableOpen((current) => !current)}
            aria-expanded={tableOpen}
            className="mt-2 inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text)]"
          ><Table2 aria-hidden="true" size={14} /> {tableOpen ? 'ซ่อนตาราง' : 'ดูเป็นตาราง'}</button>}
          {tableOpen && <div className="mt-2 max-h-56 overflow-y-auto rounded-[var(--radius-control)] border border-[var(--border)]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-[var(--surface-elevated)] text-[var(--text-muted)]">
                <tr><th className="px-3 py-2 text-left font-semibold">วันที่</th><th className="px-3 py-2 text-right font-semibold">มูลค่า</th><th className="px-3 py-2 text-right font-semibold">ทุนสุทธิ</th></tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {[...points].reverse().map((point) => <tr key={point.date}>
                  <td className="px-3 py-1.5 text-[var(--text-secondary)]">{shortDate(point.date)}</td>
                  <td className="figure px-3 py-1.5 text-right text-[var(--text)]">{money(point.value)}</td>
                  <td className="figure px-3 py-1.5 text-right text-[var(--text-muted)]">{money(point.invested)}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
        </>}
  </section>;
}

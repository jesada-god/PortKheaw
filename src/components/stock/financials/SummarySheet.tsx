'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { barShapes, earningsPriceText, marginStory, positionStory } from '@/src/lib/financials/overview';
import {
  NO_DATA, companyValue, formatAmount, formatPerShare, periodName, priceToEarnings, priceToSales,
} from '@/src/lib/financials/presentation';
import type { CompanyFinancials, StatementPeriod } from '@/src/lib/financials/types';
import { cn } from '@/src/utils/cn';
import { usePriceDisplay } from '../price-display';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const MINI_HEIGHT = 44;

function MiniBars({ bars, width, gap }: {
  bars: Array<{ value: number | null; color: string; opacity?: number }>; width: number; gap: number;
}) {
  const shapes = barShapes(bars.map((bar) => bar.value), MINI_HEIGHT);
  return (
    <svg aria-hidden="true" width={48} height={MINI_HEIGHT} viewBox={`0 0 48 ${MINI_HEIGHT}`} className="shrink-0">
      {shapes.map((shape, index) => shape && (
        <rect
          key={index}
          x={(48 - bars.length * width - (bars.length - 1) * gap) / 2 + index * (width + gap)}
          y={shape.top}
          width={width}
          height={shape.height}
          rx={Math.min(4, shape.height / 2)}
          style={{ fill: bars[index].color, opacity: bars[index].opacity }}
        />
      ))}
    </svg>
  );
}

function Row({ label, text, aside, visual, open, onToggle, children }: {
  label: string; text: string; aside?: string; visual?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  const panelId = useId();
  return (
    <div className="border-t border-[var(--border)] first:border-t-0">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className={cn('flex min-h-[92px] w-full items-center gap-3.5 rounded-[10px] text-left', FOCUS)}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-[var(--text-muted)]">{label}</span>{' '}
            <span className="block text-[19px] font-semibold leading-[1.4] text-[var(--text)]">
              {text}{aside && <span className="text-[15px] font-normal text-[var(--text-secondary)]"> {aside}</span>}
            </span>
          </span>
          {visual}
          <ChevronDown aria-hidden="true" size={20} className={cn('shrink-0 text-[var(--text-muted)] transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
      </h3>
      <div id={panelId} hidden={!open} className="pb-5 text-[15px] leading-6">{open && children}</div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 py-1">
      <dt className="text-[var(--text-secondary)]">{label}</dt>
      <dd className={cn('tabular-nums', value === NO_DATA ? 'text-[var(--text-muted)]' : 'font-semibold text-[var(--text)]')}>{value}</dd>
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) =>
  <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">{children}</p>;

/** Three answers; the figures behind each open under it, one at a time. */
export function SummaryRows({ data, history, price, priceCurrency, marketCapitalization }: {
  data: CompanyFinancials;
  history: StatementPeriod[];
  price: number | null;
  priceCurrency: string | null;
  marketCapitalization: number | null;
}) {
  const [open, setOpen] = useState<'margin' | 'position' | 'price' | null>(null);
  const [explaining, setExplaining] = useState(false);
  const toggle = (row: typeof open) => () => setOpen((held) => held === row ? null : row);
  const { currency, ttm } = data;
  const latest = history.at(-1)!;

  const margin = marginStory(history);
  const marginColor = margin.falling ? 'var(--caution)' : 'var(--accent)';
  const position = positionStory(latest);
  const widest = Math.max(position.funds ?? 0, position.debt ?? 0);

  const pe = priceToEarnings(data, price, priceCurrency);
  const value = companyValue(data, marketCapitalization, price, priceCurrency);
  const ps = priceToSales(data, value);
  // A market value follows the page's USD/THB switch; the accounts never do.
  const display = usePriceDisplay(priceCurrency);
  const converted = value !== null && value.currency === priceCurrency?.toUpperCase();

  return (
    <>
      <Row
        label="อัตรากำไร"
        text={margin.text}
        open={open === 'margin'}
        onToggle={toggle('margin')}
        visual={<MiniBars width={12} gap={6} bars={margin.recent.map((item, index) => ({
          value: item.margin, color: marginColor, opacity: [0.45, 0.7, 1].slice(-margin.recent.length)[index],
        }))} />}
      >
        <dl>
          {margin.recent.map(({ period, margin: percent }) => (
            <Line
              key={period.periodEnd}
              label={`${periodName(period)}${period === latest ? ' (ล่าสุด)' : ''}`}
              value={percent === null ? NO_DATA : `${percent.toFixed(1)}%`}
            />
          ))}
        </dl>
      </Row>

      <Row
        label="ฐานะการเงิน"
        text={position.text}
        open={open === 'position'}
        onToggle={toggle('position')}
        visual={<MiniBars width={16} gap={6} bars={[
          { value: position.funds, color: 'var(--accent)' },
          { value: position.debt, color: 'var(--text-muted)' },
        ]} />}
      >
        <div className="space-y-3">
          {([
            [position.cashOnly ? 'เงินสด' : 'เงินสดและเงินลงทุนระยะสั้น', position.funds, 'var(--accent)'],
            ['หนี้เงินกู้และหุ้นกู้', position.debt, 'var(--text-muted)'],
          ] as const).map(([label, amount, color]) => (
            <div key={label}>
              <dl><Line label={label} value={formatAmount(amount, currency)} /></dl>
              {amount !== null && amount > 0 && (
                <div aria-hidden="true" className="mt-1 h-3.5 min-w-1 rounded-full" style={{ width: `${amount / widest * 100}%`, background: color }} />
              )}
            </div>
          ))}
        </div>
        {position.cashOnly && <Note>งบงวดนี้ไม่มีข้อมูลเงินลงทุนระยะสั้น จึงใช้เงินสดอย่างเดียว</Note>}
        <dl className="mt-3">
          <Line label="กระแสเงินสดอิสระ 12 เดือน" value={formatAmount(ttm?.freeCashFlow, currency)} />
          <Line label="หนี้สินรวมทุกประเภท" value={formatAmount(latest.values.totalLiabilities, currency)} />
        </dl>
        <Note>กระแสเงินสดอิสระ คือเงินสดจากการดำเนินงาน ลบเงินลงทุนในทรัพย์สิน</Note>
      </Row>

      <Row
        label="ราคาหุ้นเทียบกำไร 1 ปี"
        text={earningsPriceText(pe)}
        aside={pe.kind === 'ratio' ? '(P/E)' : undefined}
        open={open === 'price'}
        onToggle={toggle('price')}
      >
        {pe.kind === 'unavailable' && <p className="mb-2 text-[var(--text-secondary)]">{pe.reason}</p>}
        <dl>
          <Line label="ราคาเทียบยอดขาย (P/S)" value={ps === null ? NO_DATA : `${ps.toFixed(1)} เท่า`} />
          <Line label="มูลค่าบริษัท" value={converted ? formatAmount(value.value * display.scale, display.currency) : formatAmount(value?.value, value?.currency ?? null)} />
        </dl>
        {value && <Note>มูลค่าบริษัท = {value.method}{ps !== null && ' · P/S = มูลค่าบริษัท ÷ รายได้ 12 เดือนล่าสุด'}</Note>}
        {ps === null && value && value.currency !== currency && <Note>ราคาหุ้นกับงบใช้คนละสกุลเงิน จึงไม่คำนวณ P/S</Note>}
        <Note>ค่าสูงหรือต่ำต้องเทียบกับบริษัทธุรกิจเดียวกัน ไม่ได้แปลว่าแพงหรือถูกในตัวเอง</Note>
        <button type="button" onClick={() => setExplaining(true)} className={cn('mt-1 flex min-h-11 items-center rounded-[10px] font-semibold text-[var(--accent)]', FOCUS)}>
          P/E คิดยังไง
        </button>
      </Row>

      <Modal
        isOpen={explaining}
        onClose={() => setExplaining(false)}
        title="P/E คืออะไร"
        footer={(
          <button type="button" onClick={() => setExplaining(false)} className={cn('min-h-12 w-full rounded-[var(--radius-control)] bg-[var(--accent)] font-semibold text-[var(--accent-fg)]', FOCUS)}>
            เข้าใจแล้ว
          </button>
        )}
      >
        <p className="text-base leading-7 text-[var(--text-secondary)]">ราคาหุ้นตอนนี้คิดเป็นกี่เท่าของกำไรที่บริษัททำได้ใน 1 ปี</p>
        <p className={cn('mt-4 font-bold leading-tight text-[var(--text)]', pe.kind === 'ratio' ? 'text-[40px]' : 'text-xl')}>{earningsPriceText(pe)}</p>
        {pe.kind !== 'unavailable' && (
          <dl className="mt-4 divide-y divide-[var(--border)] border-t border-[var(--border)] [&>div]:py-3">
            <Line label="ราคาล่าสุด" value={formatPerShare(price, priceCurrency)} />
            <Line label="หารด้วยกำไรต่อหุ้น 12 เดือน" value={formatPerShare(ttm?.dilutedEps, currency)} />
          </dl>
        )}
        <Note>{pe.kind === 'unavailable' ? pe.reason : pe.method}</Note>
      </Modal>
    </>
  );
}

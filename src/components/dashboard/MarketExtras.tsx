'use client';

import Link from 'next/link';
import { MOVE_TEXT } from '@/src/components/market/BoardCharts';
import {
  comparisonSentence, type PortfolioComparison, type SectorEnds,
} from '@/src/lib/market-overview/extras';
import { signedPercent } from '@/src/lib/portfolio/presentation';
import type { MarketBreadth } from '@/src/lib/overview/types';
import { moveOf } from '@/src/lib/presentation/move';
import { cn } from '@/src/utils/cn';

const BODY = 'text-[length:var(--text-body)] leading-[var(--leading-thai)]';

function Percent({ value }: { value: number }) {
  return <span className={cn('whitespace-nowrap font-semibold tabular-nums', MOVE_TEXT[moveOf(value)])}>{signedPercent(value)}</span>;
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <p className={cn('flex items-baseline justify-between gap-3', BODY)}>
      <span className="min-w-0 text-[var(--text-secondary)]">{label}</span>
      <Percent value={value} />
    </p>
  );
}

function BreadthCard({ data }: { data: MarketBreadth }) {
  const count = (value: number) => value.toLocaleString('en-US');
  return (
    <div className="home-card min-w-0 p-4" data-testid="market-extra-breadth">
      <h3 className="home-caption font-semibold">วันนี้หุ้นขึ้นกี่ตัว ลงกี่ตัว</h3>
      <p className={cn('mt-1 text-[var(--text)]', BODY)}>
        ขึ้น <strong className="tabular-nums">{count(data.advancing)}</strong> ตัว
        {' · '}ลง <strong className="tabular-nums">{count(data.declining)}</strong> ตัว
      </p>
      <span aria-hidden="true" className="mt-2 flex h-1.5 gap-0.5">
        <span className="rounded-l-full bg-[var(--positive)]" style={{ flexGrow: data.advancing }} />
        <span className="bg-[var(--flat)]" style={{ flexGrow: data.unchanged }} />
        <span className="rounded-r-full bg-[var(--negative)]" style={{ flexGrow: data.declining }} />
      </span>
      <p className="mt-2 home-caption">
        ราคาไม่เปลี่ยน {count(data.unchanged)} ตัว · นับจากหุ้นสหรัฐฯ {count(data.validCount)} ตัวที่มีข้อมูลครบ
      </p>
    </div>
  );
}

function SectorCard({ best, worst }: SectorEnds) {
  const name = (group: SectorEnds['best']) => group.nameTh ?? group.name;
  return (
    <div className="home-card min-w-0 p-4" data-testid="market-extra-sectors">
      <h3 className="home-caption font-semibold">กลุ่มธุรกิจที่เด่นวันนี้</h3>
      <div className="mt-1 space-y-1">
        <Line label={`${best.returnPercent > 0 ? 'ขึ้นมากสุด' : 'ลงน้อยสุด'}: ${name(best)}`} value={best.returnPercent} />
        <Line label={`${worst.returnPercent < 0 ? 'ลงมากสุด' : 'ขึ้นน้อยสุด'}: ${name(worst)}`} value={worst.returnPercent} />
      </div>
      <Link href="/tools" className="mt-1 inline-flex min-h-11 items-center text-[length:var(--text-caption)] font-semibold text-[var(--text-secondary)] hover:text-[var(--text)]">
        ดูทุกกลุ่ม
      </Link>
    </div>
  );
}

function ComparisonCard({ data }: { data: PortfolioComparison }) {
  return (
    <div className="home-card min-w-0 p-4" data-testid="market-extra-portfolio">
      <h3 className="home-caption font-semibold">พอร์ตของคุณเทียบกับ S&P 500</h3>
      <div className="mt-1 space-y-1">
        <Line label="พอร์ตของคุณ" value={data.portfolioPercent} />
        <Line label="S&P 500" value={data.indexPercent} />
      </div>
      <p className="mt-2 home-caption">
        {comparisonSentence(data)} · เทียบวันซื้อขายเดียวกัน พอร์ตนับรวมเงินสด
      </p>
    </div>
  );
}

/** Draws only what is there; with nothing to say it takes no space. */
export function MarketExtras({ breadth, sectors, comparison }: {
  breadth: MarketBreadth | null;
  sectors: SectorEnds | null;
  comparison: PortfolioComparison | null;
}) {
  if (!breadth && !sectors && !comparison) return null;
  return (
    <div className="mt-4 grid min-w-0 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]" data-testid="market-extras">
      {breadth && <BreadthCard data={breadth} />}
      {sectors && <SectorCard {...sectors} />}
      {comparison && <ComparisonCard data={comparison} />}
    </div>
  );
}

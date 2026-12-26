'use client';

import { useState } from 'react';
import { RangeSlider, Segmented } from '@/src/components/options-simulator/SimulatorParts';
import { comparedToPrice, type FormatPrice } from '@/src/lib/valuation/presentation';
import type { Dial, Scenario } from '@/src/lib/valuation/scenario';

const percent = (value: number) => `${(value * 100).toFixed(1).replace(/\.0$/, '')}%`;
const NAME = { cash: 'จากเงินสด', profit: 'จากกำไร' } as const;

/** "What if I think otherwise": the card's own arithmetic, with the reader's numbers. */
export function TryScenario({ scenarios, price, format }: { scenarios: Scenario[]; price: number; format: FormatPrice }) {
  const [id, setId] = useState(scenarios[0]!.id);
  const scenario = scenarios.find((item) => item.id === id) ?? scenarios[0]!;
  return (
    <div className="min-w-0 space-y-5">
      {scenarios.length > 1 && (
        <Segmented label="วิธีคิด" value={scenario.id} options={scenarios.map((item) => ({ value: item.id, label: NAME[item.id] }))} onChange={setId} />
      )}
      {scenario.id === 'cash' ? (
        <Dials
          key="cash" price={price} format={format} value={scenario.value}
          first={{ label: 'รายได้โตปีละ', dial: scenario.growth, text: percent }}
          second={{ label: 'เงินสดที่เหลือจากยอดขาย', dial: scenario.margin, text: percent }}
          note={scenario.flatYears > 0 ? `โตเท่านี้ ${scenario.flatYears} ปี แล้วค่อยๆ ช้าลงจนครบ 10 ปี` : 'โตเท่านี้ปีแรก แล้วค่อยๆ ช้าลงจนครบ 10 ปี'}
          preset={scenario.implied === null ? null : { label: 'เท่าที่ราคานี้คาดไว้', first: scenario.implied }}
        />
      ) : (
        <Dials
          key="profit" price={price} format={format} value={scenario.value}
          first={{ label: 'กำไรต่อหุ้น', dial: scenario.eps, text: format }}
          second={{ label: 'ราคากี่เท่าของกำไร', dial: scenario.multiple, text: (value) => `${value.toFixed(1)} เท่า` }}
          note={null}
          preset={scenario.analysts === null ? null : { label: 'ใช้กำไรที่นักวิเคราะห์คาด', first: scenario.analysts }}
        />
      )}
      <p className="text-[13px] leading-5 text-[var(--text-muted)]">ใช้ลองคิดเท่านั้น ไม่เปลี่ยนตัวเลขบนการ์ด และวิธีนี้เป็นแค่หนึ่งในหลายวิธีที่การ์ดใช้</p>
    </div>
  );
}

interface Control { label: string; dial: Dial; text: (value: number) => string }

function Dials({ first, second, note, preset, value, price, format }: {
  first: Control; second: Control; note: string | null; preset: { label: string; first: number } | null;
  value: (first: number, second: number) => number | null; price: number; format: FormatPrice;
}) {
  const [one, setOne] = useState(first.dial.start);
  const [two, setTwo] = useState(second.dial.start);
  const result = value(one, two);
  const gap = result === null ? null : comparedToPrice(result, price);
  const reset = () => { setOne(first.dial.start); setTwo(second.dial.start); };
  return (
    <>
      <div aria-live="polite">
        <p className="text-sm text-[var(--text-muted)]">มูลค่าตามที่คุณปรับ</p>
        <p data-testid="scenario-value" className="mt-1 break-words text-[28px] font-semibold leading-[1.4] tabular-nums text-[var(--text)]">{result === null ? 'คำนวณไม่ได้ด้วยค่าชุดนี้' : format(result)}</p>
        {gap && <p className="text-sm font-semibold text-[var(--text-secondary)]">{gap}</p>}
      </div>
      <Slider {...first} value={one} onChange={setOne} />
      {note && <p className="!mt-1 text-[13px] leading-5 text-[var(--text-muted)]">{note}</p>}
      <Slider {...second} value={two} onChange={setTwo} />
      <div className="flex flex-wrap gap-2">
        <Preset label="ค่าของเรา" onClick={reset} />
        {preset && <Preset label={preset.label} onClick={() => { setOne(preset.first); setTwo(second.dial.start); }} />}
      </div>
    </>
  );
}

/** Whole steps on the control, so no step is lost to binary fractions. */
function Slider({ label, dial, text, value, onChange }: Control & { value: number; onChange: (value: number) => void }) {
  const step = (amount: number) => Math.round(amount / dial.step);
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="min-w-0 text-[var(--text)]">{label}</span>
        <span className="shrink-0 font-semibold tabular-nums text-[var(--text)]">{text(value)}</span>
      </div>
      <RangeSlider label={label} valueText={text(value)} min={step(dial.min)} max={step(dial.max)} value={step(value)} onChange={(steps) => onChange(Number((steps * dial.step).toFixed(6)))} />
    </div>
  );
}

function Preset({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="press min-h-11 rounded-[var(--radius-control)] bg-[var(--surface-elevated)] px-4 text-sm font-semibold text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">{label}</button>;
}

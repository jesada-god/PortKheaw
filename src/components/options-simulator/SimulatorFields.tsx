'use client';

/**
 * The simulator's form fields. Drafts are kept as text while the reader types
 * and only a valid number is handed to the workspace.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Input } from '@/src/components/ui/Input';
import type { OptionLeg } from '@/src/lib/options-simulator/types';
import { formatPremiumDigits, formatTimestamp, normalizePercentDraft, parseFiniteDraft, parsePercentDraft, parsePremiumPaste, premiumDigitsFromValue, premiumFromDigitString } from './simulator-ux';

const label = 'mb-1 block text-xs font-medium text-[var(--text-secondary)]';
export const select = 'h-11 w-full min-w-0 max-w-full truncate rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--input-bg)] px-3 text-sm text-[var(--text)]';

function Helper({ children, id }: { children?: string; id?: string }) { return children ? <p id={id} className="mt-1 text-xs leading-snug text-[var(--text-muted)]">{children}</p> : null; }
// A field's helper is a subtitle needed to fill the field in, so it stays visible; only metric explanations are disclosed.
export function FieldLabel({ title, helper, htmlFor }: { title: string; helper?: string; htmlFor?: string }) { return <><label htmlFor={htmlFor} className={label}>{title}</label>{helper && <Helper id={htmlFor ? `${htmlFor}-helper` : undefined}>{helper}</Helper>}</>; }
type NumericProps = { title: string; value: number; step?: string; helper?: string; suffix?: string; placeholder?: string; min?: number; max?: number; validationPath?: string; onChange: (value: number) => void };
type ValidatedNumericProps = NumericProps & { integer?: boolean; externalError?: string };
export function Numeric({ title, value, step = 'any', helper, suffix, placeholder, min, max, integer = false, externalError, validationPath, onChange }: ValidatedNumericProps) {
  const id = useId();
  const focused = useRef(false);
  const [draft, setDraft] = useState(() => Number.isFinite(value) ? String(value) : '');
  const [draftError, setDraftError] = useState<string | null>(null);
  useEffect(() => { if (!focused.current) setDraft(Number.isFinite(value) ? String(value) : ''); }, [value]);
  const commit = () => {
    focused.current = false;
    const parsed = parseFiniteDraft(draft);
    if (parsed === null || (integer && !Number.isInteger(parsed)) || (min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
      setDraftError(`${title} มีค่าไม่ถูกต้อง`);
      setDraft(Number.isFinite(value) ? String(value) : '');
      return;
    }
    setDraftError(null); onChange(parsed); setDraft(String(parsed));
  };
  const error = draftError ?? externalError;
  return <div><FieldLabel htmlFor={id} title={title} helper={helper} /><div className="relative"><Input id={id} aria-describedby={helper ? `${id}-helper` : undefined} aria-invalid={Boolean(error)} className={suffix ? 'pr-10' : undefined} type="text" inputMode="decimal" placeholder={placeholder} value={draft} onFocus={(event) => { focused.current = true; if (value === 0) event.currentTarget.select(); }} onChange={(event) => { setDraft(event.target.value); setDraftError(null); }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} data-step={step} data-validation-path={validationPath} />{suffix && <span className="pointer-events-none absolute right-3 top-3 text-xs text-[var(--text-muted)]">{suffix}</span>}</div>{error && <p role="alert" className="mt-1 text-xs text-[var(--negative)]">{error}</p>}</div>;
}

export function PremiumInput({ value, helper, externalError, validationPath, onChange }: { value: number; helper: string; externalError?: string; validationPath?: string; onChange: (value: number) => void }) {
  const id = useId();
  const focused = useRef(false);
  const [digits, setDigits] = useState(() => premiumDigitsFromValue(value));
  const [draftError, setDraftError] = useState<string | null>(null);
  useEffect(() => { if (!focused.current) setDigits(premiumDigitsFromValue(value)); }, [value]);
  const commitDigits = (next: string) => {
    const normalized = next.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    setDigits(normalized);
    onChange(premiumFromDigitString(normalized) ?? 0);
  };
  const error = draftError ?? externalError;
  return <div><FieldLabel htmlFor={id} title="ราคาสัญญาต่อหุ้น (Premium)" helper={helper} /><div className="relative"><span className="pointer-events-none absolute left-3 top-3 text-sm text-[var(--text-secondary)]">$</span><Input id={id} className="pl-8" type="text" inputMode="decimal" placeholder="เช่น 1.40" value={formatPremiumDigits(digits)} aria-invalid={Boolean(error)} data-validation-path={validationPath} onFocus={() => { focused.current = true; }} onChange={(event) => { commitDigits(event.target.value); setDraftError(null); }} onPaste={(event) => { event.preventDefault(); const parsed = parsePremiumPaste(event.clipboardData.getData('text')); if (parsed === null) { setDraftError('Premium ต้องเป็นจำนวนเงินที่ไม่ติดลบ'); return; } setDraftError(null); commitDigits(premiumDigitsFromValue(parsed)); }} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && ['a', 'c', 'v', 'x'].includes(event.key.toLowerCase())) return; if (/^\d$/.test(event.key)) { event.preventDefault(); commitDigits(`${digits}${event.key}`); } else if (event.key === 'Backspace') { event.preventDefault(); commitDigits(digits.slice(0, -1)); } else if (event.key === 'Delete') { event.preventDefault(); commitDigits(''); } else if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={() => { focused.current = false; if (digits && premiumFromDigitString(digits) === null) setDraftError('Premium ต้องเป็นจำนวนเงินที่ไม่ติดลบ'); }} /></div>{error && <p role="alert" className="mt-1 text-xs text-[var(--negative)]">{error}</p>}</div>;
}

export function PercentInput({ title, value, helper, placeholder, externalError, validationPath, onChange }: { title: string; value: number; helper: string; placeholder: string; externalError?: string; validationPath?: string; onChange: (value: number) => void }) {
  const id = useId();
  const focused = useRef(false);
  const [draft, setDraft] = useState(() => value > 0 && Number.isFinite(value) ? value.toFixed(2) : '');
  const [draftError, setDraftError] = useState<string | null>(null);
  useEffect(() => { if (!focused.current) setDraft(value > 0 && Number.isFinite(value) ? value.toFixed(2) : ''); }, [value]);
  const commit = () => {
    focused.current = false;
    const parsed = parsePercentDraft(draft);
    if (parsed === null || parsed <= 0) { setDraftError('IV ต้องมากกว่า 0'); return; }
    setDraftError(null); onChange(parsed); setDraft(parsed.toFixed(2));
  };
  const error = draftError ?? externalError;
  return <div><FieldLabel htmlFor={id} title={title} helper={helper} /><div className="relative"><Input id={id} className="pr-8" type="text" inputMode="decimal" placeholder={placeholder} value={draft} aria-invalid={Boolean(error)} data-validation-path={validationPath} onFocus={() => { focused.current = true; }} onChange={(event) => { const normalized = normalizePercentDraft(event.target.value); if (normalized === null) return; setDraft(normalized); setDraftError(null); const parsed = parsePercentDraft(normalized); onChange(parsed !== null && parsed > 0 ? parsed : 0); }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} /><span className="pointer-events-none absolute right-3 top-3 text-xs text-[var(--text-muted)]">%</span></div>{error && <p role="alert" className="mt-1 text-xs text-[var(--negative)]">{error}</p>}</div>;
}

export function GreekInput({ title, invalidMessage, value, fallbackValue, source, timestamp, helper, placeholder, min, max, externalError, validationPath, onChange }: { title: string; invalidMessage: string; value: number | null; fallbackValue: number | null; source: OptionLeg['deltaSource']; timestamp?: string | null; helper: string; placeholder: string; min?: number; max?: number; externalError?: string; validationPath?: string; onChange: (value: number | null) => void }) {
  const id = useId();
  const focused = useRef(false);
  const shownValue = value ?? fallbackValue;
  const [draft, setDraft] = useState(() => shownValue === null ? '' : String(shownValue));
  const [draftError, setDraftError] = useState<string | null>(null);
  useEffect(() => { if (!focused.current) setDraft(shownValue === null ? '' : String(shownValue)); }, [shownValue]);
  const commit = () => {
    focused.current = false;
    if (!draft.trim()) { setDraftError(null); onChange(null); setDraft(fallbackValue === null ? '' : String(fallbackValue)); return; }
    const parsed = parseFiniteDraft(draft);
    if (parsed === null || (min !== undefined && parsed < min) || (max !== undefined && parsed > max)) { setDraftError(invalidMessage); return; }
    setDraftError(null); onChange(parsed); setDraft(String(parsed));
  };
  const labelText = source === 'provider' ? 'ข้อมูลจากผู้ให้บริการ' : source === 'manual' ? 'คุณกรอกเอง' : 'ระบบประเมินให้';
  const error = draftError ?? externalError;
  return <div><div className="flex items-start justify-between gap-2"><div className="min-w-0"><FieldLabel htmlFor={id} title={title} helper={helper} /></div>{source === 'manual' && <button type="button" className="min-h-0 shrink-0 text-xs text-[var(--accent)]" onClick={() => onChange(null)}>ใช้ค่าระบบ</button>}</div><Input id={id} type="text" inputMode="decimal" placeholder={placeholder} value={draft} aria-invalid={Boolean(error)} data-validation-path={validationPath} onFocus={(event) => { focused.current = true; event.currentTarget.select(); }} onChange={(event) => { setDraft(event.target.value); setDraftError(null); }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} /><p className={`mt-1 text-xs ${source === 'manual' ? 'text-[var(--warning)]' : source === 'provider' ? 'text-[var(--positive)]' : 'text-[var(--text-secondary)]'}`}>{labelText}{source === 'provider' && timestamp ? ` · ${formatTimestamp(timestamp)}` : ''}</p>{error && <p role="alert" className="mt-1 text-xs text-[var(--negative)]">{error}</p>}</div>;
}
export function Field({ title, value, helper, placeholder, onChange }: { title: string; value: string; helper?: string; placeholder?: string; onChange: (value: string) => void }) { const id = useId(); return <div><FieldLabel htmlFor={id} title={title} helper={helper} /><Input id={id} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} /></div>; }
export function Choice({ title, value, options, optionLabels = {}, helper, validationPath, onChange }: { title: string; value: string; options: string[]; optionLabels?: Record<string, string>; helper?: string; validationPath?: string; onChange: (value: string) => void }) { const id = useId(); return <div><FieldLabel htmlFor={id} title={title} helper={helper} /><select id={id} className={select} value={value} data-validation-path={validationPath} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option} value={option}>{optionLabels[option] ?? option}</option>)}</select></div>; }

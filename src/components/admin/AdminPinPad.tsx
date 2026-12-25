'use client';

import { useEffect, useRef, useState } from 'react';
import { Delete } from 'lucide-react';

const LENGTH = 6;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const KEY_CLASS = 'flex h-16 items-center justify-center rounded-full bg-[var(--surface-hover)] text-2xl font-medium text-[var(--text)] motion-safe:transition-colors hover:bg-[var(--accent-soft)] active:bg-[var(--accent-soft)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

/**
 * A phone-style keypad. The sixth digit submits; a hardware keyboard works too.
 * It holds the digits only until then, and clears itself after every attempt.
 */
export function AdminPinPad({ title, busy, onComplete }: {
  title: string;
  busy: boolean;
  onComplete: (pin: string) => void;
}) {
  const [pin, setPin] = useState('');
  const typed = useRef('');

  const change = (next: string) => {
    if (busy) return;
    typed.current = next.length === LENGTH ? '' : next;
    setPin(typed.current);
    if (next.length === LENGTH) onComplete(next);
  };
  const press = (digit: string) => change(typed.current + digit);
  const erase = () => change(typed.current.slice(0, -1));

  const keyboard = useRef({ press, erase });
  useEffect(() => { keyboard.current = { press, erase }; });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target instanceof HTMLInputElement) return;
      if (/^\d$/.test(event.key)) keyboard.current.press(event.key);
      else if (event.key === 'Backspace') keyboard.current.erase();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div role="group" aria-label={title} className="mx-auto w-full max-w-64 space-y-6 py-2">
      <p className="text-center font-medium text-[var(--text)]">{title}</p>
      <div role="status" aria-label={`กรอกแล้ว ${pin.length} จาก ${LENGTH} หลัก`} className="flex justify-center gap-4">
        {Array.from({ length: LENGTH }, (_, index) => (
          <span
            key={index}
            className={`size-3.5 rounded-full border-2 border-[var(--accent)] ${busy ? 'motion-safe:animate-pulse' : ''} ${busy || index < pin.length ? 'bg-[var(--accent)]' : ''}`}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {KEYS.map((digit) => (
          <button key={digit} type="button" disabled={busy} className={KEY_CLASS} onClick={() => press(digit)}>{digit}</button>
        ))}
        <span />
        <button type="button" disabled={busy} className={KEY_CLASS} onClick={() => press('0')}>0</button>
        <button type="button" disabled={busy} className={KEY_CLASS} onClick={erase} aria-label="ลบ">
          <Delete aria-hidden="true" size={24} />
        </button>
      </div>
    </div>
  );
}

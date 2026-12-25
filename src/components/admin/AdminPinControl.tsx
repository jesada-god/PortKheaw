'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Smartphone } from 'lucide-react';
import {
  removeAdminPinAction, setAdminPinAction, unlockWithPinAction, type AdminPinResult,
} from '@/app/admin/security/pin-actions';
import { Button } from '@/src/components/ui/Button';
import { AdminPinPad } from './AdminPinPad';

const CARD = 'min-w-0 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow)]';
const FAILED: AdminPinResult = { ok: false, message: 'เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' };

const Problem = ({ children }: { children: string }) => (
  <p role="alert" className="text-center text-sm text-[var(--negative)]">{children}</p>
);

/** The lock screen: shown instead of the app form while the PIN can be used. */
export function AdminPinUnlock({ returnTo, onUseApp }: { returnTo: string; onUseApp: (message?: string) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const unlock = async (pin: string) => {
    setBusy(true);
    setProblem(null);
    const result = await unlockWithPinAction(pin).catch(() => FAILED);
    // Stays busy on success: the page is about to be replaced.
    if (result.ok) return router.replace(returnTo);
    setBusy(false);
    if (result.useApp) onUseApp(result.message);
    else setProblem(result.message);
  };

  return (
    <section className={CARD}>
      <AdminPinPad title="ใส่รหัสเข้าเร็ว 6 หลัก" busy={busy} onComplete={(pin) => void unlock(pin)} />
      {problem ? <Problem>{problem}</Problem> : null}
      <div className="text-center">
        <Button variant="ghost" disabled={busy} onClick={() => onUseApp()}>ใช้รหัสจากแอปแทน</Button>
      </div>
    </section>
  );
}

/** Sets, changes or removes this device's PIN. */
export function AdminPinSettings({ hasPin, canChange }: {
  hasPin: boolean;
  /** Whether the app was used recently enough. The action checks again. */
  canChange: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState<'idle' | 'enter' | 'repeat'>('idle');
  const [first, setFirst] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const start = () => { setStep('enter'); setFirst(''); setProblem(null); setSaved(false); };

  const run = async (action: () => Promise<AdminPinResult>, after: () => void) => {
    setBusy(true);
    const result = await action().catch(() => FAILED);
    setBusy(false);
    setFirst('');
    if (result.ok) {
      setStep('idle');
      after();
      router.refresh();
    } else {
      setProblem(result.message);
      setStep((current) => (current === 'idle' ? 'idle' : 'enter'));
    }
  };

  const complete = (pin: string) => {
    setProblem(null);
    if (step === 'enter') {
      setFirst(pin);
      setStep('repeat');
    } else if (pin !== first) {
      setFirst('');
      setStep('enter');
      setProblem('รหัสสองครั้งไม่ตรงกัน กรุณาตั้งใหม่');
    } else {
      void run(() => setAdminPinAction(pin), () => setSaved(true));
    }
  };

  return (
    <section className={CARD}>
      <h2 className="flex items-center gap-2 font-medium text-[var(--text)]">
        <Smartphone aria-hidden="true" size={18} />
        รหัสเข้าเร็ว 6 หลัก
      </h2>
      <p className="text-sm text-[var(--text-muted)]">
        ใช้แทนแอปยืนยันตัวตนเมื่อกลับเข้าระบบแอดมินบนเครื่องนี้ได้นาน 30 วันต่อการยืนยันด้วยแอปหนึ่งครั้ง
        หลังออกจากระบบต้องยืนยันด้วยแอปก่อนหนึ่งครั้ง
      </p>
      {saved ? <p role="status" className="text-sm text-[var(--positive)]">บันทึกรหัสเข้าเร็วแล้ว</p> : null}
      {step === 'idle' ? (
        <>
          {canChange ? null : (
            <p className="text-sm text-[var(--text)]">
              ยืนยันด้วยรหัสจากแอปด้านบนก่อน จึงจะ{hasPin ? 'เปลี่ยน' : 'ตั้ง'}รหัสได้
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy || !canChange} onClick={start}>
              {hasPin ? 'เปลี่ยนรหัส' : 'ตั้งรหัส'}
            </Button>
            {hasPin ? (
              <Button variant="ghost" disabled={busy} onClick={() => void run(removeAdminPinAction, () => setSaved(false))}>
                ลบรหัสจากเครื่องนี้
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <AdminPinPad
            key={step}
            title={step === 'enter' ? 'ตั้งรหัสใหม่ 6 หลัก' : 'ใส่รหัสเดิมอีกครั้ง'}
            busy={busy}
            onComplete={complete}
          />
          <div className="text-center">
            <Button variant="ghost" disabled={busy} onClick={() => { setStep('idle'); setProblem(null); }}>ยกเลิก</Button>
          </div>
        </>
      )}
      {problem ? <Problem>{problem}</Problem> : null}
    </section>
  );
}

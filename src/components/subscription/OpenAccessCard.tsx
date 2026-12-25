import Link from 'next/link';

const INCLUDED = [
  'พอร์ตหุ้น/ETF และพอร์ตออปชัน อย่างละไม่เกิน 10 พอร์ต',
  'Options Chain, Greeks และสัญญาณวิเคราะห์',
  'What-If, Monte Carlo และวางแผนหุ้นรายตัว',
  'กราฟเชิงลึกและธีมสีพิเศษ',
] as const;

/** Stands where the plans and prices were while every feature is free. */
export function OpenAccessCard({ authenticated }: { authenticated: boolean }) {
  return (
    <section
      data-testid="open-access-card"
      className="min-w-0 space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow)] sm:p-6"
    >
      <h2 className="text-lg font-bold text-[var(--text)]">ใช้ฟรีทุกฟีเจอร์ในช่วงเปิดตัว</h2>
      <p className="text-sm leading-6 text-[var(--text-secondary)]">
        {authenticated
          ? 'บัญชีของคุณเปิดทุกฟีเจอร์แล้ว ไม่ต้องผูกบัตรหรือเลือกแพ็กเกจ'
          : 'สมัครสมาชิกแล้วใช้ได้ทันที ไม่ต้องผูกบัตรหรือเลือกแพ็กเกจ'}
      </p>
      <ul className="list-disc space-y-1.5 pl-5 text-sm leading-6 text-[var(--text-secondary)]">
        {INCLUDED.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p className="text-xs leading-5 text-[var(--text-muted)]">
        หากจะกลับมาเก็บค่าบริการ เราจะแจ้งให้ทราบล่วงหน้า และไม่มีการเรียกเก็บเงินอัตโนมัติ
      </p>
      <Link
        href={authenticated ? '/tools' : '/auth/sign-up'}
        className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
      >
        {authenticated ? 'ไปที่เครื่องมือ' : 'สมัครฟรี'}
      </Link>
    </section>
  );
}

import Image from 'next/image';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';

/** The heading every console page starts with. */
export function OpsPage({ title, subtitle, back, actions, children }: {
  title: string;
  subtitle?: string;
  back?: { href: string; label: string };
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="ops-page">
        <div>
          {back && <Link href={back.href} prefetch={false} className="ops-back"><ChevronLeft aria-hidden="true" size={18} />{back.label}</Link>}
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

/** A read that failed. Never let it look like an empty list, a zero or a healthy switch. */
export function OpsUnread({ what }: { what: string }) {
  return <p className="ops-card ops-bad" role="alert" data-testid="ops-unread">อ่าน{what}ไม่สำเร็จ จึงยังบอกไม่ได้ว่ามีหรือไม่มี กรุณาโหลดหน้านี้ใหม่</p>;
}

export function OpsEmpty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="ops-empty"><Image src="/ops/kheaw.webp" alt="" width={92} height={91} unoptimized /><b className="text-[var(--text)]">{title}</b>{children}</div>;
}

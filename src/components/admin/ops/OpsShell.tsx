'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, use, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import {
  Activity, FlaskConical, Home, LifeBuoy, LogOut, Megaphone, MoreHorizontal, ReceiptText, ScrollText, Search, ShieldCheck, Wallet, type LucideIcon,
} from 'lucide-react';
import { ServerSlot } from '@/src/components/layout/ServerSlot';
import { useDockGesture } from '@/src/components/layout/useDockGesture';
import { useHideOnScroll } from '@/src/components/layout/useHideOnScroll';
import { isNavItemActive } from '@/src/config/navigation';
import { marketSession } from '@/src/lib/market-data/market-session';

/**
 * The console's own frame: a sidebar where there is room, a bar at the bottom
 * where there is not, and one search box that reaches every page.
 *
 * It decides nothing about who may see it. Every page beneath checks for itself.
 */

/** `null` where the number could not be read. */
export interface OpsCounts { support: number | null; refunds: number | null; billing: number | null }

interface Place { href: string; label: string; short?: string; icon: LucideIcon; group?: string; count?: keyof OpsCounts }
const PLACES: readonly Place[] = [
  { href: '/admin', label: 'ภาพรวม', icon: Home, group: 'ดูภาพรวม' },
  { href: '/admin/reliability', label: 'ความพร้อมระบบ', short: 'ระบบ', icon: Activity },
  { href: '/admin/billing', label: 'บิลลิ่ง', icon: Wallet, group: 'ลูกค้า', count: 'billing' },
  { href: '/admin/refunds', label: 'คำขอคืนเงิน', icon: ReceiptText, count: 'refunds' },
  { href: '/admin/support', label: 'เรื่องที่ผู้ใช้แจ้ง', short: 'เรื่องแจ้ง', icon: LifeBuoy, count: 'support' },
  { href: '/admin/beta', label: 'เปิดใช้แบบควบคุม', icon: FlaskConical, group: 'ปล่อยของใหม่' },
  { href: '/admin/system', label: 'สถานะและประกาศ', icon: Megaphone },
  { href: '/admin/audit', label: 'ประวัติผู้ดูแล', icon: ScrollText, group: 'ความปลอดภัย' },
  { href: '/admin/security', label: 'ความปลอดภัย', icon: ShieldCheck },
];
const IN_DOCK = ['/admin', '/admin/reliability', '/admin/support', '/admin/billing'].map((href) => PLACES.find((place) => place.href === href)!);

const isHere = (pathname: string, href: string) => href === '/admin'
  ? PLACES.every((place) => place.href === '/admin' || !isNavItemActive(pathname, place.href)) : isNavItemActive(pathname, href);

export function OpsShell({ counts, children }: { counts: Promise<OpsCounts | null>; children: ReactNode }) {
  const pathname = usePathname();
  const palette = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const open = () => { setQuery(''); if (!palette.current?.open) palette.current?.showModal(); };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setQuery(''); if (!palette.current?.open) palette.current?.showModal(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const brand = (
    <Link href="/" className="ops-brand" aria-label="PortKheaw กลับไปที่แอป" title="กลับไปที่แอป">
      <Image src="/ops/kheaw.webp" alt="" width={42} height={42} unoptimized />
      <div>Port<i>Kheaw</i><small>ศูนย์ปฏิบัติการ</small></div>
    </Link>
  );
  return (
    <div className="ops" data-testid="ops-shell">
      <div className="ops-frame">
        <aside className="ops-side">
          {brand}
          <nav aria-label="เมนูผู้ดูแล">
            {PLACES.map((place) => [
              place.group && <p key={place.group}>{place.group}</p>,
              <Link key={place.href} href={place.href} prefetch={false} aria-current={isHere(pathname, place.href) ? 'page' : undefined}>
                <place.icon aria-hidden="true" size={20} />{place.label}<Count of={place.count} counts={counts} />
              </Link>,
            ])}
          </nav>
          <div className="ops-foot"><Link href="/"><LogOut aria-hidden="true" size={20} />กลับไปที่แอป</Link></div>
        </aside>
        <div className="min-w-0">
          <div className="ops-bar">
            {brand}
            <button type="button" className="ops-find" onClick={open} aria-label="ค้นหา">
              <Search aria-hidden="true" size={18} /><span>ค้นหาบัญชี เรื่องแจ้ง หรือหน้า</span><kbd>Ctrl K</kbd>
            </button>
            <Clock />
          </div>
          <main className="ops-main"><ServerSlot>{children}</ServerSlot></main>
        </div>
      </div>
      <Dock counts={counts} onMore={open} />
      <dialog ref={palette} className="ops-dialog ops-palette" aria-label="ค้นหา" onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <Results query={query} onQuery={setQuery} close={() => palette.current?.close()} />
      </dialog>
    </div>
  );
}

/** The readers' bar, with the console's places: tap, or hold, slide and let go. */
function Dock({ counts, onMore }: { counts: Promise<OpsCounts | null>; onMore: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const hidden = useHideOnScroll();
  const [navigating, startNavigation] = useTransition();
  const activeIndex = IN_DOCK.findIndex((place) => isHere(pathname, place.href));
  const { listRef, bar, pill, onSlotClick } = useDockGesture({
    count: IN_DOCK.length + 1,
    activeIndex,
    navigating,
    onPick: (index) => {
      const place = IN_DOCK[index];
      if (!place) { onMore(); return false; }
      startNavigation(() => router.push(place.href));
    },
  });
  return (
    <nav className="dock ops-dock" aria-label="เมนูผู้ดูแล (มือถือ)" data-hidden={hidden ? '' : undefined} {...bar}>
      <span {...pill} />
      <ul ref={listRef} className="dock__list">
        {IN_DOCK.map((place, index) => (
          <li key={place.href} className="dock__slot">
            <Link
              href={place.href} prefetch={false} draggable={false} className="dock__item"
              aria-current={index === activeIndex ? 'page' : undefined} onClick={(event) => onSlotClick(event, index)}
            >
              <place.icon aria-hidden="true" />{place.short ?? place.label}<Count of={place.count} counts={counts} />
            </Link>
          </li>
        ))}
        <li className="dock__slot">
          <button type="button" className="dock__item" onClick={(event) => onSlotClick(event, IN_DOCK.length)}><MoreHorizontal aria-hidden="true" />เพิ่มเติม</button>
        </li>
      </ul>
    </nav>
  );
}

function Results({ query, onQuery, close }: { query: string; onQuery: (value: string) => void; close: () => void }) {
  const router = useRouter();
  const text = query.trim();
  const found: Array<{ href: string; label: string; icon: LucideIcon }> = [
    ...PLACES.filter((place) => place.label.includes(text)),
    ...(text ? [
      { href: `/admin/billing?q=${encodeURIComponent(text)}`, label: `ค้นหาบัญชี “${text}”`, icon: Wallet },
      { href: `/admin/support?q=${encodeURIComponent(text)}`, label: `ค้นหาเรื่องแจ้ง “${text}”`, icon: LifeBuoy },
      { href: `/admin/refunds?q=${encodeURIComponent(text)}`, label: `ค้นหาคำขอคืนเงิน “${text}”`, icon: ReceiptText },
    ] : [{ href: '/', label: 'กลับไปที่แอป', icon: LogOut }]),
  ];
  return (
    <>
      <input
        type="search" value={query} autoFocus placeholder="พิมพ์ชื่อหน้า อีเมล หรือเลขที่เรื่อง" aria-label="ค้นหาทั้งหมด"
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && found[0]) { event.preventDefault(); close(); router.push(found[0].href); } }}
      />
      <ul>{found.map((item) => <li key={item.href}><Link href={item.href} prefetch={false} onClick={close}><item.icon aria-hidden="true" size={20} />{item.label}</Link></li>)}</ul>
    </>
  );
}

function Count({ of, counts }: { of?: keyof OpsCounts; counts: Promise<OpsCounts | null> }) {
  return of ? <Suspense fallback={null}><Number of={of} counts={counts} /></Suspense> : null;
}
function Number({ of, counts }: { of: keyof OpsCounts; counts: Promise<OpsCounts | null> }) {
  const all = use(counts);
  if (!all) return null;
  const value = all[of];
  if (value === null) return <span className="ops-count" data-unread role="img" aria-label="อ่านจำนวนไม่ได้" title="อ่านจำนวนไม่ได้">?</span>;
  return value > 0 ? <span className="ops-count">{value > 99 ? '99+' : value}</span> : null;
}

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
  if (!now) return <div className="ops-clock" />;
  const session = marketSession(now);
  return (
    <div className="ops-clock ops-num">
      {new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now)}
      <small>{session === 'CLOSED' ? 'ตลาดปิด' : session === 'OPEN' ? 'ตลาดเปิด' : 'นอกเวลาตลาด'}</small>
    </div>
  );
}

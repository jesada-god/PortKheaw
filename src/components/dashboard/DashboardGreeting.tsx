'use client';

import { KheawStage } from '@/src/components/brand/KheawStage';

/**
 * THE DASHBOARD'S OPENING LINE.
 *
 * A greeting, the date, and Kheaw — nothing financial. Every number on this page
 * belongs to a section that sources it; this band states only what the clock
 * knows, so it can never disagree with the data below it.
 *
 * The clock is read in Asia/Bangkok on both the server and the client, so the
 * two renders agree except across an hour boundary; `suppressHydrationWarning`
 * covers exactly that one text node and nothing else.
 */

const TIME_ZONE = 'Asia/Bangkok';

export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'สวัสดีตอนเช้า';
  if (hour >= 12 && hour < 17) return 'สวัสดีตอนบ่าย';
  if (hour >= 17 && hour < 21) return 'สวัสดีตอนเย็น';
  return 'สวัสดี';
}

function bangkokHour(now: Date): number {
  const hour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: TIME_ZONE }).format(now);
  return Number.parseInt(hour, 10);
}

function bangkokDate(now: Date): string {
  return new Intl.DateTimeFormat('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: TIME_ZONE,
  }).format(now);
}

export function DashboardGreeting({ now = new Date() }: { now?: Date }) {
  return (
    <section
      className="panel-hero hero-glow flex min-w-0 items-center gap-4 px-4 py-4 sm:gap-6 sm:px-6 sm:py-5"
      data-testid="overview-greeting"
      aria-label="คำทักทาย"
    >
      <KheawStage pose="mark" size={84} priority className="shrink-0" />
      <div className="min-w-0">
        <p className="text-xs font-medium text-[var(--text-muted)]" suppressHydrationWarning>
          {bangkokDate(now)}
        </p>
        <h2 className="mt-0.5 text-xl font-bold leading-8 text-[var(--text)] sm:text-2xl" suppressHydrationWarning>
          {greetingFor(bangkokHour(now))}
        </h2>
        <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
          Kheaw สรุปตลาด พอร์ต และสิ่งที่เปลี่ยนไปไว้ให้ด้านล่างแล้ว
        </p>
      </div>
    </section>
  );
}

import type { OpsServiceId } from './types';

/** What each service is called, in full and where there is little room. */
export const SERVICE_LABELS: Readonly<Record<OpsServiceId, readonly [name: string, short: string]>> = {
  price: ['ราคาหุ้น', 'ราคา'], chart: ['กราฟ', 'กราฟ'], options: ['ออปชัน+ภาพตลาด', 'ออปชัน'], news: ['แหล่งข่าว', 'ข่าว'],
  gemini: ['Gemini', 'Gemini'], pay: ['การชำระเงิน', 'ชำระเงิน'], db: ['ฐานข้อมูล', 'ฐานข้อมูล'], cron: ['งานตั้งเวลา', 'ตั้งเวลา'], web: ['หน้าเว็บ', 'เว็บ'],
};

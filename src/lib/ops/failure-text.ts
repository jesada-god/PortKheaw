/** Error codes in words. Names no supplier: this file reaches the browser. */
export const FAILURE_TEXT: Readonly<Record<string, string>> = {
  timeout: 'รอคำตอบนานเกินไป',
  'rate-limited': 'ถูกจำกัดจำนวนครั้งที่เรียก',
  'provider-unauthorized': 'กุญแจใช้ไม่ได้',
  forbidden: 'บัญชีไม่มีสิทธิ์ใช้ข้อมูลนี้',
  'provider-unavailable': 'ผู้ให้บริการไม่ตอบ',
  'upstream-unavailable': 'ผู้ให้บริการไม่ตอบ',
  'invalid-provider-response': 'ผู้ให้บริการส่งข้อมูลผิดรูปแบบ',
  'provider-not-configured': 'ยังไม่ได้ตั้งค่ากุญแจ',
  circuit_open: 'พักการเรียกชั่วคราว เพราะพังติดกัน',
  no_usable_data: 'ตอบมาแต่ใช้ไม่ได้ทั้งรอบ',
  NEWS_PROVIDER_INVALID_KEY: 'กุญแจแหล่งข่าวใช้ไม่ได้',
  NEWS_PROVIDER_RATE_LIMITED: 'แหล่งข่าวจำกัดจำนวนครั้ง',
  NEWS_PROVIDER_TIMEOUT: 'แหล่งข่าวตอบช้าเกินไป',
  NEWS_PROVIDER_UPSTREAM_FAILURE: 'แหล่งข่าวไม่ตอบ',
  http_429: 'เรียกถี่เกินที่ให้ใช้',
  http_401: 'กุญแจใช้ไม่ได้',
  http_403: 'กุญแจไม่มีสิทธิ์',
  store_timeout: 'ฐานข้อมูลตอบช้าเกินไป',
  prices_missing: 'บางตัวไม่มีราคา',
  alerts_waiting: 'มีรายการเกินที่ตรวจได้ใน 1 รอบ ที่เหลือรอรอบหน้า',
  push_failed: 'ส่งเข้าเครื่องไม่ได้',
  push_refused: 'เครื่องปลายทางไม่รับ',
  store_error: 'เขียนฐานข้อมูลไม่ได้',
};
export const failureText = (code: string | null | undefined) =>
  (code && FAILURE_TEXT[code]) || 'เรียกใช้งานไม่สำเร็จ';

# ระบบข่าว: ดึง แปล และสรุป

ข่าวทุกข่าวถูกดึงและสรุปครั้งเดียวโดยงานเบื้องหลัง แล้วเก็บใน `news_articles` ผู้ใช้ทุกคนอ่านแถวเดียวกัน
หน้าเว็บอ่านฐานข้อมูลอย่างเดียว ไม่มีหน้าไหนเรียก API ข่าว และมีคำขอเดียวที่เรียก Gemini ได้
คือสรุปข่าวรายหุ้น (ดูหัวข้อด้านล่าง)
(`src/lib/news/news-boundary.contract.test.ts` ตรวจข้อนี้จาก import จริง)

## การทำงานหนึ่งรอบ

`pg_cron` เรียก `GET /api/cron/news` ทุก 15 นาที (นาทีที่ 5, 20, 35, 50) ด้วย `CRON_SECRET` เดิมจาก Vault

1. ดึงข่าวตลาด แล้วดึงข่าวของ ticker ในพอร์ตและ Watchlist ทุกคน (`src/lib/news/ingest/run.ts`)
2. แปลง HTML เป็นข้อความ คำนวณ `content_hash` แล้วบันทึก ข่าวใหม่หรือ hash เปลี่ยน = `pending`
3. จองไม่เกิน 10 ข่าว (ตลาด 5 หุ้น 5) พร้อมหักโควตา Gemini ในธุรกรรมเดียวกัน
4. ให้ Gemini สรุป ตรวจคำตอบ (`ingest/validate.ts`) แล้วบันทึก

เปลี่ยน `NEWS_PROMPT_VERSION` ไม่ทำให้ข่าวเก่าถูกสรุปใหม่

## ค่าที่ตั้งได้ (Vercel, เปลี่ยนแล้วต้อง redeploy)

| env | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `NEWS_INGEST_ENABLED` | `false` | ปิดอยู่ = งานจบทันที ไม่เรียก API ใด |
| `NEWS_PROVIDER` | `alpaca` | `newsapi` ใช้ตอน dev เท่านั้น ไม่มีการสลับให้เอง |
| `GEMINI_NEWS_DAILY_LIMIT` | `200` | จำนวนครั้งที่เรียก Gemini ต่อวัน (UTC) นับรวมครั้งที่ลองใหม่ |
| `GEMINI_BRIEF_DAILY_LIMIT` | `60` | จำนวนสรุปข่าวรายหุ้นต่อวัน (UTC) แยกจาก 200 ข้างบน `0` = ปิด |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | - | ชุดเดียวกับออปชันและภาพรวมตลาด |
| `GEMINI_NEWS_MODEL` | `GEMINI_MODEL` | model ที่ใช้สรุป |

## สรุปข่าวรายหุ้น

การ์ดบนสุดของแท็บข่าว หุ้นละ 1 แถวใน `news_symbol_briefs` ทุกคนอ่านแถวเดียวกัน
ต้อง apply `202612260002_news_symbol_briefs.sql` ก่อนปล่อยแอป ถ้ายังไม่ได้ apply การ์ดจะไม่ขึ้น ส่วนอื่นทำงานปกติ
ยกเลิกด้วย [news-symbol-briefs-rollback.sql](news-symbol-briefs-rollback.sql)

1. `GET /api/news/summary/{symbol}` ส่งสรุปที่เก็บไว้ พร้อม `briefDue` เมื่อมีข่าวที่สรุปยังไม่เคยใช้
2. ถ้า `briefDue` และผู้อ่านล็อกอินอยู่ หน้าเว็บเรียก `POST /api/news/brief/{symbol}`
3. ฐานข้อมูลให้สิทธิ์เขียนทีละคน คนอื่นรอผลเดียวกัน

- ใช้ข่าวที่สรุปแล้วไม่เกิน 10 ข่าวใน 7 วัน และต้องมีอย่างน้อย 2 ข่าว
- หุ้นหนึ่งเขียนใหม่ได้ทุก 30 นาที ถ้าพลาดจะรอ 10, 20, 40 แล้ว 80 นาที
- บัญชีหนึ่งทำให้เกิดสรุปได้ไม่เกิน 15 หุ้นใน 24 ชั่วโมง
- หยุดเมื่อปิด `NEWS_INGEST_ENABLED` หรือกดพัก AI ในศูนย์ปฏิบัติการ สรุปเดิมยังแสดง

```sql
select symbol, generated_at, claimed_at, misses, input_tokens, output_tokens
from news_symbol_briefs order by claimed_at desc limit 20;
```

## เปิดใช้ครั้งแรก

ต้อง apply `202612240003_news_articles.sql` และ `202612240004_news_ingest_cron.sql` ก่อน
ไฟล์ที่สองยังไม่ตั้งเวลาอะไร จนกว่าจะรัน

```sql
select public.start_news_ingest_cron();
```

หน้าข่าวจะว่างจนกว่ารอบแรกจะทำงานเสร็จ

## ตรวจสุขภาพ

```sql
select status, is_market, count(*) from news_articles group by 1, 2;
select * from news_quota_usage order by day desc limit 7;
select scope, last_success_at from news_ingest_state order by last_success_at limit 10;
select original_title, attempts, last_error from news_articles where status = 'failed' order by updated_at desc limit 20;
select jobname, schedule, active from cron.job where jobname = 'portkheaw-news-ingest';
```

log ที่ควรดู: `news_ingest_run` (สรุปทุกรอบ), `news_ingest_error`, `news_ingest_page_limit` (ข่าวเกิน 5 หน้า),
`news_summary_failed`, `news_summary_unsourced_removed` (ตัดตัวเลขที่ไม่มีในต้นฉบับ)

ให้ข่าวที่ `failed` ลองใหม่:

```sql
update news_articles set status = 'pending', attempts = 0, next_attempt_at = null where status = 'failed';
```

## หยุดระบบ

```sql
select public.stop_news_ingest_cron();
```

หรือตั้ง `NEWS_INGEST_ENABLED=false` แล้ว redeploy ทั้งสองทางข่าวที่เก็บไว้ยังแสดงตามเดิม

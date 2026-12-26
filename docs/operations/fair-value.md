# ระบบมูลค่าเหมาะสม: เปิดใช้และดูแล

งานเบื้องหลังคำนวณครั้งเดียวต่อหุ้นหลังตลาดปิดหรือเมื่อมีงบใหม่ แล้วเก็บใน `valuations` ผู้ใช้ทุกคนอ่านแถวเดียวกัน
หน้าเว็บอ่านฐานข้อมูลอย่างเดียว ไม่เรียก SEC, แหล่งดอกเบี้ย หรือ Alpaca วิธีคิดและผลทดสอบอยู่ที่ [../fair-value.md](../fair-value.md)

## การทำงานหนึ่งรอบ

`pg_cron` เรียก `GET /api/cron/valuation` ทุก 10 นาที (นาทีที่ 8, 18, … 58) ด้วย `CRON_SECRET` เดิมจาก Vault

1. ถาม SEC ว่าบริษัทไหนมีงบใหม่ ไม่เกิน 100 บริษัทต่อรอบ แต่ละบริษัทถามซ้ำทุก 6 ชั่วโมง
2. ถ้ามีงบใหม่หรือวันซื้อขายใหม่ ดึงราคาปิดและดอกเบี้ยพันธบัตร แล้วคำนวณทุกบริษัท
3. วันละครั้ง ดึงกำไรปีหน้าที่นักวิเคราะห์คาด (ราว 5 คำขอสำหรับทุกหุ้น) ถ้าดึงไม่ได้ใช้ค่าเดิมไม่เกิน 7 วัน มูลค่าไม่กระทบ
4. เก็บค่าล่าสุดใน `valuations` และประวัติรายวันใน `valuation_history`
5. เก็บใน `valuation_state`: `bands` คือช่วงราคาที่หน้ารายการติดตามอ่าน (จำไว้ 10 นาที) และ `quarters` คือค่าวันสุดท้ายของแต่ละไตรมาส ใช้ต่อกราฟย้อนหลังและบอกว่าปกติหุ้นแพงกว่าธุรกิจใกล้กันเท่าไร ถ้าราคาวันนั้นมาไม่ครบจะไม่บันทึก `quarters`

ถ้ารอบไหนล้มเหลว ค่าเดิมและวันที่เดิมยังแสดงอยู่ หุ้นนอกรายชื่อจะเข้าคิวเมื่อมีคนเปิดหน้านั้นครั้งแรก

ระหว่างรอ การ์ดบอกเวลาที่น่าจะเสร็จจากรอบถัดไป (`queue.ts` ถ้าเปลี่ยนเวลา cron ต้องแก้ที่นี่ด้วย) และแยกว่ารอครั้งแรก อ่านงบไม่สำเร็จ คำนวณใหม่ หรือช้ากว่าปกติ
`valuation_state.unvalued` เป็น `true` ตั้งแต่ก่อนเก็บงบใหม่จนคำนวณเสร็จ ถ้ารอบหนึ่งล้มหลังอ่านงบ รอบถัดไปจะคำนวณต่อให้ หุ้นที่ไม่เคยมีค่าและไม่มีราคาของวันนั้นจะขึ้นว่าไม่มีราคาล่าสุด

## ค่าที่ต้องมี (Vercel)

| env | ใช้ทำอะไร |
|---|---|
| `SEC_USER_AGENT` | ชื่อและอีเมลติดต่อที่ SEC กำหนดให้แนบ |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | ราคาปิดย้อนหลัง ชุดเดียวกับข่าวและออปชัน |
| `CRON_SECRET` | ให้เฉพาะตัวตั้งเวลาเรียกได้ |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | จัดกลุ่มธุรกิจให้หุ้นใหม่ ไม่เกิน 4 ครั้งต่อวัน ครั้งละ 25 ตัว ใช้โควตาเดียวกับข่าว ถ้าไม่มีใช้สูตรตามรหัสอุตสาหกรรม |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | ฐานข้อมูล |

ดอกเบี้ยพันธบัตรถามกระทรวงการคลังสหรัฐฯ กับ FRED พร้อมกันแล้วใช้อันที่ตอบก่อน ถ้าไม่ตอบทั้งคู่ใช้ดอกเบี้ยในตลาดจาก Yahoo ทั้งหมดไม่ต้องใช้ key (FRED ไม่ตอบเซิร์ฟเวอร์ production รอบแรกๆ เมื่อ 2026-12-25 จึงเกิน 60 วินาทีทุกรอบ) ส่วน `FEATURE_ANALYST_CONSENSUS` เลิกใช้แล้ว ลบได้

## เปิดใช้ครั้งแรก

1. รัน `202612250001_fair_value.sql` แล้ว `202612250002_fair_value_cron.sql` ใน Supabase SQL editor
2. deploy โค้ดขึ้น production (ตัวตั้งเวลาเรียก URL ของ production)
3. รัน

```sql
select public.start_valuation_cron();
```

รอบแรกต้องอ่านงบราว 950 บริษัทและใช้เวลาหลายชั่วโมง ค่าของหุ้นที่อ่านก่อนอาจขยับ เพราะกลุ่มเปรียบเทียบยังไม่ครบ
ก่อนรัน migration การ์ดจะแสดงว่าโหลดไม่สำเร็จ ส่วนอื่นของหน้าไม่กระทบ

## ตรวจสุขภาพ

```sql
select status, as_of, count(*) from valuations group by 1, 2 order by 2 desc;
select result->>'reason' as reason, count(*) from valuations where status = 'unavailable' group by 1 order by 2 desc;
select v.result->'rough' as rough, count(*) from valuations v where status = 'available' group by 1 order by 2 desc;
select count(*) filter (where digest is not null) as read, count(*) as total from valuation_companies;
select symbol, attempts, last_error, next_attempt_at from valuation_companies where last_error is not null order by checked_at desc limit 20;
select key, updated_at from valuation_state;
select jobname, schedule, active from cron.job where jobname = 'portkheaw-valuation';
```

log ที่ควรดู: `valuation_run` (สรุปทุกรอบ), `valuation_run_failed`, `valuation_not_configured` (บอกว่าขาด env ตัวไหน), `valuation_company_failed`, `valuation_unpriced`, `valuation_yield_failed`, `valuation_profiles_sorted`, `valuation_profiles_failed`, `valuation_outlook_failed`

## หยุดระบบ

```sql
select public.stop_valuation_cron();
```

ค่าที่เก็บไว้ยังแสดงพร้อมวันที่เดิม

## เปลี่ยนกลุ่มธุรกิจของหุ้น

แก้ `src/lib/valuation/profiles.json` ไฟล์นี้ชนะคำตอบของ Gemini เสมอ ดูหุ้นที่ Gemini จัดให้ด้วย

```sql
select value->'kinds' from valuation_state where key = 'profiles';
```

## เปลี่ยนสูตร

แก้ `config.ts` แล้วเปลี่ยน `MODEL_VERSION` รัน backtest ใหม่ด้วย `--write` และอัปเดตตารางใน [../fair-value.md](../fair-value.md)
ถ้าแก้วิธีอ่านงบใน `facts.ts` ให้เปลี่ยน `DIGEST_VERSION` ใน `job.ts` ด้วย ระบบจะอ่านงบทุกบริษัทใหม่เอง

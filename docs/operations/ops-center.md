# The operations centre

The admin console's view of nine services: prices, charts, options and market
overview, news source, Gemini, payments, database, background jobs and the web.

## How it works

1. A call site says what happened with `recordOpsEvent()` (`src/lib/ops/record.ts`).
   That puts a small object in memory and returns. It never waits and never throws.
2. After the response has gone, the batch is written to Supabase with
   `ops_record()`, at most every 5 seconds a server and never for longer than 2.
3. The console asks for what is new every 5 seconds, only while its tab is visible.
4. `src/lib/ops/health.ts` turns evidence into a colour. No evidence is grey, "no
   data yet", never green.

Every call is counted. Only some are also kept as a row: all scheduled jobs, news,
Gemini and webhooks, three successes a stage in a batch for the rest, and five of
the same error. A light on the screen is one kept row.

A row holds a service, a stage, an outcome, a duration, a fixed code, a redacted
message and a few numbers. It never holds an account, a mailbox, a URL or a key.

A server that is stopped before it writes loses what it held, so the counts are
for watching, not for accounts. Quota, news and money are read from their own tables.

## What the colours mean

One question decides between yellow and red: will waiting be enough? The rules are
in `src/lib/ops/colour.ts`.

| Colour | Meaning | The screen says |
|---|---|---|
| Green | works | how many calls passed, and when |
| Yellow | not right, and it clears by itself: a spent allowance, a slow answer, a supplier that is down for a moment, or a service that follows another | when it comes back, or that nobody said |
| Red | waiting is not enough | where to go: the code, a key, the database, billing or the timer |
| Grey | no data yet, market closed, or switched off by an operator | which of those |

- The time comes from the supplier's own answer. Our daily Gemini allowance starts
  again at 07:00 in Bangkok. Any other time is shown as not known, never guessed.
- "In the code" is the likely place. What was measured is a symptom.
- Yellow turns red when it was meant to clear and did not: an outage of 30 minutes,
  no news round for two hours, a spent allowance with no known time after 26 hours,
  and anything slow or incomplete for 24 hours.
- A refused key, or a fault in the code, that shows only now and then is red from
  the third time.

**ต้องแก้** lists the red ones, with a button that copies what somebody fixing it
needs. **โควตา** lists every supplier: requests today, how full that is where a limit
is known, and when it comes back. How they are counted is below.

## What readers' browsers send

- A crash, counted under the web and never deciding its colour.
- From about one page load in four, how long the main part took to appear. Only
  that number is sent: not the page, and nothing about the reader.

How many people are online is not measured. It needs a signal every minute from
every open tab, which could use up the free plan's request allowance.

## Turning it on

Run `supabase/migrations/202612250003_ops_center.sql` in the Supabase SQL editor.
Until then the app works as before and the console says there is no data yet.

Check it:

```sql
select public.ops_snapshot(null) -> 'last_id';
```

A number above 0 a few minutes later means events are arriving. A server that
looked before the tables existed waits up to 10 minutes before it tries again.

Then run `supabase/migrations/202612250004_ops_alerts.sql` the same way. It adds
the alerts, the start time of an incident, the seven-day view and the audit row for
revealed addresses. Without it the
rest works as before, nobody is alerted and the week says there is no data yet.

## Alerts

When a service goes down through a fault of its own, every operator gets one
Inbox item and one push, and one more when it recovers. A slow service is not
announced, and neither is anything yellow: it is announced if it turns red. Every
scheduled job checks, which is about every 5 minutes, so an alert
can be that late and a fault that comes and goes between two checks is not
announced. The daily snapshot is started by another scheduler, so once a trading
day it also notices that the usual one has stopped.

- A service that keeps breaking and recovering is announced at most once in 30
  minutes. If it is still down after that, it is announced then.
- An operator's own push switch and quiet hours apply. During quiet hours the
  item waits for the digest.
- The reliability page says, under "ดูแลระบบ", whether an alert would reach the
  phone of the operator looking at it.
- To receive a push, turn notifications on in the product on that phone first.
- When the database itself is down no alert can be sent from here, and a stopped
  scheduler may take a day to be noticed. The outside check below reports both.

## Limits

| Table | Kept for | At most |
|---|---|---|
| `ops_events` | successes 48 hours, the rest 14 days | 120,000 rows |
| `ops_minute` | 7 days | 200,000 rows |
| `ops_job_runs` | 30 days | 20,000 rows |
| `ops_incidents` | 180 days after closing | 5,000 rows |
| `ops_actions` | 180 days | by use |

`ops_cleanup()` runs with the first batch of each day and about once in 2,000
rows. It needs no schedule.

## Requests to outside services

`src/lib/ops/usage.ts` wraps `fetch` once when a server starts and counts every
request to the services in `usage-catalog.ts`, retries included. Answers served
from a cache are not requests and are not counted, nor is the Railway price
gateway. The day's totals are rows of `news_quota_usage`: `use:<service>` and
`bad:<service>`. No migration is needed. A day starts at 00:00 UTC, 07:00 in
Thailand; a service may reset its own allowance at another hour.

Only Alpha Vantage has a known limit. Add others with `PROVIDER_DAILY_LIMITS` in
Vercel, then redeploy. The screen warns from 80% of a limit.

```sql
select day, bucket, used from news_quota_usage where bucket like 'use:%' order by day desc, used desc;
```

## The outside check

`GET /api/health/ops` answers `200 {"status":"ok"}` or `503 {"status":"problem"}`
and nothing else. It is a problem when the database cannot be read or a service is
red. Yellow is not a problem yet. A service with no data is not a problem.

Point any uptime monitor at it every 5 minutes, with an alert after 2 failures.
It is the only thing that can report that the whole site is down.

## The two buttons

- **Try failed news again** puts at most 20 failed stories back in the queue. The
  next news round takes them, inside the same daily Gemini allowance.
- **Pause the AI** stops Gemini calls in the news job for 1, 6 or 24 hours. News
  is still collected and waits. It resumes by itself.

Each press is checked on the server, needs a confirmation, is written to the audit
log in the same transaction, and does its work once however often it is sent.

## Undoing it

1. Set `OPS_EVENTS_ENABLED=false` in Vercel and redeploy. All writes stop.
2. To return to an earlier version of the site, use Instant Rollback on that
   deployment in Vercel. No single merge commit holds the whole feature.
3. To remove only the alerts and the week, run
   [ops-alerts-rollback.sql](ops-alerts-rollback.sql). No event is deleted.
4. To remove the tables as well, run [ops-center-rollback.sql](ops-center-rollback.sql).
   This deletes the collected events and nothing else.

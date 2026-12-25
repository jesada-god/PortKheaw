# Migration state

What is known about which migrations production has run, and what is not
knowable at all. This file records the state; it does not propose changes to it.

Last confirmed **2026-09-20** — that is the date of the PostgREST probe every
probe-backed `VERIFIED:` header cites, and `supabase/migration-order.test.ts`
requires this date and those to agree. Headers verified another way (the seven files
read back in the production SQL editor on 2026-12-22, listed under "Not yet
applied" below) say so and are not held to it. The corrections below it dated 2026-09-03 are
reconciliations of stale prose against those headers, not new probes.

The 2026-09-20 probe re-resolved every relation and column the applied headers
name — `market_signal_history.raw_state`, `options_signal_history`,
`daily_snapshot`, `label_history`, `watchlists`, `watchlist_items.pinned`,
`user_settings.overview_watchlist_id`, `overview_alert_rules.last_fired_at`,
`overview_alert_hits` — and the five alert RPC paths in the endpoint's OpenAPI
definition. It also COUNTED the two overview alert tables: both empty, which is
what `202609200001` rests on.

## Production keeps no record of what it has run

There is no `schema_migration_log` in production — `/rest/v1/schema_migration_log`
answers `PGRST205`, "could not find the table". That table is created by
[`scripts/apply-migrations.ts`](../../scripts/apply-migrations.ts), which runs
against development only and refuses a production url by design
([`src/lib/dev/db-target.ts`](../../src/lib/dev/db-target.ts)).

Production was deployed by hand. Nothing anywhere states which files were run,
in what order, on what date, or from what text.

## What a PostgREST probe can and cannot establish

The only read-only handle on production is its PostgREST endpoint. A request of
the form

```
GET /rest/v1/<relation>?select=<columns>&limit=0
```

distinguishes three answers, and the distinction is the whole method:

| Answer | Meaning |
|---|---|
| `404` / `PGRST205` | the relation does not exist |
| `400` / `42703` | the relation exists; a named column does not |
| `401` / `42501` or `200` | the relation and every named column exist |

`42501` is permission denied for `anon`, and PostgREST only reaches the
privilege check after every name in the `select` has resolved. So it is positive
evidence of existence, and a deliberately bogus column name on the same relation
answering `42703` is the control that proves the resolution was real.

**This establishes tables and columns. Nothing else.** Functions, RLS policies,
CHECK constraints, indexes, grants, triggers and column types are all invisible
to it. A migration whose header says `STATUS: APPLIED` on this evidence is
asserting that its tables and columns are there — not that its functions,
policies or constraints are, and not that they match the file.

Where that gap is load-bearing, the file's own header names it. The largest is
`202608290003_multi_watchlists.sql`: its two columns are confirmed, while
whether `watchlists_one_per_user` was actually dropped and whether the seven
functions are the versions in that file are both unconfirmed.

## Two files were edited after they were applied

A migration is only a record of what ran if its text has not moved since. Two
have:

| File | Commits | |
|---|---|---|
| `202607300001_portfolio_ledger_source_of_truth.sql` | 3 | `454bbf4` (2026-07-30), `11c86b2` (2026-07-30), `b8ccbe6` (2026-07-31) |
| `202608190001_options_signal_history.sql` | 2 | `be355b2` (2026-08-19), `57cd2b2` (2026-08-19) |

No checksum of either file exists on the production side, and production keeps
no ledger to hold one. **Which version of these two production actually ran is
not determinable** — not from the repository, and not from the database.

## The history does not replay from zero

`202608240001_billing_period_status_validate.sql` runs `validate constraint
user_subscriptions_granting_status_period_check`, and that constraint is added
by `202608240003_billing_period_status_atomicity.sql`. `240001` sorts first, so
a replay in filename order aborts with `42704` on an empty database. This is
pinned as a known defect in
[`supabase/migration-order.test.ts`](../../supabase/migration-order.test.ts) and
in PLAN.md.

Production never met it: it was deployed by hand in the documented order
(`240003`, then `scripts/backfill-billing-period-end.ts`, then `240001`).

The current workaround is the `APPLY_AFTER` map in
[`scripts/apply-migrations.ts`](../../scripts/apply-migrations.ts), which moves
`240001` after `240003` at run time. It is honoured by that script alone.
`supabase db push` does not read it and would fail.

**A restore from these migrations has therefore never been performed.** The
ordering defect is only known because a test reads the SQL; nothing has rebuilt
this schema from zero and observed the result.

## Not yet applied

1. `202612260002_news_symbol_briefs.sql`

It holds one news summary per stock. Apply it before deploying the application; until then the summary card is simply not shown. To undo
it: [news-symbol-briefs-rollback.sql](news-symbol-briefs-rollback.sql).

`202612250004_ops_alerts.sql` was run in production by the owner on 2026-12-25, as
reported by them; it has not been read back from the catalogue. To undo it:
[ops-alerts-rollback.sql](ops-alerts-rollback.sql).

`202612250003_ops_center.sql` was run in production by the owner on 2026-12-25.
Their query on the same day showed price and chart events arriving, and a probe
without a session was refused on all six tables. The function bodies have not
been read back from the catalogue.

`202612250001_fair_value.sql` and `202612250002_fair_value_cron.sql` were run in
production by the owner on 2026-12-25, as reported by them, and
`start_valuation_cron()` answered with a job id. The tables have not been read back
from the catalogue; see [fair-value.md](fair-value.md).

`202612240005_news_market_overview.sql` was run in production by the owner on
2026-12-24, as reported by them; it has not been read back from the catalogue.

`202612240003` and `202612240004` (the news job) were run in the production SQL
editor on 2026-12-23 and read back: four tables with row-level security, no
browser-role select, and both cron functions present. The same session confirmed
`202612240001` and `202612240002` by their constraint and columns. The news
schedule is a separate switch; see [news-ingest.md](news-ingest.md).

### How the last seven got there (2026-12-22)

All seven were run by hand in the production SQL editor and read back from the
catalogue in the same session — which, unlike a PostgREST probe, does see
function bodies, constraints, triggers and grants:

- `202609200001` and `202609200002` were already in place before this session:
  `price_alerts_earnings_target_check` exists (only `200001` creates it), the
  overview alert tables and `trigger_price_alert` are gone, the single
  `trigger_price_alert_service` takes `observed_earnings_days integer`, and
  `market_instruments_provider_symbol_key` is `UNIQUE (provider_symbol)`.
  `200002` was applied on 2026-09-21; when `200001` ran is not recorded.
- `202611260001`, then `202611270001`: all seven of their triggers present,
  `consume_rate_limit` executable by `service_role` only, zero existing push
  subscriptions outside the endpoint allowlist.
- `202608310004`: `purge_account_data` and `account_residual_data_count` both
  name `user_release_note_state`.
- `202609200003`, `202609200004`: both cache tables exist and `anon` has no
  select on either.

`202609200002` was the one with a deadline. With it applied,
`npm run sync:instruments` against production can no longer fork the
instrument universe by provider.

There was a fourth pending file, `202608310003_overview_alert_rule_kind_parity.sql`.
It is **deleted**, not applied and not skipped: `202609200001` drops the
function it repaired. The defect it described is worth remembering: a CHECK was
widened to five values and the function that inserts rows was left on four, so
a kind could be stored and evaluated and created by nobody. The replacement
guard is in `src/lib/alerts/types.ts`, where the schema's condition union and
the domain's are pinned to each other so the BUILD fails instead.

## The header contract

A migration file may carry a status block, and if it does the form is fixed:

```
-- STATUS: APPLIED
-- VERIFIED: 2026-08-31, by PostgREST probe against production.
```

or

```
-- STATUS: NOT YET APPLIED
-- VERIFIED: 2026-08-31, by PostgREST probe against production.
-- QUEUE: 202608300001, 202608310001, 202608310002
```

`supabase/migration-order.test.ts` enforces the grammar, the date, that the
unapplied files are the tail of the filename order, and that every `QUEUE:` line
lists exactly the unapplied set. It cannot check the claims against production —
nothing offline can. It exists because five files claimed `NOT YET APPLIED` for
as long as they had been live, and prose alone did not catch it.

Files with no status block are older than the convention and are applied.

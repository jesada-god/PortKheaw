-- Undoes 202612260002_news_symbol_briefs.sql. Only the per-stock summaries are
-- lost; stories and their own summaries are not touched. The pages keep working
-- without it: the summary card is simply not shown.
begin;
drop function if exists public.claim_news_symbol_brief(text, text[], text, integer, integer, integer, integer, integer);
drop function if exists public.complete_news_symbol_brief(text, uuid, text[], jsonb, text, text, integer, integer);
drop function if exists public.fail_news_symbol_brief(text, uuid);
drop function if exists public.get_news_symbol_brief(text);
drop table if exists public.news_symbol_briefs;
delete from public.news_quota_usage where bucket = 'gemini-brief';
commit;

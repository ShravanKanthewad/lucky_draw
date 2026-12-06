-- =============================================================================
-- RESET BEFORE LAUNCH — deletes ALL registrations, draws, SMS logs and the
-- activity log, and restarts numbering at PET-0001 / DSL-0001.
--
-- Use ONLY once, after testing and BEFORE the real campaign starts.
-- Never run this during or after a live campaign: entries and winner history
-- are meant to be permanent. Run it in Supabase → SQL Editor.
-- Settings and the admin login are kept.
-- =============================================================================
begin;

truncate table public.whatsapp_log, public.sms_logs, public.draw_history, public.registrations,
               public.audit_logs, public.rate_limits restart identity cascade;

alter table public.entry_counters disable trigger entry_counters_guard;
update public.entry_counters set current_number = 0, updated_at = now();
alter table public.entry_counters enable trigger entry_counters_guard;

insert into public.audit_logs (action, details) values ('data_reset_before_launch', '{}'::jsonb);

commit;

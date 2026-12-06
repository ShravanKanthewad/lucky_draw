-- =============================================================================
-- WhatsApp confirmations sent by staff from the business WhatsApp (one tap
-- opens WhatsApp with the message ready; staff press Send).
-- The app cannot see whether Send was pressed, so a row records that staff
-- OPENED the message for that customer ("opened"), or that the customer has no
-- WhatsApp ("skipped"). Rows are permanent.
-- =============================================================================

create table public.whatsapp_log (
  id               bigint generated always as identity primary key,
  registration_id  uuid not null references public.registrations(id) on delete restrict,
  kind             text not null default 'confirmation' check (kind in ('confirmation', 'winner')),
  draw_id          uuid references public.draw_history(id) on delete restrict,
  action           text not null default 'opened' check (action in ('opened', 'skipped')),
  mobile_number    text not null,
  created_by       uuid,
  created_by_email text,
  created_at       timestamptz not null default now()
);

create index whatsapp_log_registration_idx on public.whatsapp_log (registration_id, kind);
create index whatsapp_log_created_idx on public.whatsapp_log (created_at desc);

create trigger whatsapp_log_no_update before update on public.whatsapp_log
  for each row execute function public.block_update();
create trigger whatsapp_log_no_delete before delete on public.whatsapp_log
  for each row execute function public.block_delete();

create or replace function public.log_whatsapp(
  p_registration_id uuid,
  p_kind text default 'confirmation',
  p_action text default 'opened',
  p_draw_id uuid default null
)
returns public.whatsapp_log
language plpgsql security definer
set search_path = public
as $$
declare
  v_mobile text;
  v_row    public.whatsapp_log;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  select mobile_number into v_mobile from public.registrations where id = p_registration_id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  insert into public.whatsapp_log (registration_id, kind, draw_id, action, mobile_number, created_by, created_by_email)
  values (p_registration_id, coalesce(p_kind, 'confirmation'), p_draw_id, coalesce(p_action, 'opened'), v_mobile,
          auth.uid(), (select email from auth.users where id = auth.uid()))
  returning * into v_row;
  return v_row;
end $$;

-- Registrations that have not had a WhatsApp confirmation yet (newest first).
create or replace function public.whatsapp_pending(p_limit integer default 300)
returns setof public.registrations
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  return query
    select r.* from public.registrations r
     where not exists (select 1 from public.whatsapp_log w
                        where w.registration_id = r.id and w.kind = 'confirmation')
     order by r.created_at desc
     limit least(greatest(coalesce(p_limit, 300), 1), 2000);
end $$;

alter table public.whatsapp_log enable row level security;
create policy whatsapp_log_admin_read on public.whatsapp_log
  for select to authenticated using (public.is_admin());

revoke all on public.whatsapp_log from anon, authenticated;
grant select on public.whatsapp_log to authenticated;

revoke execute on function public.log_whatsapp(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.whatsapp_pending(integer) from public, anon, authenticated;
grant execute on function public.log_whatsapp(uuid, text, text, uuid) to authenticated;
grant execute on function public.whatsapp_pending(integer) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.whatsapp_log;
  end if;
end $$;

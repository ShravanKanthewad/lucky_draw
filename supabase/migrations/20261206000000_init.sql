-- =============================================================================
-- SHRAVAN PETROL PUMP LUCKY DRAW — database schema
-- Timestamps are stored as timestamptz (UTC). Day/week/month logic uses
-- Asia/Kolkata (IST).
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- Admin allowlist (one shared admin login; this is NOT a role system).
-- Any authenticated Supabase Auth user that is NOT listed here gets nothing.
-- -----------------------------------------------------------------------------
create table public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

-- -----------------------------------------------------------------------------
-- Entry counters: one row per fuel type, independent sequences.
-- -----------------------------------------------------------------------------
create table public.entry_counters (
  fuel_type      text primary key check (fuel_type in ('petrol', 'diesel')),
  prefix         text not null unique check (prefix in ('PET', 'DSL')),
  current_number integer not null default 0 check (current_number >= 0),
  updated_at     timestamptz not null default now(),
  check ((fuel_type = 'petrol' and prefix = 'PET') or (fuel_type = 'diesel' and prefix = 'DSL'))
);

insert into public.entry_counters (fuel_type, prefix, current_number) values
  ('petrol', 'PET', 0),
  ('diesel', 'DSL', 0);

-- Counters may only ever go up.
create or replace function public.entry_counters_guard()
returns trigger language plpgsql as $$
begin
  if new.current_number < old.current_number then
    raise exception 'Entry counters can never go backwards';
  end if;
  if new.fuel_type <> old.fuel_type or new.prefix <> old.prefix then
    raise exception 'Counter identity cannot be changed';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger entry_counters_guard before update on public.entry_counters
  for each row execute function public.entry_counters_guard();

create or replace function public.block_delete()
returns trigger language plpgsql as $$
begin
  raise exception '% records cannot be deleted', tg_table_name;
end $$;

create trigger entry_counters_no_delete before delete on public.entry_counters
  for each row execute function public.block_delete();

-- -----------------------------------------------------------------------------
-- Registrations: every row is one lucky-draw entry. No uniqueness on mobile.
-- -----------------------------------------------------------------------------
create table public.registrations (
  id                  uuid primary key default gen_random_uuid(),
  entry_number        text not null unique,
  entry_seq           integer not null check (entry_seq > 0),
  customer_name       text not null check (char_length(customer_name) between 2 and 80),
  mobile_number       text not null check (mobile_number ~ '^[6-9][0-9]{9}$'),
  fuel_type           text not null references public.entry_counters(fuel_type),
  registration_source text not null check (registration_source in ('online', 'manual')),
  sms_status          text not null default 'pending'
                      check (sms_status in ('pending', 'not_configured', 'sending', 'sent', 'delivered', 'failed')),
  is_disqualified     boolean not null default false,
  disqualified_reason text,
  client_request_id   uuid unique,   -- lets a phone safely retry after a network drop (same submit -> same entry)
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (fuel_type, entry_seq),
  -- entry_number must always match its fuel type and sequence
  check (entry_number =
         (case fuel_type when 'petrol' then 'PET' else 'DSL' end) || '-' ||
         lpad(entry_seq::text, greatest(4, length(entry_seq::text)), '0'))
);

create index registrations_created_at_idx on public.registrations (created_at desc);
create index registrations_mobile_idx     on public.registrations (mobile_number);
create index registrations_fuel_created_idx on public.registrations (fuel_type, created_at desc);
create index registrations_sms_status_idx on public.registrations (sms_status);

-- Entry identity is immutable. Only SMS status and disqualification may change.
create or replace function public.registrations_guard()
returns trigger language plpgsql as $$
begin
  if new.id is distinct from old.id
     or new.entry_number is distinct from old.entry_number
     or new.entry_seq is distinct from old.entry_seq
     or new.fuel_type is distinct from old.fuel_type
     or new.customer_name is distinct from old.customer_name
     or new.mobile_number is distinct from old.mobile_number
     or new.registration_source is distinct from old.registration_source
     or new.client_request_id is distinct from old.client_request_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Registration details and entry numbers cannot be changed';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger registrations_guard before update on public.registrations
  for each row execute function public.registrations_guard();
create trigger registrations_no_delete before delete on public.registrations
  for each row execute function public.block_delete();

-- -----------------------------------------------------------------------------
-- Draw history: permanent, immutable, auditable.
-- -----------------------------------------------------------------------------
create table public.draw_history (
  id                      uuid primary key default gen_random_uuid(),
  draw_number             integer generated always as identity unique,
  request_id              uuid not null,                  -- one id per draw (batch of winners); idempotency key
  prize_rank              integer not null default 1 check (prize_rank between 1 and 10),  -- 1 = 1st prize
  draw_type               text not null check (draw_type in ('petrol', 'diesel', 'combined')),
  winning_registration_id uuid not null references public.registrations(id) on delete restrict,
  winning_entry_number    text not null,
  winner_name             text not null,
  winner_mobile           text not null,
  winner_fuel_type        text not null,
  prize_label             text,
  eligible_entry_count    integer not null check (eligible_entry_count > 0),
  eligible_snapshot       text[] not null,                 -- every eligible entry number, in draw order
  snapshot_sha256         text not null,
  draw_timestamp          timestamptz not null default now(),
  draw_metadata           jsonb not null default '{}'::jsonb,
  conducted_by            uuid,
  conducted_by_email      text,
  unique (request_id, prize_rank)
);

create index draw_history_timestamp_idx on public.draw_history (draw_timestamp desc);
create index draw_history_winner_idx on public.draw_history (winning_registration_id);
create index draw_history_mobile_idx on public.draw_history (winner_mobile);

create or replace function public.block_update()
returns trigger language plpgsql as $$
begin
  raise exception '% records cannot be modified', tg_table_name;
end $$;

create trigger draw_history_no_update before update on public.draw_history
  for each row execute function public.block_update();
create trigger draw_history_no_delete before delete on public.draw_history
  for each row execute function public.block_delete();

-- -----------------------------------------------------------------------------
-- SMS logs: one row per send attempt.
-- -----------------------------------------------------------------------------
create table public.sms_logs (
  id                  uuid primary key default gen_random_uuid(),
  registration_id     uuid references public.registrations(id) on delete cascade,
  kind                text not null default 'confirmation' check (kind in ('confirmation', 'winner', 'test')),
  draw_id             uuid references public.draw_history(id) on delete restrict,
  provider            text not null default 'msg91',
  mobile_number       text not null,
  message_preview     text,
  delivery_status     text not null
                      check (delivery_status in ('sending', 'sent', 'delivered', 'failed')),
  provider_message_id text,
  provider_status     text,           -- raw status/description reported by the provider
  error_message       text,
  provider_response   jsonb,
  attempt             integer not null default 1,
  is_test             boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index sms_logs_registration_idx on public.sms_logs (registration_id, created_at desc);
create index sms_logs_provider_msg_idx on public.sms_logs (provider_message_id);
create index sms_logs_created_idx on public.sms_logs (created_at desc);
create index sms_logs_draw_idx on public.sms_logs (draw_id) where draw_id is not null;

-- -----------------------------------------------------------------------------
-- Admin settings: exactly one row.
-- -----------------------------------------------------------------------------
create table public.admin_settings (
  id                   boolean primary key default true check (id),
  campaign_name        text not null default 'Shravan Petrol Pump Lucky Draw',
  campaign_status      text not null default 'open' check (campaign_status in ('open', 'closed')),
  campaign_start_date  date,
  campaign_end_date    date,
  prize_description    text,
  draw_date            date,
  announcement_text    text,
  closed_message       text,
  draw_configuration   jsonb not null default
                       '{"previous_winner_policy": "allow_all", "winners_per_draw": 3, "one_prize_per_customer": true,
                         "auto_winner_sms": true,
                         "prizes": {"petrol":   ["1st Prize", "2nd Prize", "3rd Prize"],
                                    "diesel":   ["1st Prize", "2nd Prize", "3rd Prize"],
                                    "combined": ["1st Prize", "2nd Prize", "3rd Prize"]}}'::jsonb
                       check (draw_configuration->>'previous_winner_policy'
                              in ('allow_all', 'exclude_winning_entries', 'exclude_winner_mobiles')),
  sms_settings         jsonb not null default
                       '{"enabled": false, "template_id": "", "sender_id": "", "dlt_template_id": "",
                         "var_name": "name", "var_fuel": "fuel", "var_entry": "entry",
                         "template_text": "Thank you for registering at Shravan Petrol Pump Lucky Draw! Name: {name} Fuel: {fuel} Your Entry Number: {entry} Best of luck!",
                         "winner_template_id": "", "winner_var_name": "name", "winner_var_entry": "entry", "winner_var_prize": "prize",
                         "winner_template_text": "Congratulations {name}! Your entry {entry} has WON {prize} in the Shravan Petrol Pump Lucky Draw. Please visit the pump with this SMS to collect your prize."}'::jsonb,
  updated_at           timestamptz not null default now(),
  check (campaign_end_date is null or campaign_start_date is null or campaign_end_date >= campaign_start_date)
);

insert into public.admin_settings (id) values (true);

create trigger admin_settings_no_delete before delete on public.admin_settings
  for each row execute function public.block_delete();

-- -----------------------------------------------------------------------------
-- Audit log.
-- -----------------------------------------------------------------------------
create table public.audit_logs (
  id          bigint generated always as identity primary key,
  action      text not null,
  details     jsonb not null default '{}'::jsonb,
  actor_id    uuid,
  actor_email text,
  created_at  timestamptz not null default now()
);

create index audit_logs_created_idx on public.audit_logs (created_at desc);

create trigger audit_logs_no_update before update on public.audit_logs
  for each row execute function public.block_update();
create trigger audit_logs_no_delete before delete on public.audit_logs
  for each row execute function public.block_delete();

create or replace function public.write_audit(p_action text, p_details jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  insert into public.audit_logs (action, details, actor_id, actor_email)
  values (p_action, coalesce(p_details, '{}'::jsonb), v_uid,
          (select email from auth.users where id = v_uid));
end $$;

-- Settings changes are audited automatically.
create or replace function public.admin_settings_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_changes jsonb := '{}'::jsonb;
  k text;
begin
  new.updated_at := now();
  for k in select jsonb_object_keys(to_jsonb(new)) loop
    if k <> 'updated_at' and (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('from', to_jsonb(old) -> k, 'to', to_jsonb(new) -> k));
    end if;
  end loop;
  if v_changes <> '{}'::jsonb then
    perform public.write_audit('settings_updated', v_changes);
  end if;
  return new;
end $$;

create trigger admin_settings_audit before update on public.admin_settings
  for each row execute function public.admin_settings_audit();

-- -----------------------------------------------------------------------------
-- Rate limiting for the public endpoint (per hashed IP, NOT per mobile).
-- -----------------------------------------------------------------------------
create table public.rate_limits (
  bucket       text not null,
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, window_start)
);

create or replace function public.hit_rate_limit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  if p_limit is null or p_limit <= 0 then
    return true;
  end if;
  insert into public.rate_limits (bucket, window_start, hits)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into v_hits;
  -- opportunistic cleanup
  if random() < 0.02 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_hits <= p_limit;
end $$;

-- =============================================================================
-- Campaign state
-- =============================================================================
create or replace function public.ist_today()
returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

create or replace function public.registration_state()
returns table (is_open boolean, reason text)
language plpgsql stable security definer
set search_path = public
as $$
declare
  s public.admin_settings;
  today date := public.ist_today();
begin
  select * into s from public.admin_settings where id;
  if s.campaign_status <> 'open' then
    return query select false, 'closed'::text;
  elsif s.campaign_start_date is not null and today < s.campaign_start_date then
    return query select false, 'not_started'::text;
  elsif s.campaign_end_date is not null and today > s.campaign_end_date then
    return query select false, 'ended'::text;
  else
    return query select true, 'open'::text;
  end if;
end $$;

-- Public, read-only campaign info for the registration page.
create or replace function public.get_public_campaign()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'campaign_name', s.campaign_name,
    'is_open', st.is_open,
    'state', st.reason,
    'campaign_start_date', s.campaign_start_date,
    'campaign_end_date', s.campaign_end_date,
    'prize_description', s.prize_description,
    'draw_date', s.draw_date,
    'announcement_text', s.announcement_text,
    'closed_message', s.closed_message
  )
  from public.admin_settings s, public.registration_state() st
  where s.id;
$$;

-- =============================================================================
-- Registration: atomic numbering + insert in ONE transaction.
-- The UPDATE ... RETURNING takes a row lock on the fuel's counter, so
-- concurrent registrations of the same fuel are serialised and can never get
-- the same number; petrol and diesel lock different rows and never conflict.
-- If anything fails the transaction rolls back, counter included.
-- Executable by service_role only (called from the `register` Edge Function).
-- =============================================================================
create or replace function public.create_registration(
  p_name   text,
  p_mobile text,
  p_fuel   text,
  p_source text default 'online',
  p_actor  uuid default null,
  p_request_id uuid default null
)
returns table (
  id uuid,
  entry_number text,
  customer_name text,
  mobile_number text,
  fuel_type text,
  registration_source text,
  sms_status text,
  created_at timestamptz,
  is_new boolean
)
language plpgsql security definer
set search_path = public
as $$
declare
  v_name   text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_mobile text := regexp_replace(coalesce(p_mobile, ''), '\D', '', 'g');
  v_fuel   text := lower(btrim(coalesce(p_fuel, '')));
  v_source text := lower(btrim(coalesce(p_source, 'online')));
  v_open   boolean;
  v_reason text;
  v_seq    integer;
  v_prefix text;
  v_entry  text;
  r        public.registrations;
begin
  -- A retried submit (same request id) returns the entry already created.
  if p_request_id is not null then
    select * into r from public.registrations x where x.client_request_id = p_request_id;
    if found then
      return query select r.id, r.entry_number, r.customer_name, r.mobile_number, r.fuel_type,
                          r.registration_source, r.sms_status, r.created_at, false;
      return;
    end if;
  end if;

  -- normalise +91 / 0 prefixes
  if length(v_mobile) = 12 and left(v_mobile, 2) = '91' then
    v_mobile := substr(v_mobile, 3);
  elsif length(v_mobile) = 11 and left(v_mobile, 1) = '0' then
    v_mobile := substr(v_mobile, 2);
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'INVALID_NAME' using errcode = 'P0001';
  end if;
  if v_mobile !~ '^[6-9][0-9]{9}$' then
    raise exception 'INVALID_MOBILE' using errcode = 'P0001';
  end if;
  if v_fuel not in ('petrol', 'diesel') then
    raise exception 'INVALID_FUEL' using errcode = 'P0001';
  end if;
  if v_source not in ('online', 'manual') then
    raise exception 'INVALID_SOURCE' using errcode = 'P0001';
  end if;

  select st.is_open, st.reason into v_open, v_reason from public.registration_state() st;
  if not v_open then
    raise exception 'REGISTRATION_CLOSED:%', v_reason using errcode = 'P0001';
  end if;

  update public.entry_counters c
     set current_number = c.current_number + 1
   where c.fuel_type = v_fuel
  returning c.current_number, c.prefix into v_seq, v_prefix;

  v_entry := v_prefix || '-' || lpad(v_seq::text, greatest(4, length(v_seq::text)), '0');

  begin
    insert into public.registrations as reg
      (entry_number, entry_seq, customer_name, mobile_number, fuel_type, registration_source, client_request_id)
    values (v_entry, v_seq, v_name, v_mobile, v_fuel, v_source, p_request_id)
    returning reg.* into r;
  exception when unique_violation then
    -- Only a simultaneous duplicate of the same request id can land here;
    -- this sub-block's rollback does not undo the counter, so raise to roll back all.
    if p_request_id is not null and exists (select 1 from public.registrations x where x.client_request_id = p_request_id) then
      raise exception 'DUPLICATE_REQUEST' using errcode = 'P0001';
    end if;
    raise;
  end;

  if v_source = 'manual' then
    insert into public.audit_logs (action, details, actor_id, actor_email)
    values ('manual_registration',
            jsonb_build_object('registration_id', r.id, 'entry_number', r.entry_number),
            p_actor, (select u.email from auth.users u where u.id = p_actor));
  end if;

  return query select r.id, r.entry_number, r.customer_name, r.mobile_number, r.fuel_type,
                      r.registration_source, r.sms_status, r.created_at, true;
end $$;

-- =============================================================================
-- SMS status roll-up: delivered if any attempt delivered, else latest attempt.
-- =============================================================================
create or replace function public.refresh_registration_sms_status(p_registration_id uuid)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if p_registration_id is null then
    return null;
  end if;
  select case
           when bool_or(l.delivery_status = 'delivered') then 'delivered'
           else (array_agg(l.delivery_status order by l.created_at desc, l.attempt desc))[1]
         end
    into v_status
    from public.sms_logs l
   where l.registration_id = p_registration_id and l.kind = 'confirmation' and not l.is_test;
  if v_status is not null then
    update public.registrations set sms_status = v_status
     where id = p_registration_id and sms_status is distinct from v_status;
  end if;
  return v_status;
end $$;

-- =============================================================================
-- Lucky draw
-- =============================================================================
create or replace function public.eligible_entries(
  p_draw_type text,
  p_from date default null,
  p_to   date default null
)
returns setof public.registrations
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_policy text;
begin
  if p_draw_type not in ('petrol', 'diesel', 'combined') then
    raise exception 'INVALID_DRAW_TYPE' using errcode = 'P0001';
  end if;
  select coalesce(draw_configuration->>'previous_winner_policy', 'allow_all')
    into v_policy from public.admin_settings where id;

  return query
    select r.*
      from public.registrations r
     where not r.is_disqualified
       and (p_draw_type = 'combined' or r.fuel_type = p_draw_type)
       and (p_from is null or (r.created_at at time zone 'Asia/Kolkata')::date >= p_from)
       and (p_to   is null or (r.created_at at time zone 'Asia/Kolkata')::date <= p_to)
       and (v_policy <> 'exclude_winning_entries'
            or not exists (select 1 from public.draw_history d where d.winning_registration_id = r.id))
       and (v_policy <> 'exclude_winner_mobiles'
            or not exists (select 1 from public.draw_history d where d.winner_mobile = r.mobile_number))
     order by r.fuel_type desc, r.entry_seq;   -- petrol (PET) first, then diesel; deterministic
end $$;

create or replace function public.draw_eligible_count(
  p_draw_type text,
  p_from date default null,
  p_to   date default null
)
returns integer
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  return (select count(*)::integer from public.eligible_entries(p_draw_type, p_from, p_to));
end $$;

-- Unbiased cryptographically secure integer in [0, n) using pgcrypto's CSPRNG
-- and rejection sampling.
create or replace function public.secure_random_index(n integer)
returns table (idx integer, raw_value bigint)
language plpgsql volatile
set search_path = public
as $$
declare
  v_space  constant numeric := 72057594037927936;  -- 2^56
  v_limit  numeric;
  v_r      bigint;
begin
  if n is null or n < 1 then
    raise exception 'n must be >= 1';
  end if;
  v_limit := floor(v_space / n) * n;
  loop
    v_r := ('x' || encode(extensions.gen_random_bytes(7), 'hex'))::bit(56)::bigint;
    exit when v_r < v_limit;
  end loop;
  return query select (v_r % n)::integer, v_r;
end $$;

-- Draws up to p_winner_count winners (1st prize, 2nd prize, ...) in ONE
-- transaction. Each prize is picked uniformly from the entries still in the
-- running (sampling without replacement); with p_one_prize_per_customer the
-- other entries of an already-picked mobile number leave the running too.
-- The same p_request_id always returns the same winners (no duplicate draws).
create or replace function public.run_lucky_draw(
  p_draw_type     text,
  p_request_id    uuid,
  p_winner_count  integer default 1,
  p_prize_labels  text[]  default null,
  p_one_prize_per_customer boolean default true,
  p_from date default null,
  p_to   date default null
)
returns setof public.draw_history
language plpgsql security definer
set search_path = public
as $$
declare
  v_ids        uuid[];
  v_numbers    text[];
  v_mobiles    text[];
  v_n          integer;
  v_policy     text;
  v_hash       text;
  v_taken      boolean[];
  v_won_mob    text[] := '{}';
  v_cand       integer[];
  v_pick       integer;
  v_idx        integer;
  v_raw        bigint;
  v_winner     public.registrations;
  v_row        public.draw_history;
  v_email      text;
  v_rank       integer;
  v_label      text;
  v_summary    jsonb := '[]'::jsonb;
  i            integer;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'REQUEST_ID_REQUIRED' using errcode = 'P0001';
  end if;
  if p_winner_count is null or p_winner_count < 1 or p_winner_count > 10 then
    raise exception 'INVALID_WINNER_COUNT' using errcode = 'P0001';
  end if;

  -- Only one draw at a time; repeated submissions return the original result.
  perform pg_advisory_xact_lock(hashtext('shravan_lucky_draw'));
  if exists (select 1 from public.draw_history where request_id = p_request_id) then
    return query select * from public.draw_history where request_id = p_request_id order by prize_rank;
    return;
  end if;

  select array_agg(e.id order by e.fuel_type desc, e.entry_seq),
         array_agg(e.entry_number order by e.fuel_type desc, e.entry_seq),
         array_agg(e.mobile_number order by e.fuel_type desc, e.entry_seq)
    into v_ids, v_numbers, v_mobiles
    from public.eligible_entries(p_draw_type, p_from, p_to) e;

  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then
    raise exception 'NO_ELIGIBLE_ENTRIES' using errcode = 'P0001';
  end if;

  select coalesce(draw_configuration->>'previous_winner_policy', 'allow_all')
    into v_policy from public.admin_settings where id;
  v_hash  := encode(extensions.digest(array_to_string(v_numbers, ','), 'sha256'), 'hex');
  v_email := (select email from auth.users where id = auth.uid());
  v_taken := array_fill(false, array[v_n]);

  for v_rank in 1 .. p_winner_count loop
    -- positions (1-based) still in the running
    v_cand := '{}';
    for i in 1 .. v_n loop
      if not v_taken[i] and (not coalesce(p_one_prize_per_customer, true) or not (v_mobiles[i] = any (v_won_mob))) then
        v_cand := v_cand || i;
      end if;
    end loop;
    if coalesce(array_length(v_cand, 1), 0) = 0 then
      raise exception 'NOT_ENOUGH_ELIGIBLE:%', v_rank - 1 using errcode = 'P0001';
    end if;

    select s.idx, s.raw_value into v_pick, v_raw from public.secure_random_index(array_length(v_cand, 1)) s;
    v_idx := v_cand[v_pick + 1];
    v_taken[v_idx] := true;
    v_won_mob := v_won_mob || v_mobiles[v_idx];
    select * into v_winner from public.registrations where id = v_ids[v_idx];

    v_label := nullif(btrim(coalesce(p_prize_labels[v_rank], '')), '');
    if v_label is null then
      v_label := v_rank || (case v_rank when 1 then 'st' when 2 then 'nd' when 3 then 'rd' else 'th' end) || ' Prize';
    end if;

    insert into public.draw_history (
      request_id, prize_rank, draw_type, winning_registration_id, winning_entry_number, winner_name,
      winner_mobile, winner_fuel_type, prize_label, eligible_entry_count, eligible_snapshot,
      snapshot_sha256, draw_metadata, conducted_by, conducted_by_email
    ) values (
      p_request_id, v_rank, p_draw_type, v_winner.id, v_winner.entry_number, v_winner.customer_name,
      v_winner.mobile_number, v_winner.fuel_type, v_label, v_n, v_numbers, v_hash,
      jsonb_build_object(
        'random_source', 'pgcrypto gen_random_bytes (CSPRNG), 56-bit, rejection sampling',
        'random_value', v_raw::text,
        'selected_index', v_idx - 1,
        'candidates_at_pick', array_length(v_cand, 1),
        'winners_in_draw', p_winner_count,
        'one_prize_per_customer', coalesce(p_one_prize_per_customer, true),
        'previous_winner_policy', v_policy,
        'date_from', p_from,
        'date_to', p_to,
        'snapshot_order', 'fuel_type (petrol first), then entry sequence'
      ),
      auth.uid(), v_email
    )
    returning * into v_row;

    v_summary := v_summary || jsonb_build_object('rank', v_rank, 'prize', v_label,
                                                 'entry', v_row.winning_entry_number, 'draw_number', v_row.draw_number);
    return next v_row;
  end loop;

  perform public.write_audit('lucky_draw', jsonb_build_object(
    'request_id', p_request_id, 'draw_type', p_draw_type, 'eligible_entry_count', v_n, 'winners', v_summary));
end $$;

-- Exclude/include an entry from future draws (entry itself is never deleted).
create or replace function public.set_entry_disqualified(
  p_registration_id uuid,
  p_disqualified boolean,
  p_reason text default null
)
returns public.registrations
language plpgsql security definer
set search_path = public
as $$
declare
  r public.registrations;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  update public.registrations
     set is_disqualified = p_disqualified,
         disqualified_reason = case when p_disqualified then nullif(btrim(p_reason), '') else null end
   where id = p_registration_id
  returning * into r;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform public.write_audit(case when p_disqualified then 'entry_disqualified' else 'entry_requalified' end,
    jsonb_build_object('registration_id', r.id, 'entry_number', r.entry_number, 'reason', p_reason));
  return r;
end $$;

-- Lets the dashboard record client-side actions (exports, QR downloads...).
create or replace function public.log_admin_action(p_action text, p_details jsonb default '{}'::jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  if p_action !~ '^[a-z_]{3,40}$' then
    raise exception 'INVALID_ACTION' using errcode = 'P0001';
  end if;
  perform public.write_audit('ui_' || p_action, p_details);
end $$;

-- =============================================================================
-- Dashboard statistics (IST)
-- =============================================================================
create or replace function public.get_dashboard_stats(p_days integer default 30)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  today      date := public.ist_today();
  week_start date := date_trunc('week', today)::date;        -- Monday
  month_start date := date_trunc('month', today)::date;
  v_days     integer := least(greatest(coalesce(p_days, 30), 7), 366);
  v_result   jsonb;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;

  with r as (
    select fuel_type, mobile_number, registration_source, sms_status,
           (created_at at time zone 'Asia/Kolkata')::date as d
      from public.registrations
  )
  select jsonb_build_object(
    'total',          count(*),
    'petrol',         count(*) filter (where fuel_type = 'petrol'),
    'diesel',         count(*) filter (where fuel_type = 'diesel'),
    'unique_mobiles', count(distinct mobile_number),
    'today',          count(*) filter (where d = today),
    'this_week',      count(*) filter (where d >= week_start),
    'this_month',     count(*) filter (where d >= month_start),
    'online',         count(*) filter (where registration_source = 'online'),
    'manual',         count(*) filter (where registration_source = 'manual'),
    'sms_failed',     count(*) filter (where sms_status = 'failed'),
    'sms_delivered',  count(*) filter (where sms_status = 'delivered'),
    'sms_sent',       count(*) filter (where sms_status = 'sent')
  ) into v_result
  from r;

  v_result := v_result || jsonb_build_object(
    'winners', (select count(*) from public.draw_history),
    'counters', (select jsonb_object_agg(fuel_type, current_number) from public.entry_counters),
    'daily', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'day', g.day, 'petrol', coalesce(x.petrol, 0), 'diesel', coalesce(x.diesel, 0),
               'total', coalesce(x.petrol, 0) + coalesce(x.diesel, 0)) order by g.day), '[]'::jsonb)
        from generate_series(today - (v_days - 1), today, interval '1 day') as g(day)
        left join (
          select (created_at at time zone 'Asia/Kolkata')::date as day,
                 count(*) filter (where fuel_type = 'petrol') as petrol,
                 count(*) filter (where fuel_type = 'diesel') as diesel
            from public.registrations
           where created_at >= ((today - (v_days - 1))::timestamp at time zone 'Asia/Kolkata')
           group by 1
        ) x on x.day = g.day::date
    )
  );
  return v_result;
end $$;

-- =============================================================================
-- Row Level Security
-- Public (anon) users get NO table access at all. Authenticated users only see
-- data when listed in admin_users. All writes happen through the functions
-- above or the Edge Functions (service role).
-- =============================================================================
alter table public.admin_users     enable row level security;
alter table public.entry_counters  enable row level security;
alter table public.registrations   enable row level security;
alter table public.draw_history    enable row level security;
alter table public.sms_logs        enable row level security;
alter table public.admin_settings  enable row level security;
alter table public.audit_logs      enable row level security;
alter table public.rate_limits     enable row level security;

create policy admin_users_self on public.admin_users
  for select to authenticated using (user_id = auth.uid());
create policy entry_counters_admin_read on public.entry_counters
  for select to authenticated using (public.is_admin());
create policy registrations_admin_read on public.registrations
  for select to authenticated using (public.is_admin());
create policy draw_history_admin_read on public.draw_history
  for select to authenticated using (public.is_admin());
create policy sms_logs_admin_read on public.sms_logs
  for select to authenticated using (public.is_admin());
create policy admin_settings_admin_read on public.admin_settings
  for select to authenticated using (public.is_admin());
create policy admin_settings_admin_update on public.admin_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy audit_logs_admin_read on public.audit_logs
  for select to authenticated using (public.is_admin());
-- rate_limits: no policies (service role only)

-- Table privileges (defence in depth on top of RLS)
revoke all on all tables in schema public from anon, authenticated;
grant select on public.admin_users, public.entry_counters, public.registrations,
                public.draw_history, public.sms_logs, public.admin_settings,
                public.audit_logs to authenticated;
grant update (campaign_name, campaign_status, campaign_start_date, campaign_end_date,
              prize_description, draw_date, announcement_text, closed_message,
              draw_configuration, sms_settings)
  on public.admin_settings to authenticated;

-- Function privileges: Postgres grants EXECUTE to PUBLIC by default — revoke it.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.get_public_campaign() to anon, authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.draw_eligible_count(text, date, date) to authenticated;
grant execute on function public.run_lucky_draw(text, uuid, integer, text[], boolean, date, date) to authenticated;
grant execute on function public.set_entry_disqualified(uuid, boolean, text) to authenticated;
grant execute on function public.log_admin_action(text, jsonb) to authenticated;
grant execute on function public.get_dashboard_stats(integer) to authenticated;

grant execute on function public.create_registration(text, text, text, text, uuid, uuid) to service_role;
grant execute on function public.refresh_registration_sms_status(uuid) to service_role;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
grant execute on function public.registration_state() to service_role;
grant execute on function public.get_public_campaign() to service_role;

-- Functions created later should not be callable by anon by default.
alter default privileges in schema public revoke execute on functions from public, anon;

-- =============================================================================
-- Realtime: live dashboard (RLS still applies to subscribers).
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.registrations, public.draw_history, public.sms_logs;
  end if;
end $$;

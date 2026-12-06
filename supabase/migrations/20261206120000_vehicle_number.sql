-- =============================================================================
-- Vehicle number on every entry.
-- Stored compact and upper-case (e.g. MH12AB1234, 22BH1234AA). Required for new
-- registrations; the column is nullable only so earlier rows stay valid.
-- =============================================================================

alter table public.registrations
  add column vehicle_number text
  check (vehicle_number is null or (
         char_length(vehicle_number) between 6 and 11
         and vehicle_number ~ '^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$'));

create index registrations_vehicle_idx on public.registrations (vehicle_number);

-- Winners keep the vehicle number too (checked when the prize is collected).
alter table public.draw_history add column winner_vehicle_number text;

create or replace function public.draw_history_fill_vehicle()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select r.vehicle_number into new.winner_vehicle_number
    from public.registrations r where r.id = new.winning_registration_id;
  return new;
end $$;

create trigger draw_history_fill_vehicle before insert on public.draw_history
  for each row execute function public.draw_history_fill_vehicle();

-- The vehicle number is as permanent as the name and mobile number.
create or replace function public.registrations_guard()
returns trigger language plpgsql as $$
begin
  if new.id is distinct from old.id
     or new.entry_number is distinct from old.entry_number
     or new.entry_seq is distinct from old.entry_seq
     or new.fuel_type is distinct from old.fuel_type
     or new.customer_name is distinct from old.customer_name
     or new.mobile_number is distinct from old.mobile_number
     or new.vehicle_number is distinct from old.vehicle_number
     or new.registration_source is distinct from old.registration_source
     or new.client_request_id is distinct from old.client_request_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Registration details and entry numbers cannot be changed';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- create_registration gains p_vehicle (return type changes, so drop + create).
drop function public.create_registration(text, text, text, text, uuid, uuid);

create function public.create_registration(
  p_name   text,
  p_mobile text,
  p_fuel   text,
  p_source text default 'online',
  p_actor  uuid default null,
  p_request_id uuid default null,
  p_vehicle text default null
)
returns table (
  id uuid,
  entry_number text,
  customer_name text,
  mobile_number text,
  vehicle_number text,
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
  v_name    text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_mobile  text := regexp_replace(coalesce(p_mobile, ''), '\D', '', 'g');
  v_vehicle text := upper(regexp_replace(coalesce(p_vehicle, ''), '[^A-Za-z0-9]', '', 'g'));
  v_fuel    text := lower(btrim(coalesce(p_fuel, '')));
  v_source  text := lower(btrim(coalesce(p_source, 'online')));
  v_open    boolean;
  v_reason  text;
  v_seq     integer;
  v_prefix  text;
  v_entry   text;
  r         public.registrations;
begin
  -- A retried submit (same request id) returns the entry already created.
  if p_request_id is not null then
    select * into r from public.registrations x where x.client_request_id = p_request_id;
    if found then
      return query select r.id, r.entry_number, r.customer_name, r.mobile_number, r.vehicle_number, r.fuel_type,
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
  if char_length(v_vehicle) not between 6 and 11
     or v_vehicle !~ '^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$' then
    raise exception 'INVALID_VEHICLE' using errcode = 'P0001';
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
      (entry_number, entry_seq, customer_name, mobile_number, vehicle_number, fuel_type, registration_source, client_request_id)
    values (v_entry, v_seq, v_name, v_mobile, v_vehicle, v_fuel, v_source, p_request_id)
    returning reg.* into r;
  exception when unique_violation then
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

  return query select r.id, r.entry_number, r.customer_name, r.mobile_number, r.vehicle_number, r.fuel_type,
                      r.registration_source, r.sms_status, r.created_at, true;
end $$;

revoke execute on function public.create_registration(text, text, text, text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_registration(text, text, text, text, uuid, uuid, text) to service_role;
revoke execute on function public.draw_history_fill_vehicle() from public, anon, authenticated;

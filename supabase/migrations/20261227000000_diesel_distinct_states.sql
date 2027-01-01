-- =============================================================================
-- Diesel draws: every winner of one draw comes from a different state.
-- The state is read from the vehicle number: its first two letters
-- (MH12AB1234 -> MH). Bharat-series plates (22BH1234AA) count as one group, BH.
-- Diesel entries without a vehicle number (only rows made before vehicle
-- numbers were required) cannot prove a state, so they cannot win a diesel
-- prize; they stay in the eligible list and its fingerprint.
-- Petrol and combined draws are unchanged.
-- =============================================================================

create or replace function public.vehicle_state(p_vehicle text)
returns text
language sql immutable
as $$
  select case
    when p_vehicle is null or p_vehicle = '' then null
    when p_vehicle ~ '^[0-9]{2}BH' then 'BH'
    else left(p_vehicle, 2)
  end;
$$;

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
  v_states     text[];
  v_n          integer;
  v_policy     text;
  v_hash       text;
  v_taken      boolean[];
  v_won_mob    text[] := '{}';
  v_won_state  text[] := '{}';
  v_by_state   boolean := (p_draw_type = 'diesel');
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
         array_agg(e.mobile_number order by e.fuel_type desc, e.entry_seq),
         array_agg(public.vehicle_state(e.vehicle_number) order by e.fuel_type desc, e.entry_seq)
    into v_ids, v_numbers, v_mobiles, v_states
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
      if not v_taken[i]
         and (not coalesce(p_one_prize_per_customer, true) or not (v_mobiles[i] = any (v_won_mob)))
         and (not v_by_state or (v_states[i] is not null and not (v_states[i] = any (v_won_state)))) then
        v_cand := v_cand || i;
      end if;
    end loop;
    if coalesce(array_length(v_cand, 1), 0) = 0 then
      if v_by_state then
        raise exception 'NOT_ENOUGH_STATES:%', v_rank - 1 using errcode = 'P0001';
      end if;
      raise exception 'NOT_ENOUGH_ELIGIBLE:%', v_rank - 1 using errcode = 'P0001';
    end if;

    select s.idx, s.raw_value into v_pick, v_raw from public.secure_random_index(array_length(v_cand, 1)) s;
    v_idx := v_cand[v_pick + 1];
    v_taken[v_idx] := true;
    v_won_mob := v_won_mob || v_mobiles[v_idx];
    if v_states[v_idx] is not null then
      v_won_state := v_won_state || v_states[v_idx];
    end if;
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
        'one_winner_per_state', v_by_state,
        'winner_state', v_states[v_idx],
        'previous_winner_policy', v_policy,
        'date_from', p_from,
        'date_to', p_to,
        'snapshot_order', 'fuel_type (petrol first), then entry sequence'
      ),
      auth.uid(), v_email
    )
    returning * into v_row;

    v_summary := v_summary || jsonb_build_object('rank', v_rank, 'prize', v_label, 'state', v_states[v_idx],
                                                 'entry', v_row.winning_entry_number, 'draw_number', v_row.draw_number);
    return next v_row;
  end loop;

  perform public.write_audit('lucky_draw', jsonb_build_object(
    'request_id', p_request_id, 'draw_type', p_draw_type, 'eligible_entry_count', v_n, 'winners', v_summary));
end $$;

-- How many different states the eligible diesel entries come from (shown on
-- the draw page, so the admin knows before starting whether 3 are possible).
create or replace function public.draw_state_count(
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
  return (select count(distinct public.vehicle_state(e.vehicle_number))::integer
            from public.eligible_entries(p_draw_type, p_from, p_to) e);
end $$;

revoke execute on function public.draw_state_count(text, date, date) from public, anon;
grant execute on function public.draw_state_count(text, date, date) to authenticated;
revoke execute on function public.vehicle_state(text) from public, anon, authenticated;

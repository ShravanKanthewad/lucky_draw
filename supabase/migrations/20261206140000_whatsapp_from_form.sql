-- =============================================================================
-- WhatsApp from the registration form's success screen (staff at the counter
-- enter customers in the public form, then tap "Send on WhatsApp").
-- =============================================================================

-- The public campaign info now carries the WhatsApp confirmation text
-- (it is the message customers receive, so it is not private).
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
    'closed_message', s.closed_message,
    'whatsapp_text', nullif(btrim(coalesce(s.sms_settings->>'whatsapp_text', '')), '')
  )
  from public.admin_settings s, public.registration_state() st
  where s.id;
$$;

-- Records that WhatsApp was opened for a registration made moments ago.
-- Callable from the public form, but only with the registration's id (a random
-- UUID returned only to the device that created it) and only within 2 hours.
create or replace function public.log_whatsapp_from_form(p_registration_id uuid)
returns boolean
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.whatsapp_log (registration_id, kind, action, mobile_number)
  select r.id, 'confirmation', 'opened', r.mobile_number
    from public.registrations r
   where r.id = p_registration_id
     and r.created_at > now() - interval '2 hours';
  return found;
end $$;

revoke execute on function public.log_whatsapp_from_form(uuid) from public;
grant execute on function public.log_whatsapp_from_form(uuid) to anon, authenticated;

import type { Db } from './supabase.ts';
import {
  buildFlowPayload,
  buildWinnerPayload,
  fuelLabel,
  interpretSendResponse,
  MSG91_FLOW_URL,
  renderPreview,
  renderWinnerPreview,
  resolveSmsSettings,
  type SmsSettings,
  type SmsVariables,
} from './msg91.ts';

export interface RegistrationForSms {
  id: string;
  entry_number: string;
  customer_name: string;
  mobile_number: string;
  fuel_type: string;
}

export interface DrawForSms {
  id: string;
  winning_registration_id: string;
  winning_entry_number: string;
  winner_name: string;
  winner_mobile: string;
  prize_label: string | null;
  prize_rank: number;
}

export type SmsResult =
  | { status: 'not_configured'; reason: string }
  | { status: 'skipped'; reason: string }
  | { status: 'sent' | 'failed'; logId: string; providerMessageId: string | null; error: string | null };

export async function loadSmsSettings(db: Db): Promise<SmsSettings> {
  const { data } = await db.from('admin_settings').select('sms_settings').eq('id', true).single();
  return resolveSmsSettings(data?.sms_settings);
}

export function smsConfigProblem(settings: SmsSettings): string | null {
  if (!Deno.env.get('MSG91_AUTH_KEY')) return 'MSG91_AUTH_KEY secret is not set';
  if (!settings.enabled) return 'SMS is turned off in Settings';
  if (!settings.template_id) return 'MSG91 template ID is not set in Settings';
  return null;
}

export function winnerSmsProblem(settings: SmsSettings): string | null {
  if (!Deno.env.get('MSG91_AUTH_KEY')) return 'MSG91_AUTH_KEY secret is not set';
  if (!settings.enabled) return 'SMS is turned off in Settings';
  if (!settings.winner_template_id) return 'Winner SMS template ID is not set in Settings';
  return null;
}

async function callMsg91(payload: unknown) {
  try {
    const res = await fetch(MSG91_FLOW_URL, {
      method: 'POST',
      headers: {
        authkey: Deno.env.get('MSG91_AUTH_KEY')!,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch { /* keep raw text */ }
    return { outcome: interpretSendResponse(res.status, body), response: { http_status: res.status, body } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      outcome: { status: 'failed' as const, providerMessageId: null, error: `Network error: ${msg}` },
      response: { error: msg },
    };
  }
}

/** Records one attempt in sms_logs, calls MSG91 and stores the outcome. */
async function sendAndLog(
  db: Db,
  log: { registration_id: string | null; draw_id?: string | null; kind: 'confirmation' | 'winner' | 'test'; mobile_number: string; message_preview: string; attempt: number },
  payload: unknown,
): Promise<SmsResult> {
  const { data: row, error } = await db.from('sms_logs').insert({
    ...log,
    provider: 'msg91',
    delivery_status: 'sending',
    is_test: log.kind === 'test',
  }).select('id').single();
  if (error || !row) throw error ?? new Error('could not create sms log');
  if (log.kind === 'confirmation') await db.rpc('refresh_registration_sms_status', { p_registration_id: log.registration_id });

  const { outcome, response } = await callMsg91(payload);
  await db.from('sms_logs').update({
    delivery_status: outcome.status,
    provider_message_id: outcome.providerMessageId,
    error_message: outcome.error,
    provider_response: response,
    updated_at: new Date().toISOString(),
  }).eq('id', row.id);
  if (log.kind === 'confirmation') await db.rpc('refresh_registration_sms_status', { p_registration_id: log.registration_id });
  return { status: outcome.status, logId: row.id, providerMessageId: outcome.providerMessageId, error: outcome.error };
}

/**
 * Sends the registration confirmation SMS. Never throws and never deletes or
 * rolls back the registration.
 */
export async function sendRegistrationSms(db: Db, reg: RegistrationForSms): Promise<SmsResult> {
  try {
    const settings = await loadSmsSettings(db);
    const problem = smsConfigProblem(settings);
    if (problem) {
      await db.from('registrations').update({ sms_status: 'not_configured' })
        .eq('id', reg.id).in('sms_status', ['pending', 'not_configured']);
      return { status: 'not_configured', reason: problem };
    }
    const { count } = await db.from('sms_logs').select('id', { count: 'exact', head: true })
      .eq('registration_id', reg.id).eq('kind', 'confirmation');
    const vars: SmsVariables = { name: reg.customer_name, fuel: fuelLabel(reg.fuel_type), entry: reg.entry_number };
    return await sendAndLog(
      db,
      { registration_id: reg.id, kind: 'confirmation', mobile_number: reg.mobile_number, message_preview: renderPreview(settings, vars), attempt: (count ?? 0) + 1 },
      buildFlowPayload(settings, reg.mobile_number, vars),
    );
  } catch (e) {
    console.error('sendRegistrationSms failed', e);
    await db.from('registrations').update({ sms_status: 'failed' }).eq('id', reg.id).neq('sms_status', 'delivered');
    return { status: 'failed', logId: '', providerMessageId: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Sends the "you have won" SMS for one winner. Skips if already sent unless `force`. */
export async function sendWinnerSms(db: Db, draw: DrawForSms, force = false): Promise<SmsResult> {
  try {
    const settings = await loadSmsSettings(db);
    const problem = winnerSmsProblem(settings);
    if (problem) return { status: 'not_configured', reason: problem };

    const { data: previous } = await db.from('sms_logs').select('delivery_status').eq('draw_id', draw.id).eq('kind', 'winner');
    if (!force && (previous ?? []).some((p) => p.delivery_status !== 'failed')) {
      return { status: 'skipped', reason: 'Winner SMS already sent' };
    }
    const prize = draw.prize_label || `Prize ${draw.prize_rank}`;
    const vars = { name: draw.winner_name, entry: draw.winning_entry_number, prize };
    return await sendAndLog(
      db,
      {
        registration_id: draw.winning_registration_id,
        draw_id: draw.id,
        kind: 'winner',
        mobile_number: draw.winner_mobile,
        message_preview: renderWinnerPreview(settings, vars),
        attempt: (previous?.length ?? 0) + 1,
      },
      buildWinnerPayload(settings, draw.winner_mobile, vars),
    );
  } catch (e) {
    console.error('sendWinnerSms failed', e);
    return { status: 'failed', logId: '', providerMessageId: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Sends a test SMS of either template (not tied to a registration). */
export async function sendTestSms(db: Db, mobile: string, which: 'confirmation' | 'winner' = 'confirmation'): Promise<SmsResult> {
  const settings = await loadSmsSettings(db);
  if (!Deno.env.get('MSG91_AUTH_KEY')) return { status: 'not_configured', reason: 'MSG91_AUTH_KEY secret is not set' };
  if (which === 'winner') {
    if (!settings.winner_template_id) return { status: 'not_configured', reason: 'Winner SMS template ID is not set' };
    const vars = { name: 'Test Customer', entry: 'PET-TEST', prize: '1st Prize' };
    return await sendAndLog(
      db,
      { registration_id: null, kind: 'test', mobile_number: mobile, message_preview: renderWinnerPreview(settings, vars), attempt: 1 },
      buildWinnerPayload(settings, mobile, vars),
    );
  }
  if (!settings.template_id) return { status: 'not_configured', reason: 'MSG91 template ID is not set' };
  const vars: SmsVariables = { name: 'Test Customer', fuel: 'Petrol', entry: 'PET-TEST' };
  return await sendAndLog(
    db,
    { registration_id: null, kind: 'test', mobile_number: mobile, message_preview: renderPreview(settings, vars), attempt: 1 },
    buildFlowPayload(settings, mobile, vars),
  );
}

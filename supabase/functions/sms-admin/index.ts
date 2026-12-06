// POST /functions/v1/sms-admin   (admin session required)
// { action: "status" }                         -> configuration check
// { action: "retry", registration_id }        -> resend one confirmation SMS
// { action: "retry_failed" }                   -> resend all failed / unsent confirmations (max 200 per call)
// { action: "test", mobile, which }            -> send a test SMS ("confirmation" | "winner")
// { action: "winner_sms", draw_ids, force? }   -> send "you have won" SMS to these winners
import { json, preflight, readJson } from '../_shared/http.ts';
import { audit, getAdmin, serviceClient } from '../_shared/supabase.ts';
import { loadSmsSettings, sendRegistrationSms, sendTestSms, sendWinnerSms, smsConfigProblem, winnerSmsProblem } from '../_shared/sms.ts';
import { isValidIndianMobile, normalizeMobile } from '../_shared/validation.ts';

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const db = serviceClient();
  const admin = await getAdmin(req, db);
  if (!admin) return json({ error: 'Not authorised', code: 'NOT_AUTHORIZED' }, 401);

  const body = await readJson(req);
  const action = String(body.action ?? '');

  if (action === 'status') {
    const settings = await loadSmsSettings(db);
    const projectUrl = Deno.env.get('SUPABASE_URL') ?? '';
    return json({
      auth_key_configured: Boolean(Deno.env.get('MSG91_AUTH_KEY')),
      webhook_token_configured: Boolean(Deno.env.get('MSG91_WEBHOOK_TOKEN')),
      webhook_url: `${projectUrl}/functions/v1/sms-webhook?token=<MSG91_WEBHOOK_TOKEN>`,
      enabled: settings.enabled,
      template_id_set: Boolean(settings.template_id),
      winner_template_id_set: Boolean(settings.winner_template_id),
      ready: smsConfigProblem(settings) === null,
      problem: smsConfigProblem(settings),
      winner_ready: winnerSmsProblem(settings) === null,
      winner_problem: winnerSmsProblem(settings),
    });
  }

  if (action === 'retry') {
    const id = String(body.registration_id ?? '');
    const { data: reg } = await db.from('registrations')
      .select('id, entry_number, customer_name, mobile_number, fuel_type, sms_status').eq('id', id).maybeSingle();
    if (!reg) return json({ error: 'Registration not found' }, 404);
    if (reg.sms_status === 'delivered') return json({ error: 'This SMS was already delivered.' }, 409);
    const result = await sendRegistrationSms(db, reg);
    await audit(db, 'sms_retry', { registration_id: id, entry_number: reg.entry_number, result: result.status }, admin);
    return json({ result });
  }

  if (action === 'retry_failed') {
    const settings = await loadSmsSettings(db);
    const problem = smsConfigProblem(settings);
    if (problem) return json({ error: `SMS is not ready: ${problem}` }, 400);
    const { data: regs } = await db.from('registrations')
      .select('id, entry_number, customer_name, mobile_number, fuel_type')
      .in('sms_status', ['failed', 'not_configured', 'pending'])
      .order('created_at', { ascending: true })
      .limit(200);
    const summary = { attempted: 0, sent: 0, failed: 0 };
    for (const reg of regs ?? []) {
      const r = await sendRegistrationSms(db, reg);
      summary.attempted++;
      if (r.status === 'sent') summary.sent++;
      else summary.failed++;
    }
    await audit(db, 'sms_retry_bulk', summary, admin);
    return json({ summary, more_remaining: (regs?.length ?? 0) === 200 });
  }

  if (action === 'test') {
    const mobile = normalizeMobile(body.mobile);
    if (!isValidIndianMobile(mobile)) return json({ error: 'Enter a valid 10-digit mobile number.' }, 400);
    const which = body.which === 'winner' ? 'winner' : 'confirmation';
    const result = await sendTestSms(db, mobile, which);
    await audit(db, 'sms_test', { mobile: `XXXXXX${mobile.slice(-4)}`, template: which, result: result.status }, admin);
    return json({ result });
  }

  if (action === 'winner_sms') {
    const ids = Array.isArray(body.draw_ids) ? body.draw_ids.map(String).slice(0, 20) : [];
    if (!ids.length) return json({ error: 'No winners given' }, 400);
    const { data: draws, error } = await db.from('draw_history')
      .select('id, winning_registration_id, winning_entry_number, winner_name, winner_mobile, prize_label, prize_rank')
      .in('id', ids).order('prize_rank');
    if (error) return json({ error: error.message }, 500);
    const results: Record<string, unknown> = {};
    for (const d of draws ?? []) results[d.id] = await sendWinnerSms(db, d, body.force === true);
    await audit(db, 'winner_sms', {
      winners: (draws ?? []).map((d) => ({ entry: d.winning_entry_number, result: (results[d.id] as { status: string }).status })),
    }, admin);
    return json({ results });
  }

  return json({ error: 'Unknown action' }, 400);
});

// MSG91 delivery-report webhook.
// Configure in MSG91:  https://<project>.supabase.co/functions/v1/sms-webhook?token=<MSG91_WEBHOOK_TOKEN>
// Only this endpoint can mark an SMS as "delivered".
import { serviceClient } from '../_shared/supabase.ts';
import { parseDeliveryReports } from '../_shared/msg91.ts';

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readPayload(req: Request, url: URL): Promise<unknown> {
  const text = await req.text();
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  if (text.trim()) {
    try {
      return JSON.parse(text);
    } catch {
      return Object.fromEntries(new URLSearchParams(text));
    }
  }
  // GET-style webhooks put everything in the query string.
  const q = Object.fromEntries(url.searchParams);
  delete q.token;
  return q;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const expected = Deno.env.get('MSG91_WEBHOOK_TOKEN') ?? '';
  const given = url.searchParams.get('token') ?? '';
  if (!expected || !safeEqual(given, expected)) {
    return new Response('forbidden', { status: 403 });
  }

  const payload = await readPayload(req, url);
  const reports = parseDeliveryReports(payload);
  const db = serviceClient();
  let updated = 0;

  for (const r of reports) {
    const { data: logs } = await db.from('sms_logs').select('id, registration_id, delivery_status')
      .eq('provider_message_id', r.requestId);
    let matches = logs ?? [];
    if (matches.length > 1 && r.mobile) {
      const m = r.mobile.replace(/\D/g, '').slice(-10);
      const { data: byMobile } = await db.from('sms_logs').select('id, registration_id, delivery_status')
        .eq('provider_message_id', r.requestId).eq('mobile_number', m);
      if (byMobile?.length) matches = byMobile;
    }
    for (const log of matches) {
      // Never downgrade a confirmed delivery; ignore interim "sent" reports.
      if (log.delivery_status === 'delivered' || r.status === 'sent') {
        await db.from('sms_logs').update({ provider_status: r.rawStatus, updated_at: new Date().toISOString() }).eq('id', log.id);
        continue;
      }
      await db.from('sms_logs').update({
        delivery_status: r.status,
        provider_status: r.rawStatus,
        error_message: r.status === 'failed' ? `Provider reported: ${r.rawStatus}` : null,
        updated_at: new Date().toISOString(),
      }).eq('id', log.id);
      if (log.registration_id) {
        await db.rpc('refresh_registration_sms_status', { p_registration_id: log.registration_id });
      }
      updated++;
    }
  }

  return new Response(JSON.stringify({ received: reports.length, updated }), {
    headers: { 'Content-Type': 'application/json' },
  });
});

// MSG91 helpers — pure functions (no network), unit-tested in Node.
// Send API:  POST https://control.msg91.com/api/v5/flow   (header: authkey)
// Body:      { template_id, short_url: "0", recipients: [{ mobiles: "91XXXXXXXXXX", <var>: <value> }] }
// Response:  { "type": "success", "message": "<request id>" }  |  { "type": "error", "message": "..." }

export const MSG91_FLOW_URL = 'https://control.msg91.com/api/v5/flow';

export interface SmsSettings {
  enabled: boolean;
  template_id: string;      // MSG91 template / flow id (linked to the DLT-approved template)
  sender_id: string;        // DLT-registered 6-letter sender (header) id — informational, set on the MSG91 template
  dlt_template_id: string;  // DLT template id — informational, set on the MSG91 template
  var_name: string;
  var_fuel: string;
  var_entry: string;
  template_text: string;    // preview text with {name} {fuel} {entry}
  // Winner announcement (separate DLT-approved template)
  winner_template_id: string;
  winner_var_name: string;
  winner_var_entry: string;
  winner_var_prize: string;
  winner_template_text: string; // preview text with {name} {entry} {prize}
}

export const DEFAULT_SMS_SETTINGS: SmsSettings = {
  enabled: false,
  template_id: '',
  sender_id: '',
  dlt_template_id: '',
  var_name: 'name',
  var_fuel: 'fuel',
  var_entry: 'entry',
  template_text:
    'Thank you for registering at Shravan Petrol Pump Lucky Draw! Name: {name} Fuel: {fuel} Your Entry Number: {entry} Best of luck!',
  winner_template_id: '',
  winner_var_name: 'name',
  winner_var_entry: 'entry',
  winner_var_prize: 'prize',
  winner_template_text:
    'Congratulations {name}! Your entry {entry} has WON {prize} in the Shravan Petrol Pump Lucky Draw. Please visit the pump with this SMS to collect your prize.',
};

export function resolveSmsSettings(raw: unknown): SmsSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (k: keyof SmsSettings) => (typeof r[k] === 'string' && (r[k] as string).trim() ? (r[k] as string).trim() : (DEFAULT_SMS_SETTINGS[k] as string));
  return {
    enabled: r.enabled === true,
    template_id: str('template_id') ?? '',
    sender_id: str('sender_id') ?? '',
    dlt_template_id: str('dlt_template_id') ?? '',
    var_name: str('var_name'),
    var_fuel: str('var_fuel'),
    var_entry: str('var_entry'),
    template_text: str('template_text'),
    winner_template_id: str('winner_template_id') ?? '',
    winner_var_name: str('winner_var_name'),
    winner_var_entry: str('winner_var_entry'),
    winner_var_prize: str('winner_var_prize'),
    winner_template_text: str('winner_template_text'),
  };
}

export interface SmsVariables {
  name: string;
  fuel: string;   // "Petrol" | "Diesel"
  entry: string;  // "PET-0001"
}

export function fuelLabel(fuel: string): string {
  return fuel === 'diesel' ? 'Diesel' : 'Petrol';
}

/** DLT templates cap variables at 30 chars; keep names safe and short. */
export function smsSafe(value: string, max = 30): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function buildFlowPayload(settings: SmsSettings, mobile10: string, vars: SmsVariables) {
  return {
    template_id: settings.template_id,
    short_url: '0',
    recipients: [
      {
        mobiles: `91${mobile10}`,
        [settings.var_name]: smsSafe(vars.name),
        [settings.var_fuel]: vars.fuel,
        [settings.var_entry]: vars.entry,
      },
    ],
  };
}

export interface WinnerVariables {
  name: string;
  entry: string;
  prize: string;
}

export function buildWinnerPayload(settings: SmsSettings, mobile10: string, vars: WinnerVariables) {
  return {
    template_id: settings.winner_template_id,
    short_url: '0',
    recipients: [
      {
        mobiles: `91${mobile10}`,
        [settings.winner_var_name]: smsSafe(vars.name),
        [settings.winner_var_entry]: vars.entry,
        [settings.winner_var_prize]: smsSafe(vars.prize),
      },
    ],
  };
}

export function renderWinnerPreview(settings: SmsSettings, vars: WinnerVariables): string {
  return settings.winner_template_text
    .replaceAll('{name}', smsSafe(vars.name))
    .replaceAll('{entry}', vars.entry)
    .replaceAll('{prize}', smsSafe(vars.prize));
}

export function renderPreview(settings: SmsSettings, vars: SmsVariables): string {
  return settings.template_text
    .replaceAll('{name}', smsSafe(vars.name))
    .replaceAll('{fuel}', vars.fuel)
    .replaceAll('{entry}', vars.entry);
}

export interface SendOutcome {
  status: 'sent' | 'failed';
  providerMessageId: string | null;
  error: string | null;
}

/** Interprets the HTTP status + body returned by the Flow API. "sent" means accepted, NOT delivered. */
export function interpretSendResponse(httpStatus: number, body: unknown): SendOutcome {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const type = String(b.type ?? '').toLowerCase();
  const message = typeof b.message === 'string' ? b.message : b.message != null ? JSON.stringify(b.message) : '';
  if (httpStatus >= 200 && httpStatus < 300 && type === 'success') {
    return { status: 'sent', providerMessageId: message || null, error: null };
  }
  return {
    status: 'failed',
    providerMessageId: null,
    error: message || `MSG91 responded with HTTP ${httpStatus}`,
  };
}

// ---------------------------------------------------------------------------
// Delivery reports (DLR) — MSG91 posts these to the configured webhook URL.
// The payload shape differs between the legacy push format and the newer
// webhook builder, so parsing is deliberately tolerant.
// ---------------------------------------------------------------------------

export type DeliveryStatus = 'delivered' | 'failed' | 'sent';

export interface DeliveryReport {
  requestId: string;
  mobile: string | null;
  status: DeliveryStatus;
  rawStatus: string;
}

const DELIVERED_CODES = new Set(['1']);
const FAILED_CODES = new Set(['2', '9', '16', '17', '25', '26']);

export function mapDeliveryStatus(raw: string): DeliveryStatus {
  const s = raw.trim().toUpperCase();
  if (DELIVERED_CODES.has(s)) return 'delivered';
  if (FAILED_CODES.has(s)) return 'failed';
  if (/UNDELIV|FAIL|REJECT|NDNC|DND|BLOCK|EXPIRE|INVALID|ERROR|BOUNCE/.test(s)) return 'failed';
  if (/DELIVER/.test(s)) return 'delivered';
  return 'sent';
}

const pick = (o: Record<string, unknown>, keys: string[]): string | null => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return null;
};

const REQ_KEYS = ['requestId', 'request_id', 'requestID', 'reqId', 'request-id', 'uuid'];
const STATUS_KEYS = ['desc', 'description', 'status', 'deliveryStatus', 'delivery_status', 'event', 'report_status'];
const MOBILE_KEYS = ['number', 'mobile', 'mobiles', 'telNum', 'customerNumber', 'to'];

export function parseDeliveryReports(payload: unknown): DeliveryReport[] {
  const out: DeliveryReport[] = [];
  const visit = (node: unknown, inheritedReq: string | null) => {
    if (typeof node === 'string') {
      const t = node.trim();
      if (t.startsWith('[') || t.startsWith('{')) {
        try {
          visit(JSON.parse(t), inheritedReq);
        } catch { /* not JSON */ }
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((n) => visit(n, inheritedReq));
      return;
    }
    if (!node || typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    const req = pick(o, REQ_KEYS) ?? inheritedReq;
    const nested = o.report ?? o.reports ?? o.data;
    if (nested && (Array.isArray(nested) || typeof nested === 'object' || typeof nested === 'string')) {
      const before = out.length;
      visit(nested, req);
      if (out.length > before) return;
    }
    const rawStatus = pick(o, STATUS_KEYS);
    if (req && rawStatus) {
      out.push({ requestId: req, mobile: pick(o, MOBILE_KEYS), status: mapDeliveryStatus(rawStatus), rawStatus });
    }
  };
  visit(payload, null);
  return out;
}

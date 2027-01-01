// All display formatting happens in Indian Standard Time.
const TZ = 'Asia/Kolkata';

const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
const shortTimeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true });
const isoDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

export const formatDate = (iso: string) => dateFmt.format(new Date(iso));
export const formatTime = (iso: string) => timeFmt.format(new Date(iso)).toUpperCase();
export const formatShortTime = (iso: string) => shortTimeFmt.format(new Date(iso)).toUpperCase();
export const formatDateTime = (iso: string) => `${formatDate(iso)}, ${formatTime(iso)} IST`;
/** YYYY-MM-DD in IST */
export const istDate = (iso: string | Date) => isoDateFmt.format(typeof iso === 'string' ? new Date(iso) : iso);
export const todayIst = () => istDate(new Date());

/** "2026-12-06" -> "06 Dec 2026" (date-only values, no timezone shift) */
export function formatPlainDate(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, day));
}

/** UTC range covering a whole IST calendar day. */
export function istDayRange(date: string): { from: string; to: string } {
  const start = new Date(`${date}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return { from: start.toISOString(), to: end.toISOString() };
}

export const maskMobile = (m: string) => (m.length >= 10 ? `${m.slice(0, 2)}XXXXXX${m.slice(-2)}` : m);
export const formatMobile = (m: string) => (m.length === 10 ? `${m.slice(0, 5)} ${m.slice(5)}` : m);
export const fuelLabel = (f: string) => (f === 'diesel' ? 'Diesel' : 'Petrol');
export const fuelLabelHi = (f: string) => (f === 'diesel' ? 'डीज़ल' : 'पेट्रोल');
export const drawTypeLabel = (t: string) => (t === 'combined' ? 'Combined' : fuelLabel(t));
export const nf = new Intl.NumberFormat('en-IN');

export function normalizeMobileInput(v: string): string {
  let d = v.replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}

export const isValidMobile = (m: string) => /^[6-9]\d{9}$/.test(m);
export const isValidName = (n: string) => {
  const t = n.trim().replace(/\s+/g, ' ');
  return [...t].length >= 2 && [...t].length <= 80 && /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(t);
};

// Vehicle numbers are stored compact and upper-case: MH12AB1234, 22BH1234AA.
const VEHICLE_RE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}|\d{2}BH\d{4}[A-Z]{1,2})$/;
export const normalizeVehicleInput = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11);
export const isValidVehicle = (v: string) => v.length >= 6 && v.length <= 11 && VEHICLE_RE.test(v);
/** "MH12AB1234" -> "MH 12 AB 1234", "22BH1234AA" -> "22 BH 1234 AA" */
export function formatVehicle(v: string | null | undefined): string {
  if (!v) return '—';
  const bh = /^(\d{2})(BH)(\d{4})([A-Z]{1,2})$/.exec(v);
  const std = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/.exec(v);
  const m = bh ?? std;
  return m ? m.slice(1).filter(Boolean).join(' ') : v;
}

// State / UT registration codes (first two letters of a vehicle number).
const STATE_NAMES: Record<string, string> = {
  AN: 'Andaman & Nicobar', AP: 'Andhra Pradesh', AR: 'Arunachal Pradesh', AS: 'Assam', BR: 'Bihar',
  CG: 'Chhattisgarh', CH: 'Chandigarh', DD: 'Dadra & Nagar Haveli and Daman & Diu', DL: 'Delhi', DN: 'Dadra & Nagar Haveli',
  GA: 'Goa', GJ: 'Gujarat', HP: 'Himachal Pradesh', HR: 'Haryana', JH: 'Jharkhand', JK: 'Jammu & Kashmir',
  KA: 'Karnataka', KL: 'Kerala', LA: 'Ladakh', LD: 'Lakshadweep', MH: 'Maharashtra', ML: 'Meghalaya',
  MN: 'Manipur', MP: 'Madhya Pradesh', MZ: 'Mizoram', NL: 'Nagaland', OD: 'Odisha', OR: 'Odisha',
  PB: 'Punjab', PY: 'Puducherry', RJ: 'Rajasthan', SK: 'Sikkim', TN: 'Tamil Nadu', TR: 'Tripura',
  TS: 'Telangana', TG: 'Telangana', UK: 'Uttarakhand', UA: 'Uttarakhand', UP: 'Uttar Pradesh', WB: 'West Bengal',
  BH: 'Bharat series (BH)',
};
/** Same rule as public.vehicle_state(): "MH12AB1234" -> "MH", "22BH1234AA" -> "BH". */
export function vehicleState(v: string | null | undefined): string | null {
  if (!v) return null;
  return /^\d{2}BH/.test(v) ? 'BH' : v.slice(0, 2);
}
export const stateName = (code: string | null | undefined) => (code ? STATE_NAMES[code] ?? code : '—');

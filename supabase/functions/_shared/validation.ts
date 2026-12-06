// Pure validation helpers shared by the Edge Functions (and unit-tested in Node).
// The database repeats the same checks, so these exist for friendly error messages.

export type FuelType = 'petrol' | 'diesel';

export function normalizeMobile(input: unknown): string {
  let digits = String(input ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

export function isValidIndianMobile(mobile: string): boolean {
  return /^[6-9]\d{9}$/.test(mobile);
}

export function normalizeName(input: unknown): string {
  return String(input ?? '').trim().replace(/\s+/g, ' ');
}

export function isValidName(name: string): boolean {
  const len = [...name].length;
  // Letters in any script (Hindi/Marathi names included), spaces, dot, apostrophe, hyphen.
  return len >= 2 && len <= 80 && /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(name);
}

// Indian registration numbers: MH12AB1234, DL3CAB1234, MH121234, BH series 22BH1234AA.
export const VEHICLE_RE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}|\d{2}BH\d{4}[A-Z]{1,2})$/;

export function normalizeVehicle(input: unknown): string {
  return String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidVehicle(v: string): boolean {
  return v.length >= 6 && v.length <= 11 && VEHICLE_RE.test(v);
}

export function normalizeFuel(input: unknown): FuelType | null {
  const f = String(input ?? '').trim().toLowerCase();
  return f === 'petrol' || f === 'diesel' ? f : null;
}

export interface RegistrationInput {
  name: string;
  mobile: string;
  vehicle: string;
  fuel: FuelType;
}

export type ValidationResult =
  | { ok: true; value: RegistrationInput }
  | { ok: false; field: 'name' | 'mobile' | 'vehicle_number' | 'fuel_type'; code: string };

export function validateRegistration(body: Record<string, unknown>): ValidationResult {
  const name = normalizeName(body.name);
  if (!isValidName(name)) return { ok: false, field: 'name', code: 'INVALID_NAME' };
  const mobile = normalizeMobile(body.mobile);
  if (!isValidIndianMobile(mobile)) return { ok: false, field: 'mobile', code: 'INVALID_MOBILE' };
  const vehicle = normalizeVehicle(body.vehicle_number);
  if (!isValidVehicle(vehicle)) return { ok: false, field: 'vehicle_number', code: 'INVALID_VEHICLE' };
  const fuel = normalizeFuel(body.fuel_type);
  if (!fuel) return { ok: false, field: 'fuel_type', code: 'INVALID_FUEL' };
  return { ok: true, value: { name, mobile, vehicle, fuel } };
}

export const ERROR_MESSAGES: Record<string, string> = {
  INVALID_NAME: 'Please enter a valid name (2–80 letters). / कृपया सही नाम लिखें।',
  INVALID_MOBILE: 'Please enter a valid 10-digit mobile number. / कृपया सही 10 अंकों का मोबाइल नंबर लिखें।',
  INVALID_VEHICLE: 'Please enter a valid vehicle number, e.g. MH12AB1234. / कृपया सही गाड़ी नंबर लिखें, जैसे MH12AB1234।',
  INVALID_FUEL: 'Please select Petrol or Diesel. / कृपया पेट्रोल या डीज़ल चुनें।',
  REGISTRATION_CLOSED: 'Registration is currently closed. / पंजीकरण अभी बंद है।',
  RATE_LIMITED: 'Too many attempts from this network. Please wait a few minutes. / कृपया कुछ मिनट बाद प्रयास करें।',
  NOT_AUTHORIZED: 'You are not authorised to do this.',
  SERVER_ERROR: 'Something went wrong. Please try again. / कुछ गड़बड़ हुई, कृपया फिर से प्रयास करें।',
};

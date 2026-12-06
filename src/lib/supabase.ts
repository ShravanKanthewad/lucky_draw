import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isConfigured = Boolean(url && anonKey);

// The anon/publishable key is safe in the browser: Row Level Security blocks
// anonymous access to every table. Service-role and MSG91 keys never come here.
export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export const ADMIN_BASE = '/control-panel-secret';

export function publicRegisterUrl(): string {
  const configured = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined)?.replace(/\/+$/, '');
  return `${configured || window.location.origin}/register`;
}

export class ApiError extends Error {
  code?: string;
  field?: string;
  constructor(message: string, code?: string, field?: string) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

/** Calls an Edge Function and surfaces its JSON error message. */
export async function callFunction<T>(name: string, body: unknown, withSession = false): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey: anonKey ?? '' };
  if (withSession) {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new ApiError('Your session has expired. Please sign in again.', 'NOT_AUTHORIZED');
    headers.Authorization = `Bearer ${data.session.access_token}`;
  } else if (anonKey && anonKey.split('.').length === 3) {
    headers.Authorization = `Bearer ${anonKey}`;
  }
  let res: Response;
  try {
    res = await fetch(`${url}/functions/v1/${name}`, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw new ApiError('No internet connection. Please check your network and try again. / इंटरनेट कनेक्शन जांचें।', 'NETWORK');
  }
  let payload: Record<string, unknown> = {};
  try {
    payload = await res.json();
  } catch { /* non-JSON */ }
  if (!res.ok) {
    throw new ApiError(
      (payload.error as string) ?? `Request failed (${res.status})`,
      payload.code as string | undefined,
      payload.field as string | undefined,
    );
  }
  return payload as T;
}

/** Friendly text for database function errors. */
export function dbErrorMessage(err: { message?: string } | null | undefined): string {
  const m = err?.message ?? 'Unknown error';
  if (m.includes('NOT_AUTHORIZED')) return 'Your account is not authorised for the admin dashboard.';
  if (m.includes('NO_ELIGIBLE_ENTRIES')) return 'There are no eligible entries for this draw.';
  if (m.includes('JWT') || m.includes('session')) return 'Your session has expired. Please sign in again.';
  return m;
}

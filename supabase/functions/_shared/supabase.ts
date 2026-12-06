import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';

export type Db = SupabaseClient;

export function serviceClient(): Db {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Returns the signed-in admin user, or null if the request is not from an allow-listed admin. */
export async function getAdmin(req: Request, db: Db): Promise<User | null> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: row } = await db.from('admin_users').select('user_id').eq('user_id', data.user.id).maybeSingle();
  return row ? data.user : null;
}

export async function audit(db: Db, action: string, details: Record<string, unknown>, actor?: User | null) {
  await db.from('audit_logs').insert({
    action,
    details,
    actor_id: actor?.id ?? null,
    actor_email: actor?.email ?? null,
  });
}

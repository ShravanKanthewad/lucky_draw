// End-to-end check against your REAL Supabase project (run before launch).
//
//   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_ANON_KEY=... \
//   ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run e2e
//
// Optional: E2E_TEST_CLOSING=1 also closes and re-opens registration.
//
// It creates REAL test registrations and lucky draws (mobile 9999900001…).
// Afterwards run supabase/reset_before_launch.sql to start the campaign clean.
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const { SUPABASE_URL, SUPABASE_ANON_KEY, ADMIN_EMAIL, ADMIN_PASSWORD, E2E_TEST_CLOSING } = process.env;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error('Set SUPABASE_URL, SUPABASE_ANON_KEY, ADMIN_EMAIL and ADMIN_PASSWORD');
  process.exit(1);
}

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '  ✔' : '  ✖'} ${msg}`);
  if (!cond) failures++;
};
const section = (t) => console.log(`\n${t}`);
const seq = (n) => Number(n.split('-')[1]);
const contiguous = (nums) => {
  const s = nums.map(seq).sort((a, b) => a - b);
  return s.every((v, i) => i === 0 || v === s[i - 1] + 1);
};

async function callRegister(body, token) {
  const headers = { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY };
  if (token) headers.Authorization = `Bearer ${token}`;
  else if (SUPABASE_ANON_KEY.split('.').length === 3) headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  const res = await fetch(`${SUPABASE_URL}/functions/v1/register`, { method: 'POST', headers, body: JSON.stringify({ vehicle_number: 'MH12AB1234', ...body }) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const admin = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });

section('Security (public / anonymous)');
{
  const camp = await anon.rpc('get_public_campaign');
  ok(!camp.error && typeof camp.data?.campaign_name === 'string', 'public campaign info is readable');
  ok(camp.data?.is_open === true, 'registration is open (needed for the tests)');
  const r = await anon.from('registrations').select('*').limit(1);
  ok(!!r.error || r.data.length === 0, 'anonymous users cannot read registrations');
  const s = await anon.from('sms_logs').select('*').limit(1);
  ok(!!s.error || s.data.length === 0, 'anonymous users cannot read SMS logs');
  const d = await anon.rpc('run_lucky_draw', { p_draw_type: 'petrol', p_request_id: randomUUID() });
  ok(!!d.error, 'anonymous users cannot run a draw');
  const c = await anon.rpc('create_registration', { p_name: 'Hacker', p_mobile: '9999999999', p_fuel: 'petrol' });
  ok(!!c.error, 'anonymous users cannot call the numbering function directly');
  const st = await anon.rpc('get_dashboard_stats');
  ok(!!st.error, 'anonymous users cannot read statistics');
}

section('Public registration (same mobile 5 times)');
const five = [];
for (let i = 0; i < 5; i++) {
  const r = await callRegister({ name: 'E2E Rahul', mobile: '9999900001', fuel_type: 'petrol', request_id: randomUUID() });
  if (r.status !== 201) console.log('    response:', r.status, r.body);
  five.push(r.body.registration?.entry_number);
}
ok(five.every((n) => /^PET-\d{4,}$/.test(n ?? '')), `all five succeeded: ${five.join(', ')}`);
ok(new Set(five).size === 5, 'each got a different entry number');
ok(contiguous(five), 'numbers are sequential');

section('Retry safety');
{
  const rid = randomUUID();
  const a = await callRegister({ name: 'E2E Retry', mobile: '9999900002', fuel_type: 'diesel', request_id: rid });
  const b = await callRegister({ name: 'E2E Retry', mobile: '9999900002', fuel_type: 'diesel', request_id: rid });
  ok(a.body.registration?.entry_number && a.body.registration.entry_number === b.body.registration?.entry_number, `same submit twice → same entry (${a.body.registration?.entry_number})`);
  const bad = await callRegister({ name: 'E2E', mobile: '12345', fuel_type: 'petrol' });
  ok(bad.status === 400 && bad.body.field === 'mobile', 'invalid mobile is rejected');
  ok(!a.body.registration?.mobile_number?.startsWith('99999'), 'public response masks the mobile number');
}

section('Admin login');
const { data: auth, error: authErr } = await admin.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
ok(!authErr, 'admin can sign in');
if (authErr) process.exit(1);
const token = auth.session.access_token;
ok((await admin.rpc('is_admin')).data === true, 'account is on the admin list');

section('Manual registration shares the counters');
{
  const before = await admin.from('entry_counters').select('*');
  const pBefore = before.data.find((c) => c.fuel_type === 'petrol').current_number;
  const m = await callRegister({ name: 'E2E Keypad', mobile: '9999900003', fuel_type: 'petrol', source: 'manual', request_id: randomUUID() }, token);
  ok(m.status === 201 && m.body.registration.registration_source === 'manual', `manual registration created ${m.body.registration?.entry_number}`);
  ok(seq(m.body.registration.entry_number) === pBefore + 1, 'manual entry continues the same PET sequence');
  const noAuth = await callRegister({ name: 'E2E', mobile: '9999900003', fuel_type: 'petrol', source: 'manual' });
  ok(noAuth.status === 401, 'manual registration without admin login is refused');
}

section('Simultaneous registrations (20 petrol + 20 diesel at once)');
{
  const jobs = [];
  for (let i = 0; i < 20; i++) {
    jobs.push(callRegister({ name: `E2E Petrol ${i}`, mobile: '9999900004', fuel_type: 'petrol', source: 'manual', request_id: randomUUID() }, token));
    jobs.push(callRegister({ name: `E2E Diesel ${i}`, mobile: '9999900005', fuel_type: 'diesel', source: 'manual', request_id: randomUUID(), vehicle_number: `${['MH', 'KA', 'GJ', 'RJ'][i % 4]}12AB${String(1000 + i)}` }, token));
  }
  const res = await Promise.all(jobs);
  const okRes = res.filter((r) => r.status === 201).map((r) => r.body.registration.entry_number);
  ok(okRes.length === 40, `all 40 succeeded (${okRes.length})`);
  const pet = okRes.filter((n) => n.startsWith('PET-'));
  const dsl = okRes.filter((n) => n.startsWith('DSL-'));
  ok(new Set(okRes).size === okRes.length, 'no duplicate entry numbers');
  ok(pet.length === 20 && contiguous(pet), 'petrol numbers are contiguous');
  ok(dsl.length === 20 && contiguous(dsl), 'diesel numbers are contiguous');
}

section('Admin data access');
{
  const r = await admin.from('registrations').select('*', { count: 'exact', head: true });
  ok(!r.error && r.count >= 47, `admin can read registrations (${r.count})`);
  const s = await admin.rpc('get_dashboard_stats', { p_days: 7 });
  ok(!s.error && s.data.total === r.count, 'dashboard statistics match');
  const u = await admin.from('registrations').update({ entry_number: 'PET-9999' }).eq('entry_number', five[0]).select();
  ok(!!u.error || u.data.length === 0, 'entry numbers cannot be changed from the dashboard');
}

section('Lucky draws');
{
  for (const t of ['petrol', 'diesel']) {
    const rid = randomUUID();
    const d = await admin.rpc('run_lucky_draw', { p_draw_type: t, p_request_id: rid, p_winner_count: 3, p_prize_labels: ['E2E 1st', 'E2E 2nd', 'E2E 3rd'], p_one_prize_per_customer: false });
    ok(!d.error && d.data.length === 3, `${t} draw picked 3 winners${d.error ? ': ' + d.error.message : ''}`);
    if (d.data) {
      ok(d.data.every((w) => w.winner_fuel_type === t), `all ${t} winners are ${t} entries`);
      ok(new Set(d.data.map((w) => w.winning_registration_id)).size === 3, 'three different entries');
      if (t === 'diesel') ok(new Set(d.data.map((w) => w.draw_metadata.winner_state)).size === 3, 'diesel winners are from three different states');
      const again = await admin.rpc('run_lucky_draw', { p_draw_type: t, p_request_id: rid, p_winner_count: 3 });
      ok(JSON.stringify(again.data?.map((w) => w.id)) === JSON.stringify(d.data.map((w) => w.id)), 'repeating the same draw request returns the same winners');
    }
  }
  const c = await admin.rpc('run_lucky_draw', { p_draw_type: 'combined', p_request_id: randomUUID(), p_winner_count: 1 });
  ok(!c.error && c.data.length === 1, 'combined draw works');
  const h = await admin.from('draw_history').select('id', { count: 'exact', head: true });
  ok(h.count >= 7, `winner history has the draws (${h.count})`);
}

if (E2E_TEST_CLOSING) {
  section('Closing registration');
  await admin.from('admin_settings').update({ campaign_status: 'closed' }).eq('id', true);
  const r = await callRegister({ name: 'E2E Closed', mobile: '9999900006', fuel_type: 'petrol', request_id: randomUUID() });
  ok(r.status === 403 && r.body.code === 'REGISTRATION_CLOSED', 'public registration refused while closed');
  const m = await callRegister({ name: 'E2E Closed', mobile: '9999900006', fuel_type: 'petrol', source: 'manual', request_id: randomUUID() }, token);
  ok(m.status === 403, 'manual registration refused while closed');
  await admin.from('admin_settings').update({ campaign_status: 'open' }).eq('id', true);
  const again = await callRegister({ name: 'E2E Reopened', mobile: '9999900006', fuel_type: 'petrol', request_id: randomUUID() });
  ok(again.status === 201, 'registration works again after re-opening');
}

section('SMS');
{
  await new Promise((r) => setTimeout(r, 4000));
  const { data } = await admin.from('registrations').select('sms_status').like('customer_name', 'E2E%');
  const tally = {};
  for (const r of data ?? []) tally[r.sms_status] = (tally[r.sms_status] ?? 0) + 1;
  console.log('    SMS status of test registrations:', tally);
  ok(!tally.pending, 'every registration got an SMS outcome (sent / delivered / failed / SMS off)');
}

await admin.auth.signOut();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed ✔');
console.log('Remember: run supabase/reset_before_launch.sql before the real campaign starts.');
process.exit(failures ? 1 : 0);

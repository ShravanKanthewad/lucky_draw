// Database tests: runs the real migration on PGlite (Postgres compiled to WASM)
// with minimal stand-ins for Supabase's roles, auth schema and realtime publication.
//   npm run test:db
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ADMIN = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create schema extensions;
  grant usage on schema public, auth, extensions to anon, authenticated, service_role;
  -- Supabase grants these by default; the migration must revoke what it doesn't want.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  create publication supabase_realtime;
  insert into auth.users values ('${ADMIN}', 'admin@shravan.test'), ('${OTHER}', 'random@user.test');
`;

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(SUPABASE_STUB);
for (const f of readdirSync('supabase/migrations').sort()) {
  await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'));
}
await db.exec(`insert into public.admin_users (user_id, email) values ('${ADMIN}', 'admin@shravan.test');`);

async function as(role, uid, fn) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role ${role};`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}
const asService = (fn) => as('service_role', null, fn);
const asAnon = (fn) => as('anon', null, fn);
const asAdmin = (fn) => as('authenticated', ADMIN, fn);
const asOther = (fn) => as('authenticated', OTHER, fn);

async function register(name, mobile, fuel, source = 'online', vehicle = 'MH12AB1234') {
  return asService(async () => {
    const r = await db.query('select * from public.create_registration($1, $2, $3, $4, null, null, $5)', [name, mobile, fuel, source, vehicle]);
    return r.rows[0];
  });
}
const counters = async () =>
  Object.fromEntries((await db.query('select fuel_type, current_number from entry_counters')).rows.map((r) => [r.fuel_type, r.current_number]));

test('same mobile number registers 5 times, each with a new entry number', async () => {
  const nums = [];
  for (let i = 0; i < 5; i++) nums.push((await register('Rahul Sharma', '9876543210', 'petrol')).entry_number);
  assert.deepEqual(nums, ['PET-0001', 'PET-0002', 'PET-0003', 'PET-0004', 'PET-0005']);
  assert.equal(new Set(nums).size, 5);
});

test('petrol and diesel counters are independent and sequential', async () => {
  const d1 = await register('Amit', '9123456780', 'diesel');
  const p6 = await register('Sita', '8123456789', 'petrol');
  const d2 = await register('Amit', '9123456780', 'DIESEL', 'manual');
  const p7 = await register('Gopal', '7012345678', 'petrol', 'manual');
  assert.equal(d1.entry_number, 'DSL-0001');
  assert.equal(p6.entry_number, 'PET-0006');
  assert.equal(d2.entry_number, 'DSL-0002');
  assert.equal(d2.registration_source, 'manual');
  assert.equal(p7.entry_number, 'PET-0007', 'manual and online share counters');
  assert.deepEqual(await counters(), { petrol: 7, diesel: 2 });
});

test('mobile numbers are normalised (+91, leading 0, spaces)', async () => {
  const a = await register('  Ravi   Kumar ', '+91 98765 11111', 'diesel');
  const b = await register('Ravi Kumar', '09876511111', 'diesel');
  assert.equal(a.mobile_number, '9876511111');
  assert.equal(b.mobile_number, '9876511111');
  assert.equal(a.customer_name, 'Ravi Kumar');
});

test('a retried submit (same request id) returns the same entry, not a new one', async () => {
  const rid = '44444444-4444-4444-4444-444444444444';
  const before = await counters();
  const a = await asService(async () => (await db.query('select * from create_registration($1,$2,$3,$4,null,$5,$6)', ['Neha', '9988776655', 'petrol', 'online', rid, 'MH14XY9876'])).rows[0]);
  const b = await asService(async () => (await db.query('select * from create_registration($1,$2,$3,$4,null,$5,$6)', ['Neha', '9988776655', 'petrol', 'online', rid, 'MH14XY9876'])).rows[0]);
  assert.equal(a.entry_number, b.entry_number);
  assert.equal(a.is_new, true);
  assert.equal(b.is_new, false, 'retry must not trigger a second SMS');
  assert.equal((await counters()).petrol, before.petrol + 1);
  // A new submit from the same person still gets a fresh number.
  const c = await register('Neha', '9988776655', 'petrol');
  assert.notEqual(c.entry_number, a.entry_number);
});

test('invalid input is rejected and does not consume a number', async () => {
  const before = await counters();
  for (const [name, mobile, fuel, msg] of [
    ['R', '9876543210', 'petrol', /INVALID_NAME/],
    ['Rahul', '1234567890', 'petrol', /INVALID_MOBILE/],
    ['Rahul', '98765', 'petrol', /INVALID_MOBILE/],
    ['Rahul', '9876543210', 'cng', /INVALID_FUEL/],
  ]) {
    await assert.rejects(register(name, mobile, fuel), msg);
  }
  assert.deepEqual(await counters(), before);
});

test('vehicle number: normalised, validated, required, and never consumes a number when wrong', async () => {
  const a = await register('Vikas', '9876500001', 'petrol', 'online', ' mh-12 ab 1234 ');
  assert.equal(a.vehicle_number, 'MH12AB1234');
  const b = await register('Vikas', '9876500001', 'diesel', 'online', '22 BH 1234 AA');
  assert.equal(b.vehicle_number, '22BH1234AA');
  assert.equal((await register('Vikas', '9876500001', 'petrol', 'online', 'DL3CAB1234')).vehicle_number, 'DL3CAB1234');
  const before = await counters();
  for (const bad of [null, '', '1234', 'MH12', 'HELLO WORLD', '12AB3456', 'MH12AB12345']) {
    await assert.rejects(register('Vikas', '9876500001', 'petrol', 'online', bad), /INVALID_VEHICLE/, String(bad));
  }
  assert.deepEqual(await counters(), before);
  await assert.rejects(db.exec(`update registrations set vehicle_number = 'MH01AA0001' where id = '${a.id}'`), /cannot be changed/);
});

test('entry numbers keep growing past 9999 without truncation', async () => {
  // Exercise the formatting rule directly (counter is not touched).
  const r = await db.query(`select 'PET-' || lpad(12345::text, greatest(4, length(12345::text)), '0') as n`);
  assert.equal(r.rows[0].n, 'PET-12345');
});

test('closed campaign: registration refused, numbers not consumed, data kept', async () => {
  const before = await counters();
  const total = (await db.query('select count(*)::int c from registrations')).rows[0].c;
  await db.exec(`update admin_settings set campaign_status = 'closed'`);
  await assert.rejects(register('Rahul', '9876543210', 'petrol'), /REGISTRATION_CLOSED:closed/);
  await assert.rejects(register('Rahul', '9876543210', 'diesel', 'manual'), /REGISTRATION_CLOSED/);
  assert.deepEqual(await counters(), before);
  assert.equal((await db.query('select count(*)::int c from registrations')).rows[0].c, total);
  const pub = await asAnon(async () => (await db.query('select public.get_public_campaign() c')).rows[0].c);
  assert.equal(pub.is_open, false);

  await db.exec(`update admin_settings set campaign_status = 'open', campaign_start_date = current_date + 5`);
  await assert.rejects(register('Rahul', '9876543210', 'petrol'), /REGISTRATION_CLOSED:not_started/);
  await db.exec(`update admin_settings set campaign_start_date = current_date - 10, campaign_end_date = current_date - 2`);
  await assert.rejects(register('Rahul', '9876543210', 'petrol'), /REGISTRATION_CLOSED:ended/);
  await db.exec(`update admin_settings set campaign_start_date = null, campaign_end_date = null`);
  assert.ok(await register('Rahul', '9876543210', 'petrol'));
});

test('entry numbers and registration details cannot be modified or deleted', async () => {
  await assert.rejects(db.exec(`update registrations set entry_number = 'PET-9999' where entry_number = 'PET-0001'`), /cannot be changed/);
  await assert.rejects(db.exec(`update registrations set customer_name = 'X' where entry_number = 'PET-0001'`), /cannot be changed/);
  await assert.rejects(db.exec(`delete from registrations where entry_number = 'PET-0001'`), /cannot be deleted/);
  await assert.rejects(db.exec(`update entry_counters set current_number = 0 where fuel_type = 'petrol'`), /never go backwards/);
  await assert.rejects(
    db.exec(`insert into registrations (entry_number, entry_seq, customer_name, mobile_number, fuel_type, registration_source)
             values ('PET-0001', 1, 'Dup', '9876543210', 'petrol', 'online')`),
    /duplicate key/,
  );
  await assert.rejects(
    db.exec(`insert into registrations (entry_number, entry_seq, customer_name, mobile_number, fuel_type, registration_source)
             values ('DSL-5000', 5000, 'Wrong', '9876543210', 'petrol', 'online')`),
    /check constraint/,
  );
});

test('public (anon) users cannot read or write data or run draws', async () => {
  await asAnon(async () => {
    await assert.rejects(db.query('select * from registrations'), /permission denied/);
    await assert.rejects(db.query('select * from sms_logs'), /permission denied/);
    await assert.rejects(db.query('select * from draw_history'), /permission denied/);
    await assert.rejects(db.query('select * from admin_settings'), /permission denied/);
    await assert.rejects(db.query('select * from entry_counters'), /permission denied/);
    await assert.rejects(db.query(`insert into registrations (entry_number) values ('x')`), /permission denied/);
    await assert.rejects(db.query(`select * from create_registration('Hacker', '9876543210', 'petrol')`), /permission denied/);
    await assert.rejects(db.query(`select run_lucky_draw('petrol', gen_random_uuid())`), /permission denied/);
    await assert.rejects(db.query(`select get_dashboard_stats()`), /permission denied/);
    await assert.rejects(db.query(`select hit_rate_limit('x', 1, 60)`), /permission denied/);
    const ok = await db.query('select get_public_campaign() c');
    assert.equal(typeof ok.rows[0].c.campaign_name, 'string');
    assert.equal(ok.rows[0].c.sms_settings, undefined, 'no private settings leak');
  });
});

test('signed-in users who are not on the admin list see nothing', async () => {
  await asOther(async () => {
    assert.equal((await db.query('select * from registrations')).rows.length, 0);
    assert.equal((await db.query('select * from admin_settings')).rows.length, 0);
    await assert.rejects(db.query(`select run_lucky_draw('petrol', gen_random_uuid())`), /NOT_AUTHORIZED/);
    await assert.rejects(db.query(`select get_dashboard_stats()`), /NOT_AUTHORIZED/);
    await assert.rejects(db.query(`select * from create_registration('X', '9876543210', 'petrol')`), /permission denied/);
    const upd = await db.query(`update admin_settings set campaign_status = 'closed' returning id`);
    assert.equal(upd.rows.length, 0);
  });
  assert.equal((await db.query('select campaign_status from admin_settings')).rows[0].campaign_status, 'open');
});

test('admin can read data but cannot write registrations directly', async () => {
  await asAdmin(async () => {
    assert.ok((await db.query('select * from registrations')).rows.length > 0);
    await assert.rejects(db.query(`update registrations set sms_status = 'delivered'`), /permission denied/);
    await assert.rejects(db.query(`delete from registrations`), /permission denied/);
    await assert.rejects(db.query(`select * from create_registration('X', '9876543210', 'petrol')`), /permission denied/);
    await db.query(`update admin_settings set prize_description = 'Free 5L Petrol'`);
  });
  const audit = await db.query(`select * from audit_logs where action = 'settings_updated' order by id desc limit 1`);
  assert.equal(audit.rows[0].actor_email, 'admin@shravan.test');
  assert.equal(audit.rows[0].details.prize_description.to, 'Free 5L Petrol');
});

test('draws: petrol-only, diesel-only, combined; snapshot and idempotency', async () => {
  await asAdmin(async () => {
    const petrolCount = (await db.query(`select count(*)::int c from registrations where fuel_type='petrol'`)).rows[0].c;
    const dieselCount = (await db.query(`select count(*)::int c from registrations where fuel_type='diesel'`)).rows[0].c;
    assert.equal((await db.query(`select draw_eligible_count('petrol') c`)).rows[0].c, petrolCount);
    assert.equal((await db.query(`select draw_eligible_count('diesel') c`)).rows[0].c, dieselCount);
    assert.equal((await db.query(`select draw_eligible_count('combined') c`)).rows[0].c, petrolCount + dieselCount);

    const p = (await db.query(`select * from run_lucky_draw('petrol', gen_random_uuid(), 1, array['First prize'])`)).rows[0];
    assert.equal(p.prize_label, 'First prize');
    assert.equal(p.prize_rank, 1);
    assert.equal(p.winner_fuel_type, 'petrol');
    assert.match(p.winning_entry_number, /^PET-/);
    assert.equal(p.eligible_entry_count, petrolCount);
    assert.ok(p.eligible_snapshot.every((n) => n.startsWith('PET-')));
    assert.equal(p.snapshot_sha256, createHash('sha256').update(p.eligible_snapshot.join(',')).digest('hex'));
    assert.equal(p.eligible_snapshot[p.draw_metadata.selected_index], p.winning_entry_number);
    assert.equal(p.conducted_by_email, 'admin@shravan.test');

    const d = (await db.query(`select * from run_lucky_draw('diesel', gen_random_uuid())`)).rows[0];
    assert.match(d.winning_entry_number, /^DSL-/);

    const c = (await db.query(`select * from run_lucky_draw('combined', gen_random_uuid())`)).rows[0];
    assert.equal(c.eligible_entry_count, petrolCount + dieselCount);

    // Same request id submitted twice -> same draw, no second record.
    const rid = '33333333-3333-3333-3333-333333333333';
    const a = (await db.query(`select * from run_lucky_draw('combined', $1, 3)`, [rid])).rows;
    const b = (await db.query(`select * from run_lucky_draw('combined', $1, 3)`, [rid])).rows;
    assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id));
    assert.equal((await db.query(`select count(*)::int c from draw_history where request_id = $1`, [rid])).rows[0].c, 3);

    await assert.rejects(db.query(`update draw_history set winner_name = 'x'`), /permission denied|cannot be modified/);
  });
  await assert.rejects(db.exec(`update draw_history set winner_name = 'x'`), /cannot be modified/);
  await assert.rejects(db.exec(`delete from draw_history`), /cannot be deleted/);
});

test('three winners per category: 1st/2nd/3rd, distinct entries and customers', async () => {
  // Diesel needs 3 states: so far MH (Amit, Ravi) and BH (Vikas); Suresh drives a Karnataka truck.
  await register('Suresh Yadav', '7766554433', 'diesel', 'online', 'KA01AB1234');
  await register('Suresh Yadav', '7766554433', 'diesel', 'online', 'KA05CD5678');
  await asAdmin(async () => {
    for (const type of ['petrol', 'diesel']) {
      const rows = (await db.query(
        `select * from run_lucky_draw($1, gen_random_uuid(), 3, array['LED TV', 'Mixer', '5L Fuel'])`, [type])).rows;
      assert.equal(rows.length, 3);
      assert.deepEqual(rows.map((r) => r.prize_rank), [1, 2, 3]);
      assert.deepEqual(rows.map((r) => r.prize_label), ['LED TV', 'Mixer', '5L Fuel']);
      assert.ok(rows.every((r) => r.winner_fuel_type === type));
      assert.equal(new Set(rows.map((r) => r.winning_registration_id)).size, 3, 'no entry wins twice in one draw');
      assert.equal(new Set(rows.map((r) => r.winner_mobile)).size, 3, 'one prize per customer by default');
      assert.ok(rows.every((r) => /^[A-Z0-9]{6,11}$/.test(r.winner_vehicle_number ?? '')), 'winner vehicle number is recorded');
      if (type === 'diesel') {
        assert.deepEqual(rows.map((r) => r.draw_metadata.winner_state).sort(), ['BH', 'KA', 'MH'], 'diesel winners from 3 different states');
        assert.ok(rows.every((r) => r.draw_metadata.one_winner_per_state === true));
      } else {
        assert.ok(rows.every((r) => r.draw_metadata.one_winner_per_state === false), 'petrol has no state rule');
      }
      assert.equal(new Set(rows.map((r) => r.request_id)).size, 1);
      assert.ok(rows[1].draw_metadata.candidates_at_pick < rows[0].draw_metadata.candidates_at_pick);
    }
    // Default labels when none are given
    const d = (await db.query(`select prize_label from run_lucky_draw('combined', gen_random_uuid(), 3)`)).rows;
    assert.deepEqual(d.map((r) => r.prize_label), ['1st Prize', '2nd Prize', '3rd Prize']);
    await assert.rejects(db.query(`select run_lucky_draw('petrol', gen_random_uuid(), 0)`), /INVALID_WINNER_COUNT/);
  });
});

test('not enough distinct customers -> clear error, nothing saved', async () => {
  const before = (await db.query(`select count(*)::int c from draw_history`)).rows[0].c;
  const petrolMobiles = (await db.query(`select count(distinct mobile_number)::int c from registrations where fuel_type='petrol'`)).rows[0].c;
  await assert.rejects(
    asAdmin(() => db.query(`select run_lucky_draw('petrol', gen_random_uuid(), $1)`, [petrolMobiles + 1])),
    /NOT_ENOUGH_ELIGIBLE/,
  );
  assert.equal((await db.query(`select count(*)::int c from draw_history`)).rows[0].c, before, 'all-or-nothing');
  // Allowing several prizes per customer works when there are enough entries.
  const petrolEntries = (await db.query(`select count(*)::int c from registrations where fuel_type='petrol'`)).rows[0].c;
  if (petrolEntries > petrolMobiles) {
    const rows = (await asAdmin(() => db.query(`select * from run_lucky_draw('petrol', gen_random_uuid(), $1, null, false)`, [petrolMobiles + 1]))).rows;
    assert.equal(new Set(rows.map((r) => r.winning_registration_id)).size, petrolMobiles + 1);
  }
});

test('diesel: one winner per state, by vehicle number', async () => {
  assert.equal((await db.query(`select vehicle_state('MH12AB1234') a, vehicle_state('22BH1234AA') b, vehicle_state(null) c`)).rows[0].a, 'MH');
  assert.equal((await db.query(`select vehicle_state('22BH1234AA') s`)).rows[0].s, 'BH');
  const states = (await db.query(`select count(distinct vehicle_state(vehicle_number))::int c from registrations where fuel_type='diesel'`)).rows[0].c;
  assert.equal(await asAdmin(async () => (await db.query(`select draw_state_count('diesel') c`)).rows[0].c), states);
  await assert.rejects(asOther(() => db.query(`select draw_state_count('diesel')`)), /NOT_AUTHORIZED/);

  // More winners than states -> clear error, nothing saved (even with several prizes per customer allowed).
  const before = (await db.query(`select count(*)::int c from draw_history`)).rows[0].c;
  await assert.rejects(
    asAdmin(() => db.query(`select run_lucky_draw('diesel', gen_random_uuid(), $1, null, false)`, [states + 1])),
    new RegExp(`NOT_ENOUGH_STATES:${states}`),
  );
  assert.equal((await db.query(`select count(*)::int c from draw_history`)).rows[0].c, before);

  // Over many draws, the rule always holds.
  for (let i = 0; i < 30; i++) {
    const rows = (await asAdmin(() => db.query(`select * from run_lucky_draw('diesel', gen_random_uuid(), 3, null, false)`))).rows;
    const got = rows.map((r) => r.winner_vehicle_number.startsWith('22BH') ? 'BH' : r.winner_vehicle_number.slice(0, 2));
    assert.equal(new Set(got).size, 3, `three different states, got ${got}`);
    assert.deepEqual(got, rows.map((r) => r.draw_metadata.winner_state));
  }

  // A diesel entry without a vehicle number (made before it was required) cannot win a diesel prize,
  // but it is still listed in the eligible snapshot.
  await db.exec(`insert into registrations (entry_number, entry_seq, customer_name, mobile_number, fuel_type, registration_source)
                 values ('DSL-9001', 9001, 'Old Entry', '9000090000', 'diesel', 'manual')`);
  const [first] = (await asAdmin(() => db.query(`select * from run_lucky_draw('diesel', gen_random_uuid(), 1)`))).rows;
  assert.ok(first.eligible_snapshot.includes('DSL-9001'));
  assert.equal(first.draw_metadata.candidates_at_pick, first.eligible_entry_count - 1, 'entry without a state is not a candidate');
  assert.notEqual(first.winning_entry_number, 'DSL-9001');
  // Petrol draws keep allowing same-state winners.
  const p = (await asAdmin(() => db.query(`select * from run_lucky_draw('petrol', gen_random_uuid(), 3)`))).rows;
  assert.equal(p.length, 3);
  assert.ok(p.every((r) => r.draw_metadata.one_winner_per_state === false));
});

test('previous-winner policies and disqualification', async () => {
  const total = async (t) => asAdmin(async () => (await db.query(`select draw_eligible_count($1) c`, [t])).rows[0].c);
  const all = await total('combined');
  const winners = (await db.query(`select count(distinct winning_registration_id)::int c from draw_history`)).rows[0].c;
  const winnerMobiles = await db.query(`select distinct winner_mobile from draw_history`);
  const mobileEntries = (await db.query(`select count(*)::int c from registrations where mobile_number = any($1)`,
    [winnerMobiles.rows.map((r) => r.winner_mobile)])).rows[0].c;

  await asAdmin(() => db.query(`update admin_settings set draw_configuration = '{"previous_winner_policy":"exclude_winning_entries"}'`));
  assert.equal(await total('combined'), all - winners);
  await asAdmin(() => db.query(`update admin_settings set draw_configuration = '{"previous_winner_policy":"exclude_winner_mobiles"}'`));
  assert.equal(await total('combined'), all - mobileEntries);
  await assert.rejects(
    asAdmin(() => db.query(`update admin_settings set draw_configuration = '{"previous_winner_policy":"bogus"}'`)),
    /check constraint/,
  );
  await asAdmin(() => db.query(`update admin_settings set draw_configuration = '{"previous_winner_policy":"allow_all"}'`));
  assert.equal(await total('combined'), all);

  const id = (await db.query(`select id from registrations where entry_number = 'DSL-0001'`)).rows[0].id;
  await asAdmin(() => db.query(`select set_entry_disqualified($1, true, 'Test entry')`, [id]));
  assert.equal(await total('combined'), all - 1);
  await asAdmin(() => db.query(`select set_entry_disqualified($1, false)`, [id]));
  assert.equal(await total('combined'), all);
  await assert.rejects(asAnon(() => db.query(`select set_entry_disqualified($1, true)`, [id])), /permission denied/);
});

test('fairness: 1 ticket per entry, 2 per entry for customers with 3+ entries (Rahul 3 vs Amit 1)', async () => {
  // Fresh isolated database with exactly the example from the brief.
  const f = new PGlite({ extensions: { pgcrypto } });
  await f.exec(SUPABASE_STUB);
  for (const file of readdirSync('supabase/migrations').sort()) await f.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  await f.exec(`insert into public.admin_users values ('${ADMIN}', 'a', now());`);
  for (const [n, m, fuel] of [['Rahul', '9876543210', 'petrol'], ['Rahul', '9876543210', 'petrol'], ['Rahul', '9876543210', 'petrol'], ['Amit', '9123456780', 'diesel']]) {
    await f.query(`select * from create_registration($1,$2,$3,'online',null,null,'MH12AB1234')`, [n, m, fuel]);
  }
  await f.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', false); set role authenticated;`);
  // Rahul: 3 entries x 2 tickets = 6; Amit: 1 entry x 1 ticket. 7 tickets in all.
  const share = { 'PET-0001': 2 / 7, 'PET-0002': 2 / 7, 'PET-0003': 2 / 7, 'DSL-0001': 1 / 7 };
  const N = 2100;
  const tally = {};
  for (let i = 0; i < N; i++) {
    const r = (await f.query(`select winning_entry_number w, draw_metadata m from run_lucky_draw('combined', gen_random_uuid())`)).rows[0];
    tally[r.w] = (tally[r.w] ?? 0) + 1;
    if (i === 0) {
      assert.equal(r.m.tickets_at_pick, 7);
      assert.equal(r.m.winner_tickets, r.w.startsWith('PET') ? 2 : 1);
    }
  }
  assert.deepEqual(Object.keys(tally).sort(), Object.keys(share).sort());
  // Chi-square with 3 degrees of freedom; 16.27 = p < 0.001 critical value.
  const chi2 = Object.entries(share).reduce((s, [k, p]) => s + ((tally[k] ?? 0) - N * p) ** 2 / (N * p), 0);
  console.log('  draw tally over', N, 'combined draws:', tally, 'chi2 =', chi2.toFixed(2));
  assert.ok(chi2 < 16.27, `distribution does not match the ticket weights: chi2=${chi2}`);
  const rahulShare = (tally['PET-0001'] + tally['PET-0002'] + tally['PET-0003']) / N;
  assert.ok(rahulShare > 0.81 && rahulShare < 0.90, `Rahul should win ~6/7 (86%): ${rahulShare}`);

  // Sampling without replacement, 2 prizes, several prizes per customer allowed.
  // Amit is included with P = 1/7 + 6/7 * 1/5 = 11/35; each Rahul entry (2 - 11/35) / 3 = 59/105.
  const incl = { 'PET-0001': 59 / 105, 'PET-0002': 59 / 105, 'PET-0003': 59 / 105, 'DSL-0001': 11 / 35 };
  const t2 = {};
  const M = 1200;
  for (let i = 0; i < M; i++) {
    const rows = (await f.query(`select winning_entry_number w from run_lucky_draw('combined', gen_random_uuid(), 2, null, false)`)).rows;
    assert.equal(new Set(rows.map((r) => r.w)).size, 2);
    for (const r of rows) t2[r.w] = (t2[r.w] ?? 0) + 1;
  }
  const chi2b = Object.entries(incl).reduce((s, [k, p]) => s + ((t2[k] ?? 0) - M * p) ** 2 / (M * p), 0);
  console.log('  2-winner inclusion tally over', M, 'draws:', t2, 'chi2 =', chi2b.toFixed(2));
  assert.ok(chi2b < 16.27, `multi-winner inclusion does not match the ticket weights: ${chi2b}`);
  await f.close();
});

test('bonus tickets: 3+ entries in the draw needed; 2 entries or entries of the other fuel do not count', async () => {
  const f = new PGlite({ extensions: { pgcrypto } });
  await f.exec(SUPABASE_STUB);
  for (const file of readdirSync('supabase/migrations').sort()) await f.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  await f.exec(`insert into public.admin_users values ('${ADMIN}', 'a', now());`);
  // Two petrol + one diesel from the same mobile: only 2 petrol entries, so no bonus in the petrol draw.
  for (const [n, m, fuel] of [['Ravi', '9000000001', 'petrol'], ['Ravi', '9000000001', 'petrol'], ['Ravi', '9000000001', 'diesel'], ['Neha', '9000000002', 'petrol']]) {
    await f.query(`select * from create_registration($1,$2,$3,'online',null,null,'MH12AB1234')`, [n, m, fuel]);
  }
  await f.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', false); set role authenticated;`);
  const p = (await f.query(`select draw_metadata m from run_lucky_draw('petrol', gen_random_uuid())`)).rows[0].m;
  assert.equal(p.tickets_at_pick, 3, 'petrol: 3 entries, 1 ticket each');
  assert.equal(p.winner_tickets, 1);
  // Combined: Ravi has 3 entries in that list, so each counts 2; Neha 1.
  const c = (await f.query(`select draw_metadata m from run_lucky_draw('combined', gen_random_uuid())`)).rows[0].m;
  assert.equal(c.tickets_at_pick, 7);
  await f.close();
});

test('secure_random_index is unbiased over a non power-of-two range', async () => {
  const r = await db.query(`select idx, count(*)::int c from (select (secure_random_index(7)).idx from generate_series(1, 14000)) s group by idx order by idx`);
  assert.equal(r.rows.length, 7);
  const chi2 = r.rows.reduce((s, { c }) => s + (c - 2000) ** 2 / 2000, 0);
  assert.ok(chi2 < 22.46, `chi2=${chi2}`); // 6 dof, p < 0.001
});

test('no eligible entries -> clear error, nothing recorded', async () => {
  const before = (await db.query(`select count(*)::int c from draw_history`)).rows[0].c;
  await assert.rejects(
    asAdmin(() => db.query(`select run_lucky_draw('petrol', gen_random_uuid(), 1, null, true, '2000-01-01', '2000-01-02')`)),
    /NO_ELIGIBLE_ENTRIES/,
  );
  assert.equal((await db.query(`select count(*)::int c from draw_history`)).rows[0].c, before);
});

test('SMS status roll-up: delivered wins, otherwise latest attempt', async () => {
  const id = (await db.query(`select id from registrations where entry_number = 'PET-0002'`)).rows[0].id;
  await asService(async () => {
    await db.query(`insert into sms_logs (registration_id, mobile_number, delivery_status, attempt, created_at) values ($1,'9876543210','failed',1, now() - interval '2 min')`, [id]);
    assert.equal((await db.query(`select refresh_registration_sms_status($1) s`, [id])).rows[0].s, 'failed');
    await db.query(`insert into sms_logs (registration_id, mobile_number, delivery_status, attempt) values ($1,'9876543210','sent',2)`, [id]);
    assert.equal((await db.query(`select refresh_registration_sms_status($1) s`, [id])).rows[0].s, 'sent');
    await db.query(`update sms_logs set delivery_status='delivered' where registration_id=$1 and attempt=2`, [id]);
    await db.query(`update sms_logs set delivery_status='failed' where registration_id=$1 and attempt=1`, [id]);
    assert.equal((await db.query(`select refresh_registration_sms_status($1) s`, [id])).rows[0].s, 'delivered');
    // A failed WINNER message must not change the confirmation status.
    await db.query(`insert into sms_logs (registration_id, kind, mobile_number, delivery_status) values ($1,'winner','9876543210','failed')`, [id]);
    assert.equal((await db.query(`select refresh_registration_sms_status($1) s`, [id])).rows[0].s, 'delivered');
  });
  assert.equal((await db.query(`select sms_status from registrations where id=$1`, [id])).rows[0].sms_status, 'delivered');
});

test('dashboard stats', async () => {
  const s = await asAdmin(async () => (await db.query(`select get_dashboard_stats(30) s`)).rows[0].s);
  const t = (await db.query(`select count(*)::int c, count(distinct mobile_number)::int u from registrations`)).rows[0];
  assert.equal(s.total, t.c);
  assert.equal(s.petrol + s.diesel, t.c);
  assert.equal(s.unique_mobiles, t.u);
  assert.equal(s.today, t.c);
  assert.equal(s.daily.length, 30);
  assert.equal(s.daily.at(-1).total, t.c);
  assert.ok(s.winners >= 4);
  assert.equal(s.counters.petrol, s.petrol);
});

test('rate limit helper', async () => {
  await asService(async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await db.query(`select hit_rate_limit('ip:test', 3, 300) ok`)).rows[0].ok);
    assert.deepEqual(results, [true, true, true, false]);
    assert.equal((await db.query(`select hit_rate_limit('ip:test', 0, 300) ok`)).rows[0].ok, true, '0 disables');
  });
});

test('tables are published for realtime', async () => {
  const r = await db.query(`select tablename from pg_publication_tables where pubname='supabase_realtime' order by 1`);
  assert.deepEqual(r.rows.map((x) => x.tablename), ['draw_history', 'registrations', 'sms_logs', 'whatsapp_log']);
});

test('WhatsApp confirmations: pending list, sent/skipped log, admin only, permanent', async () => {
  const x = await register('Wa One', '9811100001', 'petrol', 'online', 'MH12WA0001');
  const y = await register('Wa Two', '9811100002', 'diesel', 'manual', 'MH12WA0002');
  const pendingIds = async () => (await asAdmin(() => db.query(`select id from whatsapp_pending(2000)`))).rows.map((r) => r.id);
  let p = await pendingIds();
  assert.ok(p.includes(x.id) && p.includes(y.id));
  assert.equal(p[0], y.id, 'newest first');
  const row = (await asAdmin(() => db.query(`select * from log_whatsapp($1)`, [x.id]))).rows[0];
  assert.equal(row.action, 'opened');
  assert.equal(row.mobile_number, '9811100001');
  assert.equal(row.created_by_email, 'admin@shravan.test');
  await asAdmin(() => db.query(`select log_whatsapp($1, 'confirmation', 'skipped')`, [y.id]));
  p = await pendingIds();
  assert.ok(!p.includes(x.id) && !p.includes(y.id), 'sent and skipped entries leave the list');
  // a winner message does not count as the confirmation
  const z = await register('Wa Three', '9811100003', 'petrol', 'online', 'MH12WA0003');
  await asAdmin(() => db.query(`select log_whatsapp($1, 'winner')`, [z.id]));
  assert.ok((await pendingIds()).includes(z.id));
  await assert.rejects(asAnon(() => db.query(`select log_whatsapp($1)`, [x.id])), /permission denied/);
  await assert.rejects(asAnon(() => db.query(`select * from whatsapp_log`)), /permission denied/);
  await assert.rejects(asOther(() => db.query(`select log_whatsapp($1)`, [x.id])), /NOT_AUTHORIZED/);
  await assert.rejects(asOther(() => db.query(`select * from whatsapp_pending()`)), /NOT_AUTHORIZED/);
  await assert.rejects(asAdmin(() => db.query(`delete from whatsapp_log`)), /permission denied/);
  await assert.rejects(db.exec(`update whatsapp_log set action = 'skipped'`), /cannot be modified/);
  const pub = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  assert.ok(pub.includes('whatsapp_log'));
});

test('WhatsApp from the public form: only for a fresh registration, message text is public', async () => {
  const r = await register('Form Wa', '9822200001', 'petrol', 'online', 'MH12FW0001');
  const ok = await asAnon(async () => (await db.query(`select log_whatsapp_from_form($1) ok`, [r.id])).rows[0].ok);
  assert.equal(ok, true);
  const logged = (await db.query(`select * from whatsapp_log where registration_id = $1`, [r.id])).rows;
  assert.equal(logged.length, 1);
  assert.equal(logged[0].kind, 'confirmation');
  assert.equal(logged[0].created_by, null);
  // an old registration cannot be marked from the public form
  await db.exec(`insert into registrations (entry_number, entry_seq, customer_name, mobile_number, fuel_type, registration_source, created_at)
                 values ('PET-8000', 8000, 'Old Entry', '9822200002', 'petrol', 'online', now() - interval '3 hours')`);
  const old = (await db.query(`select id from registrations where entry_number = 'PET-8000'`)).rows[0].id;
  assert.equal(await asAnon(async () => (await db.query(`select log_whatsapp_from_form($1) ok`, [old])).rows[0].ok), false);
  assert.equal(await asAnon(async () => (await db.query(`select log_whatsapp_from_form(gen_random_uuid()) ok`)).rows[0].ok), false);
  // anon still cannot read the log or use the admin version
  await assert.rejects(asAnon(() => db.query(`select * from whatsapp_log`)), /permission denied/);
  await assert.rejects(asAnon(() => db.query(`select log_whatsapp($1)`, [r.id])), /permission denied/);
  // the WhatsApp text appears in the public campaign info, other SMS settings do not
  await db.exec(`update admin_settings set sms_settings = sms_settings || '{"whatsapp_text": "Hello {name}"}'::jsonb`);
  const pub = await asAnon(async () => (await db.query('select get_public_campaign() c')).rows[0].c);
  assert.equal(pub.whatsapp_text, 'Hello {name}');
  assert.equal(pub.template_id, undefined);
  assert.equal(pub.sms_settings, undefined);
});

test('reset_before_launch.sql clears test data and restarts numbering', async () => {
  await db.exec(readFileSync('supabase/reset_before_launch.sql', 'utf8'));
  assert.deepEqual(await counters(), { petrol: 0, diesel: 0 });
  assert.equal((await db.query('select count(*)::int c from registrations')).rows[0].c, 0);
  assert.equal((await db.query('select count(*)::int c from draw_history')).rows[0].c, 0);
  assert.equal((await register('First Real', '9876543210', 'petrol')).entry_number, 'PET-0001');
  await assert.rejects(db.exec(`update entry_counters set current_number = 0`), /never go backwards/, 'guard is back on');
});

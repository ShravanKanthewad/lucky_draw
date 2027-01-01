# Shravan Petrol Pump — Lucky Draw

A mobile-first web app where Petrol and Diesel customers register for a lucky draw and get an entry number (`PET-0001`, `DSL-0001`, …). A private shared admin dashboard handles manual registrations, live statistics, exports, SMS, QR posters and fair lucky draws.

| Part | Address |
|---|---|
| Public registration form (English + Hindi) | `/register` |
| Shared admin dashboard (login required) | `/control-panel-secret` |

**Stack:** React 19, TypeScript, Tailwind CSS 4, Vite · Supabase (Postgres, Auth, Edge Functions, Realtime) · MSG91 SMS · Vercel hosting.

---

## What it does

- **Form fields:** name, 10-digit mobile, **vehicle number** (required; Indian formats such as `MH12AB1234` and BH series `22BH1234AA`, stored upper-case without spaces), and Petrol/Diesel. The vehicle number is shown in the dashboard, searchable, exported, and recorded on winner records for checking at prize collection.
- **Unlimited repeat registrations.** The same mobile number can register any number of times, and every registration gets a new entry number.
- **Two independent counters.** `PET-0001, PET-0002 …` and `DSL-0001, DSL-0002 …` are issued by the database inside a single transaction, with a row lock on the fuel's counter. Two registrations can never get the same number. Numbers never reset, and online and manual entries share the same counters. If a phone loses signal after its entry was saved, tapping Register again returns the same entry instead of creating a duplicate.
- **Manual registration** at the counter for customers with keypad phones.
- **Live dashboard** with total, petrol, diesel and unique-mobile cards; today, this-week and this-month counts; winners; a daily chart; and latest entries. It updates in real time.
- **All Registrations** table with search (name, mobile, entry number), filters (fuel, source, date, SMS status), sorting, pagination, a details view, and CSV and real `.xlsx` export.
- **Lucky draw**
  - Two draws: Petrol and Diesel, **3 winners each (1st, 2nd and 3rd prize)**. The 3 Diesel winners are always from **3 different states**, read from the first two letters of the vehicle number (MH12AB1234 → MH; Bharat-series BH plates count as one group). Diesel entries without a vehicle number cannot win a diesel prize.
  - Winners are picked inside Postgres using pgcrypto's secure random generator, with unbiased rejection sampling. Each entry is 1 ticket; a customer (same mobile) with **3 or more eligible entries in the draw gets 2 tickets per entry**. So 3 entries = 6 tickets against 1 for a single entry.
  - "One prize per customer per draw" is on by default.
  - Every draw is saved permanently: an eligible-entry snapshot and its SHA-256 fingerprint, the random value, and who ran the draw. The **Audit** view re-checks the fingerprint.
  - A draw cannot be submitted twice. The same request always returns the same winners.
  - Winners are revealed on screen one at a time: 3rd → 2nd → 1st.
- **Rules about earlier winners** (in Settings): allow everyone (default), exclude entries that already won, or exclude customers who already won. Individual entries can also be excluded, for example test or fake entries. Entries are never deleted.
- **SMS via MSG91**
  - A confirmation SMS goes out after each registration.
  - A **"You have won" SMS** goes to each winner after the reveal.
  - Every attempt is logged, and failed messages can be retried in bulk or one at a time.
  - "Delivered" is shown **only** when MSG91's delivery report confirms it.
  - Registrations are never affected by SMS failures.
- **WhatsApp confirmations (free, from your business WhatsApp):** the **WhatsApp** page lists every registration not yet messaged. One tap opens WhatsApp with the bilingual confirmation ready; staff press Send. Customers without WhatsApp can be marked "No WhatsApp". Also available on the counter form, in registration details, and for winners in Winner History. Message texts are editable on that page. The app records that the message was *opened* for sending; WhatsApp does not report whether Send was pressed.
- **QR code** PNG for `/register`, plus a printable bilingual A4 poster (PNG or print), copy link, and WhatsApp share.
- **Campaign settings:** name, start and end dates, open/closed switch, prize text, draw date, announcement, closed message, prize names per category, and SMS/DLT settings.
- **Activity log** of every admin action. It cannot be edited or deleted.

---

## 1. Create the Supabase project

1. Create a project at <https://supabase.com>. The **Mumbai (ap-south-1)** region is best for India.
2. Open **SQL Editor**, paste all of [`supabase/migrations/20261206000000_init.sql`](supabase/migrations/20261206000000_init.sql) and run it.
   (With the CLI instead: `supabase link --project-ref <ref>` then `supabase db push`.)
3. **Authentication → Sign In / Providers → Email:** turn **off** "Allow new users to sign up". Only the admin account you create can log in.
4. **Authentication → URL Configuration:**
   - Site URL: `https://your-domain`
   - Redirect URLs: add `https://your-domain/control-panel-secret/reset-password`

### Create the admin login

One shared login is used by everyone who runs the dashboard.

1. **Authentication → Users → Add user**: enter an email and a strong password, and tick *Auto confirm*.
2. In **SQL Editor**, put it on the admin list:

```sql
insert into public.admin_users (user_id, email)
select id, email from auth.users where email = 'owner@example.com';
```

A signed-in account that is **not** on this list sees no data at all.

## 2. Deploy the Edge Functions

Install the [Supabase CLI](https://supabase.com/docs/guides/cli), then:

```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase functions deploy register --no-verify-jwt
supabase functions deploy sms-admin --no-verify-jwt
supabase functions deploy sms-webhook --no-verify-jwt
```

`--no-verify-jwt` is intentional. Each function does its own checks: `register` is public (manual entries need an admin login), `sms-admin` needs an admin login, and `sms-webhook` needs a secret token.

Set the server secrets. **These never go into the website code:**

```bash
supabase secrets set MSG91_AUTH_KEY=your-msg91-auth-key
supabase secrets set MSG91_WEBHOOK_TOKEN=$(openssl rand -hex 24)
supabase secrets set RATE_LIMIT_SALT=$(openssl rand -hex 16)
# optional, default 40 registrations per 10 minutes per network (0 = off)
supabase secrets set PUBLIC_RATE_LIMIT_PER_10_MIN=40
```

The rate limit only slows down automated flooding from a single network. It never limits a mobile number.

## 3. MSG91 + DLT (Indian SMS rules)

You need, in this order:

1. **DLT registration** (Jio / Airtel / Vi / BSNL portal): Principal Entity ID, a 6-letter **header (sender ID)** such as `SHRVAN`, and **two content templates** (Service category). Register them exactly as below; each `{#var#}` is a variable:

   **Registration confirmation**
   ```
   Thank you for registering at Shravan Petrol Pump Lucky Draw! Name: {#var#} Fuel: {#var#} Your Entry Number: {#var#} Best of luck!
   ```
   **Winner**
   ```
   Congratulations {#var#}! Your entry {#var#} has WON {#var#} in the Shravan Petrol Pump Lucky Draw. Please visit the pump with this SMS to collect your prize.
   ```
2. In **MSG91 → SMS → Templates**, create both templates with your DLT template IDs and header. Use variables `##name##`, `##fuel##`, `##entry##` (confirmation) and `##name##`, `##entry##`, `##prize##` (winner). Copy each **MSG91 template ID**.
3. In the dashboard, open **Settings → SMS**:
   - paste both template IDs
   - check the variable names match
   - turn SMS on and click **Save**
4. **MSG91 → delivery report webhook:** set the URL to
   `https://<project-ref>.supabase.co/functions/v1/sms-webhook?token=<MSG91_WEBHOOK_TOKEN>`
   This is what moves messages from "Sent" to "Delivered" or "Failed".
5. On the **SMS** page, use **Send test** for both templates and check the phone.

Keep prize names to 30 characters or fewer; DLT limits variable length.

## 4. Deploy the website (Vercel)

1. Push this folder to a Git repository and import it into Vercel (framework: Vite). `vercel.json` already handles page routing.
2. Set these environment variables in Vercel:

| Variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the project's **anon / publishable** key. It is safe in the browser because Row Level Security blocks it from all data. |
| `VITE_PUBLIC_SITE_URL` | your public address, e.g. `https://luckydraw.shravanpetrolpump.in`. The QR code always points to `<this>/register`. |

3. Add your custom domain in Vercel, then update the Supabase Site URL and redirect URL (step 1.4).

Local development: `cp .env.example .env`, fill in the values, then `npm install` and `npm run dev`.

## 5. Before launch

```bash
npm test          # database + helper tests (no Supabase needed)
SUPABASE_URL=... SUPABASE_ANON_KEY=... ADMIN_EMAIL=... ADMIN_PASSWORD=... E2E_TEST_CLOSING=1 npm run e2e
```

`npm run e2e` checks the live deployment end to end:

- security
- 5× same mobile
- retry safety
- manual vs online counters
- 40 simultaneous registrations
- admin access
- Petrol and Diesel draws (3 winners each; diesel winners from 3 different states)
- closing and re-opening registration
- SMS outcomes

It creates real test data, so finish with:

> **SQL Editor → run [`supabase/reset_before_launch.sql`](supabase/reset_before_launch.sql)**: clears test entries, draws and logs, and restarts at `PET-0001` / `DSL-0001`. Run it **only before** the real campaign starts.

Then print the poster from **QR Code & Share**.

---

## Credentials checklist

| What | Where it goes | Who sees it |
|---|---|---|
| Supabase URL + anon key | Vercel env (`VITE_…`) | public (safe) |
| Supabase service-role key | provided automatically to Edge Functions | server only |
| `MSG91_AUTH_KEY` | `supabase secrets set` | server only |
| `MSG91_WEBHOOK_TOKEN` | `supabase secrets set` + MSG91 webhook URL | server + MSG91 |
| MSG91 template IDs, sender ID, DLT IDs | Dashboard → Settings → SMS | admins |
| Admin email + password | Supabase Auth (step 1) | staff using the dashboard |

## Security model

- Public visitors can only call `get_public_campaign()` and the `register` Edge Function. They cannot read any table, call the numbering function, run draws or see other customers' numbers. The registration response shows their own mobile masked.
- Every table has Row Level Security turned on. Signed-in accounts see data only if they are on `admin_users`. Even admins cannot insert, edit or delete registrations or draws directly.
- Database triggers make entry numbers, customer details, draw history and the activity log **unchangeable and undeletable**. Counters can only go up.
- The `/control-panel-secret` address is not the protection; the login and database rules are. The dashboard is marked `noindex`.

## Tests run during development

Local tests in `npm test` run the real migration on Postgres (PGlite) with stand-ins for Supabase's roles and auth. They cover:

- same mobile ×5 → 5 different sequential numbers
- independent PET/DSL counters
- manual and online sharing counters
- retry returns the same entry
- invalid input never uses up a number
- closed / not-started / ended campaign
- entry numbers can't be edited or deleted
- anonymous and non-admin access blocked
- Petrol and Diesel draws (3 winners each; diesel winners from 3 different states)
- 3 winners with distinct entries and customers
- all-or-nothing when there aren't enough customers
- draw idempotency
- previous-winner rules and disqualification
- fairness: chi-square over 2,100 draws, Rahul 3 entries (2 tickets each) vs Amit 1 → 6/7 vs 1/7; also multi-winner inclusion, and the 3-entry bonus threshold
- unbiased random index
- SMS status roll-up, including that winner SMS don't affect confirmation status
- dashboard stats
- rate limiter
- realtime publication
- reset script
- MSG91 payloads and delivery-report parsing

**Needs your live project to confirm** (covered by `npm run e2e` and the SMS page test button):

- true parallel registrations against hosted Postgres (row locking is standard Postgres behaviour, but PGlite runs on a single connection)
- deployed Edge Functions
- Realtime delivery to the dashboard
- real MSG91 sending and delivery reports

## Project layout

```
src/pages/public/RegisterPage.tsx      bilingual customer form + success screen
src/pages/admin/*                      dashboard, manual entry, registrations, draw, winners, SMS, QR, settings, activity
supabase/migrations/…_init.sql         tables, numbering, draw, RLS, realtime
supabase/functions/register            public + manual registration
supabase/functions/sms-admin           SMS status, retry, test, winner SMS
supabase/functions/sms-webhook         MSG91 delivery reports
supabase/reset_before_launch.sql       one-time pre-launch reset
scripts/e2e-check.mjs                  live end-to-end check
tests/                                 local tests
```

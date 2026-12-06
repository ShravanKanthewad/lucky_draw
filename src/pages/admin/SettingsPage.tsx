import { useEffect, useState, type ReactNode } from 'react';
import { KeyRound, Lock, Megaphone, MessageSquare, Save, Ticket, Trophy, Unlock } from 'lucide-react';
import { dbErrorMessage, supabase } from '../../lib/supabase';
import { ordinal, resolveDrawConfig, type AdminSettings, type DrawConfiguration, type DrawType, type PreviousWinnerPolicy, type SmsSettings } from '../../lib/types';
import { formatDateTime, todayIst } from '../../lib/format';
import { Alert, Button, Card, CardHeader, Field, Modal, PageHeader, Spinner, cx, inputCls, useToast } from '../../components/ui';

const DEFAULT_SMS: SmsSettings = {
  enabled: false,
  template_id: '',
  sender_id: '',
  dlt_template_id: '',
  var_name: 'name',
  var_fuel: 'fuel',
  var_entry: 'entry',
  template_text: 'Thank you for registering at Shravan Petrol Pump Lucky Draw! Name: {name} Fuel: {fuel} Your Entry Number: {entry} Best of luck!',
  winner_template_id: '',
  winner_var_name: 'name',
  winner_var_entry: 'entry',
  winner_var_prize: 'prize',
  winner_template_text:
    'Congratulations {name}! Your entry {entry} has WON {prize} in the Shravan Petrol Pump Lucky Draw. Please visit the pump with this SMS to collect your prize.',
};

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', checked ? 'bg-brand-700' : 'bg-slate-300')}
      >
        <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </button>
      <span className="text-sm font-medium">{label}</span>
    </label>
  );
}

export default function SettingsPage() {
  const toast = useToast();
  const [saved, setSaved] = useState<AdminSettings | null>(null);
  const [s, setS] = useState<AdminSettings | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusModal, setStatusModal] = useState(false);
  const [pw, setPw] = useState({ a: '', b: '' });
  const [pwBusy, setPwBusy] = useState(false);

  const load = async () => {
    const { data, error } = await supabase.from('admin_settings').select('*').eq('id', true).single();
    if (error) return setError(dbErrorMessage(error));
    const v = {
      ...data,
      sms_settings: { ...DEFAULT_SMS, ...(data.sms_settings ?? {}) },
      draw_configuration: resolveDrawConfig(data.draw_configuration),
    } as AdminSettings;
    setSaved(v);
    setS(v);
  };
  useEffect(() => {
    load();
    if (window.location.hash === '#sms') setTimeout(() => document.getElementById('sms')?.scrollIntoView({ behavior: 'smooth' }), 300);
  }, []);

  if (!s || !saved) return error ? <Alert>{error}</Alert> : <div className="grid place-items-center py-20"><Spinner /></div>;

  const dirty = JSON.stringify({ ...s, campaign_status: saved.campaign_status }) !== JSON.stringify(saved);
  const set = <K extends keyof AdminSettings>(k: K, v: AdminSettings[K]) => setS({ ...s, [k]: v });
  const setSms = <K extends keyof SmsSettings>(k: K, v: SmsSettings[K]) => setS({ ...s, sms_settings: { ...s.sms_settings, [k]: v } });
  const setDraw = <K extends keyof DrawConfiguration>(k: K, v: DrawConfiguration[K]) => setS({ ...s, draw_configuration: { ...s.draw_configuration, [k]: v } });
  const setPrize = (t: DrawType, i: number, v: string) => {
    const list = [...(s.draw_configuration.prizes[t] ?? [])];
    while (list.length <= i) list.push(`${ordinal(list.length + 1)} Prize`);
    list[i] = v;
    setDraw('prizes', { ...s.draw_configuration.prizes, [t]: list });
  };

  const save = async () => {
    if (s.campaign_start_date && s.campaign_end_date && s.campaign_end_date < s.campaign_start_date) {
      return toast('error', 'End date must be on or after the start date');
    }
    if (s.sms_settings.enabled && !s.sms_settings.template_id.trim()) {
      return toast('error', 'Enter the MSG91 template ID before turning SMS on');
    }
    setSaving(true);
    const { error } = await supabase
      .from('admin_settings')
      .update({
        campaign_name: s.campaign_name.trim() || 'Shravan Petrol Pump Lucky Draw',
        campaign_start_date: s.campaign_start_date || null,
        campaign_end_date: s.campaign_end_date || null,
        prize_description: s.prize_description?.trim() || null,
        draw_date: s.draw_date || null,
        announcement_text: s.announcement_text?.trim() || null,
        closed_message: s.closed_message?.trim() || null,
        draw_configuration: {
          ...s.draw_configuration,
          prizes: Object.fromEntries(
            Object.entries(s.draw_configuration.prizes).map(([t, list]) => [t, list.map((p, i) => p.trim() || `${ordinal(i + 1)} Prize`)]),
          ),
        },
        sms_settings: Object.fromEntries(Object.entries(s.sms_settings).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])),
      })
      .eq('id', true);
    setSaving(false);
    if (error) return toast('error', dbErrorMessage(error));
    toast('success', 'Settings saved');
    load();
  };

  const toggleStatus = async () => {
    const next = saved.campaign_status === 'open' ? 'closed' : 'open';
    const { error } = await supabase.from('admin_settings').update({ campaign_status: next }).eq('id', true);
    setStatusModal(false);
    if (error) return toast('error', dbErrorMessage(error));
    toast('success', next === 'open' ? 'Registration is now OPEN' : 'Registration is now CLOSED');
    setSaved({ ...saved, campaign_status: next });
    setS({ ...s, campaign_status: next });
  };

  const changePassword = async () => {
    if (pw.a.length < 10) return toast('error', 'Use at least 10 characters');
    if (pw.a !== pw.b) return toast('error', 'Passwords do not match');
    setPwBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw.a });
    setPwBusy(false);
    if (error) return toast('error', error.message);
    setPw({ a: '', b: '' });
    supabase.rpc('log_admin_action', { p_action: 'password_changed', p_details: {} });
    toast('success', 'Password changed. Share the new password with everyone who uses this login.');
  };

  const open = saved.campaign_status === 'open';
  const today = todayIst();
  const outsideDates =
    open && ((saved.campaign_start_date && today < saved.campaign_start_date) || (saved.campaign_end_date && today > saved.campaign_end_date));
  const policy = s.draw_configuration.previous_winner_policy;

  return (
    <>
      <PageHeader title="Settings" subtitle={`Last saved ${formatDateTime(saved.updated_at)}`} actions={<Button icon={<Save className="size-4" />} loading={saving} disabled={!dirty} onClick={save}>Save changes</Button>} />

      <div className="space-y-6">
        <Card className={cx('flex flex-wrap items-center justify-between gap-4 p-5', open ? 'ring-2 ring-emerald-200' : 'ring-2 ring-red-200')}>
          <div className="flex items-center gap-4">
            <div className={cx('grid size-12 place-items-center rounded-xl', open ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700')}>
              {open ? <Unlock className="size-6" /> : <Lock className="size-6" />}
            </div>
            <div>
              <div className="text-lg font-bold">Registration is {open ? 'OPEN' : 'CLOSED'}</div>
              <div className="text-sm text-slate-500">
                {open ? 'Customers can register online and manually.' : 'No new entries or entry numbers are created. Existing entries are kept.'}
              </div>
              {outsideDates && <div className="mt-1 text-sm font-medium text-amber-700">Note: today is outside the campaign dates, so registration is effectively closed.</div>}
            </div>
          </div>
          <Button variant={open ? 'danger' : 'primary'} onClick={() => setStatusModal(true)}>
            {open ? 'Close registration' : 'Open registration'}
          </Button>
        </Card>

        <Card>
          <CardHeader title="Campaign" icon={<Megaphone className="size-5" />} />
          <div className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Campaign name">
              <input value={s.campaign_name} maxLength={100} onChange={(e) => set('campaign_name', e.target.value)} className={inputCls} />
            </Field>
            <Field label="Prize description" hint="Shown on the registration page and poster">
              <input value={s.prize_description ?? ''} maxLength={200} onChange={(e) => set('prize_description', e.target.value)} className={inputCls} placeholder="e.g. 1st prize LED TV, 10 × 5 litres free petrol" />
            </Field>
            <Field label="Campaign start date" hint="Registration opens on this date (IST). Leave empty for no limit.">
              <input type="date" value={s.campaign_start_date ?? ''} onChange={(e) => set('campaign_start_date', e.target.value || null)} className={inputCls} />
            </Field>
            <Field label="Campaign end date" hint="Registration closes after this date (IST).">
              <input type="date" value={s.campaign_end_date ?? ''} onChange={(e) => set('campaign_end_date', e.target.value || null)} className={inputCls} />
            </Field>
            <Field label="Draw date">
              <input type="date" value={s.draw_date ?? ''} onChange={(e) => set('draw_date', e.target.value || null)} className={inputCls} />
            </Field>
            <div className="hidden md:block" />
            <Field label="Announcement text" hint="Optional message at the top of the registration form (English and/or Hindi)">
              <textarea rows={3} value={s.announcement_text ?? ''} maxLength={500} onChange={(e) => set('announcement_text', e.target.value)} className={inputCls} />
            </Field>
            <Field label="Message when registration is closed" hint="Leave empty for the default bilingual message">
              <textarea rows={3} value={s.closed_message ?? ''} maxLength={500} onChange={(e) => set('closed_message', e.target.value)} className={inputCls} />
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Prizes" subtitle="Default number of winners and prize names for each category" icon={<Trophy className="size-5" />} />
          <div className="space-y-5 p-5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-medium">Winners per draw</span>
              <div className="flex rounded-xl bg-slate-100 p-1 text-sm font-semibold">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" onClick={() => setDraw('winners_per_draw', n)} className={cx('rounded-lg px-3.5 py-1.5', s.draw_configuration.winners_per_draw === n ? 'bg-white text-brand-900 shadow-sm' : 'text-slate-600')}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              {(['petrol', 'diesel', 'combined'] as DrawType[]).map((t) => (
                <div key={t} className="rounded-xl border border-slate-200 p-4">
                  <div className="mb-3 font-semibold capitalize">{t} draw</div>
                  <div className="space-y-2">
                    {Array.from({ length: s.draw_configuration.winners_per_draw }).map((_, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <span className="w-9 shrink-0 text-xs font-bold text-slate-500">{ordinal(i + 1)}</span>
                        <input
                          value={s.draw_configuration.prizes[t]?.[i] ?? `${ordinal(i + 1)} Prize`}
                          maxLength={60}
                          onChange={(e) => setPrize(t, i, e.target.value)}
                          className={cx(inputCls, 'py-2')}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500">Keep prize names short (up to 30 characters) — they are sent in the winner SMS.</p>
            <Toggle checked={s.draw_configuration.one_prize_per_customer} onChange={(v) => setDraw('one_prize_per_customer', v)} label="One prize per customer in the same draw (recommended)" />
            <Toggle checked={s.draw_configuration.auto_winner_sms} onChange={(v) => setDraw('auto_winner_sms', v)} label="Send “You have won” SMS automatically after winners are revealed" />
          </div>
        </Card>

        <Card>
          <CardHeader title="Earlier winners" subtitle="Can customers who won in a previous draw win again in a later draw?" icon={<Ticket className="size-5" />} />
          <div className="space-y-2 p-5">
            {([
              ['allow_all', 'Allow all entries (default)', 'Every entry takes part in every draw, even if it has won before.'],
              ['exclude_winning_entries', 'Exclude entries that already won', 'A winning entry number cannot win again. The same customer\'s other entries still take part.'],
              ['exclude_winner_mobiles', 'Exclude customers who already won', 'All entries from a mobile number that has won are excluded from later draws.'],
            ] as [PreviousWinnerPolicy, string, string][]).map(([v, title, text]) => (
              <label key={v} className={cx('flex cursor-pointer gap-3 rounded-xl border-2 p-3', policy === v ? 'border-brand-700 bg-brand-50/50' : 'border-slate-200')}>
                <input type="radio" name="policy" className="mt-1 accent-brand-800" checked={policy === v} onChange={() => setDraw('previous_winner_policy', v)} />
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-sm text-slate-500">{text}</span>
                </span>
              </label>
            ))}
          </div>
        </Card>

        <Card>
          <div id="sms" />
          <CardHeader title="SMS (MSG91)" subtitle="Indian DLT rules apply: use your registered sender ID and approved template" icon={<MessageSquare className="size-5" />} />
          <div className="space-y-4 p-5">
            <Toggle checked={s.sms_settings.enabled} onChange={(v) => setSms('enabled', v)} label="Send confirmation SMS after every registration" />
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="MSG91 template ID" hint="From MSG91 → SMS → Templates (linked to your DLT template)">
                <input value={s.sms_settings.template_id} onChange={(e) => setSms('template_id', e.target.value)} className={cx(inputCls, 'font-mono')} />
              </Field>
              <Field label="Sender ID (header)" hint="6-letter DLT-registered header, e.g. SHRVAN (for reference)">
                <input value={s.sms_settings.sender_id} maxLength={6} onChange={(e) => setSms('sender_id', e.target.value.toUpperCase())} className={cx(inputCls, 'font-mono uppercase')} />
              </Field>
              <Field label="DLT template ID" hint="19-digit ID from your DLT portal (for reference)">
                <input value={s.sms_settings.dlt_template_id} onChange={(e) => setSms('dlt_template_id', e.target.value)} className={cx(inputCls, 'font-mono')} />
              </Field>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Variable for name" hint="As written in the MSG91 template, e.g. ##name##">
                <input value={s.sms_settings.var_name} onChange={(e) => setSms('var_name', e.target.value)} className={cx(inputCls, 'font-mono')} />
              </Field>
              <Field label="Variable for fuel">
                <input value={s.sms_settings.var_fuel} onChange={(e) => setSms('var_fuel', e.target.value)} className={cx(inputCls, 'font-mono')} />
              </Field>
              <Field label="Variable for entry number">
                <input value={s.sms_settings.var_entry} onChange={(e) => setSms('var_entry', e.target.value)} className={cx(inputCls, 'font-mono')} />
              </Field>
            </div>
            <Field label="Message text (for logs/preview)" hint="Must match your DLT-approved template. Use {name}, {fuel}, {entry}. The actual SMS text comes from the MSG91 template.">
              <textarea rows={3} value={s.sms_settings.template_text} onChange={(e) => setSms('template_text', e.target.value)} className={inputCls} />
            </Field>
            <div className="rounded-xl bg-slate-50 p-3 text-sm">
              <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Preview</div>
              {s.sms_settings.template_text.replaceAll('{name}', 'Rahul').replaceAll('{fuel}', 'Petrol').replaceAll('{entry}', 'PET-0001')}
            </div>
            <div className="border-t border-slate-100 pt-5">
              <div className="mb-1 font-semibold">Winner SMS — “You have won”</div>
              <p className="mb-4 text-sm text-slate-500">A second DLT-approved template, sent to each lucky draw winner.</p>
              <div className="grid gap-4 md:grid-cols-4">
                <Field label="Winner template ID">
                  <input value={s.sms_settings.winner_template_id} onChange={(e) => setSms('winner_template_id', e.target.value)} className={cx(inputCls, 'font-mono')} />
                </Field>
                <Field label="Variable for name">
                  <input value={s.sms_settings.winner_var_name} onChange={(e) => setSms('winner_var_name', e.target.value)} className={cx(inputCls, 'font-mono')} />
                </Field>
                <Field label="Variable for entry number">
                  <input value={s.sms_settings.winner_var_entry} onChange={(e) => setSms('winner_var_entry', e.target.value)} className={cx(inputCls, 'font-mono')} />
                </Field>
                <Field label="Variable for prize">
                  <input value={s.sms_settings.winner_var_prize} onChange={(e) => setSms('winner_var_prize', e.target.value)} className={cx(inputCls, 'font-mono')} />
                </Field>
              </div>
              <div className="mt-4">
                <Field label="Winner message text (for logs/preview)" hint="Must match your DLT-approved winner template. Use {name}, {entry}, {prize}.">
                  <textarea rows={3} value={s.sms_settings.winner_template_text} onChange={(e) => setSms('winner_template_text', e.target.value)} className={inputCls} />
                </Field>
              </div>
              <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm">
                <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Preview</div>
                {s.sms_settings.winner_template_text.replaceAll('{name}', 'Rahul').replaceAll('{entry}', 'PET-0007').replaceAll('{prize}', s.draw_configuration.prizes.petrol?.[0] ?? '1st Prize')}
              </div>
            </div>
            <Alert tone="info">
              The MSG91 auth key is <b>never</b> stored here or in the browser. It is set as a server secret: <code className="rounded bg-white/60 px-1">supabase secrets set MSG91_AUTH_KEY=…</code>. Check the SMS page to confirm it is set.
            </Alert>
          </div>
        </Card>

        <Card>
          <CardHeader title="Admin password" subtitle="This is the shared login used by everyone who operates the dashboard" icon={<KeyRound className="size-5" />} />
          <div className="grid gap-4 p-5 md:grid-cols-3">
            <input type="password" autoComplete="new-password" placeholder="New password (min 10 characters)" value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} className={inputCls} />
            <input type="password" autoComplete="new-password" placeholder="Repeat new password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} className={inputCls} />
            <Button variant="secondary" loading={pwBusy} onClick={changePassword}>Change password</Button>
          </div>
        </Card>
      </div>

      {dirty && (
        <div className="sticky bottom-4 mt-6 flex items-center justify-between gap-3 rounded-2xl bg-charcoal-900 px-5 py-3 text-white shadow-xl">
          <span className="text-sm">You have unsaved changes</span>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" className="text-white hover:bg-white/10" onClick={() => setS(saved)}>Discard</Button>
            <Button size="sm" variant="gold" loading={saving} onClick={save}>Save changes</Button>
          </div>
        </div>
      )}

      <Modal
        open={statusModal}
        onClose={() => setStatusModal(false)}
        title={open ? 'Close registration?' : 'Open registration?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setStatusModal(false)}>Cancel</Button>
            <Button variant={open ? 'danger' : 'primary'} onClick={toggleStatus}>{open ? 'Yes, close registration' : 'Yes, open registration'}</Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          {open
            ? 'The public form will show a “registration closed” message and manual registration will also stop. No entry numbers will be issued. All existing registrations are kept.'
            : 'Customers will be able to register again, online and at the counter. Numbering continues from the last number.'}
        </p>
      </Modal>
    </>
  );
}

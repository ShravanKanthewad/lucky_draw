import { useCallback, useEffect, useState } from 'react';
import { CheckCheck, MessageCircle, PencilLine, PhoneOff, RotateCcw, Save, Send } from 'lucide-react';
import { dbErrorMessage, supabase } from '../../lib/supabase';
import { useRealtime } from '../../lib/realtime';
import { formatDate, formatDateTime, formatMobile, formatShortTime, formatVehicle, istDate, nf, todayIst } from '../../lib/format';
import type { Registration } from '../../lib/types';
import {
  DEFAULT_WA_CONFIRMATION,
  DEFAULT_WA_WINNER,
  WA_VARIABLES,
  entryVars,
  renderWa,
  sendWhatsApp,
  skipWhatsApp,
  useWaTemplates,
} from '../../lib/whatsapp';
import { Alert, Button, Card, CardHeader, EmptyState, EntryNumber, PageHeader, cx, inputCls, useToast } from '../../components/ui';

interface LogRow {
  id: number;
  kind: 'confirmation' | 'winner';
  action: 'opened' | 'skipped';
  created_at: string;
  created_by_email: string | null;
  registration: Pick<Registration, 'id' | 'entry_number' | 'customer_name' | 'mobile_number' | 'vehicle_number' | 'fuel_type' | 'created_at'> | null;
}

const SAMPLE = {
  id: 'x',
  entry_number: 'PET-0012',
  customer_name: 'Rahul Patil',
  mobile_number: '9876543210',
  vehicle_number: 'MH12AB1234',
  fuel_type: 'petrol' as const,
  created_at: new Date().toISOString(),
};

export default function WhatsAppPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'pending' | 'sent'>('pending');
  const [pending, setPending] = useState<Registration[] | null>(null);
  const [sent, setSent] = useState<LogRow[] | null>(null);
  const [error, setError] = useState('');
  const [templates, saveTemplates] = useWaTemplates();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(templates);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Set<string>>(new Set());

  useEffect(() => setDraft(templates), [templates]);

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      supabase.rpc('whatsapp_pending', { p_limit: 500 }),
      supabase
        .from('whatsapp_log')
        .select('id, kind, action, created_at, created_by_email, registration:registrations(id, entry_number, customer_name, mobile_number, vehicle_number, fuel_type, created_at)')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);
    if (p.error) return setError(dbErrorMessage(p.error));
    if (s.error) return setError(dbErrorMessage(s.error));
    setError('');
    setPending(p.data as Registration[]);
    setSent(s.data as unknown as LogRow[]);
    setDone(new Set());
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useRealtime(['registrations', 'whatsapp_log'], load, 600);

  const send = (r: Registration) => {
    setDone((d) => new Set(d).add(r.id));
    sendWhatsApp({ registrationId: r.id, mobile: r.mobile_number, text: renderWa(templates.confirmation, entryVars(r)) }).catch((e) => {
      toast('error', `Could not record the message for ${r.entry_number}: ${dbErrorMessage(e)}`);
      setDone((d) => { const n = new Set(d); n.delete(r.id); return n; });
    });
  };

  const skip = async (r: Registration) => {
    setDone((d) => new Set(d).add(r.id));
    try {
      await skipWhatsApp(r.id);
      toast('info', `${r.entry_number} marked as "no WhatsApp"`);
    } catch (e) {
      toast('error', dbErrorMessage(e as Error));
      setDone((d) => { const n = new Set(d); n.delete(r.id); return n; });
    }
  };

  const resend = (row: LogRow) => {
    const r = row.registration;
    if (!r) return;
    sendWhatsApp({ registrationId: r.id, mobile: r.mobile_number, text: renderWa(templates.confirmation, entryVars(r)) }).catch((e) =>
      toast('error', dbErrorMessage(e)),
    );
  };

  const save = async () => {
    setSaving(true);
    try {
      await saveTemplates(draft);
      toast('success', 'WhatsApp messages saved');
      setEditing(false);
    } catch (e) {
      toast('error', dbErrorMessage(e as Error));
    } finally {
      setSaving(false);
    }
  };

  const visible = pending?.filter((r) => !done.has(r.id)) ?? null;
  const today = todayIst();
  const sentToday = sent?.filter((s) => s.kind === 'confirmation' && istDate(s.created_at) === today).length ?? 0;

  return (
    <>
      <PageHeader
        title="WhatsApp Confirmations"
        subtitle="Send each customer their entry number from your business WhatsApp — one tap, then press Send in WhatsApp."
        actions={<Button variant="secondary" icon={<PencilLine className="size-4" />} onClick={() => setEditing((e) => !e)}>Edit message</Button>}
      />

      <Card className="mb-6 p-5">
        <ol className="grid gap-3 text-sm sm:grid-cols-3">
          {[
            ['Open this page on the phone (or computer) where your business WhatsApp is logged in.', 'On a computer, open web.whatsapp.com once and scan the QR with your business phone.'],
            ['Tap the green “WhatsApp” button next to a customer.', 'WhatsApp opens with the confirmation message already written.'],
            ['Press Send in WhatsApp, then come back here for the next one.', 'The customer moves to “Sent”. Customers without WhatsApp: tap “No WhatsApp”.'],
          ].map(([t, sub], i) => (
            <li key={i} className="flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#25D366] text-sm font-bold text-white">{i + 1}</span>
              <span>
                <span className="font-semibold text-charcoal-900">{t}</span>
                <span className="mt-0.5 block text-slate-500">{sub}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      {editing && (
        <Card className="mb-6">
          <CardHeader title="WhatsApp message text" subtitle={`Use ${WA_VARIABLES.map((v) => `{${v}}`).join(' ')} — winner message also {prize}. *text* shows in bold.`} icon={<MessageCircle className="size-5" />} />
          <div className="grid gap-6 p-5 lg:grid-cols-2">
            {(['confirmation', 'winner'] as const).map((k) => (
              <div key={k}>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-sm font-semibold">{k === 'confirmation' ? 'Registration confirmation' : 'Winner message'}</label>
                  <button className="flex items-center gap-1 text-xs font-medium text-brand-800 hover:underline" onClick={() => setDraft({ ...draft, [k]: k === 'confirmation' ? DEFAULT_WA_CONFIRMATION : DEFAULT_WA_WINNER })}>
                    <RotateCcw className="size-3" /> Default
                  </button>
                </div>
                <textarea rows={14} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} className={cx(inputCls, 'font-mono text-xs leading-relaxed')} />
                <div className="mt-2 rounded-xl bg-[#e7ffdb] p-3 text-sm whitespace-pre-wrap text-charcoal-900 shadow-inner">
                  {renderWa(draft[k], entryVars(SAMPLE, '1st Prize'))}
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
            <Button variant="secondary" onClick={() => { setDraft(templates); setEditing(false); }}>Cancel</Button>
            <Button icon={<Save className="size-4" />} loading={saving} onClick={save}>Save messages</Button>
          </div>
        </Card>
      )}

      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-4 flex gap-2">
        <button onClick={() => setTab('pending')} className={cx('rounded-full px-4 py-2 text-sm font-semibold', tab === 'pending' ? 'bg-charcoal-900 text-white' : 'bg-white text-charcoal-700 ring-1 ring-slate-200')}>
          To send {visible ? `(${nf.format(visible.length)}${pending && pending.length >= 500 ? '+' : ''})` : ''}
        </button>
        <button onClick={() => setTab('sent')} className={cx('rounded-full px-4 py-2 text-sm font-semibold', tab === 'sent' ? 'bg-charcoal-900 text-white' : 'bg-white text-charcoal-700 ring-1 ring-slate-200')}>
          Sent · {sentToday} today
        </button>
      </div>

      {tab === 'pending' && (
        <Card className="overflow-hidden">
          {visible === null && <div className="p-4"><div className="skeleton h-24" /></div>}
          {visible?.length === 0 && (
            <EmptyState icon={<CheckCheck className="size-10 text-[#25D366]" />} title="All caught up" text="Every registered customer has been sent a WhatsApp confirmation. New registrations appear here automatically." />
          )}
          <ul className="divide-y divide-slate-100">
            {visible?.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                <EntryNumber value={r.entry_number} fuel={r.fuel_type} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{r.customer_name}</div>
                  <div className="text-xs text-slate-500">
                    +91 {formatMobile(r.mobile_number)}{r.vehicle_number ? ` · ${formatVehicle(r.vehicle_number)}` : ''} · {formatDate(r.created_at)} {formatShortTime(r.created_at)}
                  </div>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  <button
                    onClick={() => send(r)}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 text-sm font-bold text-white shadow-sm hover:bg-[#1ebe5b] sm:flex-none"
                  >
                    <Send className="size-4" /> WhatsApp
                  </button>
                  <Button variant="ghost" size="sm" className="h-10" icon={<PhoneOff className="size-4" />} onClick={() => skip(r)} title="Customer has no WhatsApp (e.g. keypad phone)">
                    No WhatsApp
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {tab === 'sent' && (
        <Card className="overflow-hidden">
          {sent?.length === 0 && <EmptyState icon={<MessageCircle className="size-10" />} title="Nothing sent yet" />}
          <ul className="divide-y divide-slate-100">
            {sent?.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                {s.registration && <EntryNumber value={s.registration.entry_number} fuel={s.registration.fuel_type} size="sm" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{s.registration?.customer_name}</div>
                  <div className="text-xs text-slate-500">
                    {s.action === 'skipped' ? 'Marked “no WhatsApp”' : s.kind === 'winner' ? 'Winner message opened' : 'Confirmation opened in WhatsApp'} · {formatDateTime(s.created_at)} · {s.created_by_email ? `by ${s.created_by_email}` : 'from the registration form'}
                  </div>
                </div>
                {s.registration && s.kind === 'confirmation' && (
                  <Button variant="ghost" size="sm" icon={<Send className="size-4" />} onClick={() => resend(s)}>Send again</Button>
                )}
              </li>
            ))}
          </ul>
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
            WhatsApp does not tell this app whether Send was pressed — “opened” means the message was opened for sending from this dashboard.
          </p>
        </Card>
      )}
    </>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronLeft, ChevronRight, MessageSquare, RefreshCw, Send, Settings, XCircle } from 'lucide-react';
import { ADMIN_BASE, callFunction, dbErrorMessage, supabase } from '../../lib/supabase';
import { useRealtime } from '../../lib/realtime';
import type { SmsLog } from '../../lib/types';
import { formatDateTime, formatMobile, isValidMobile, normalizeMobileInput } from '../../lib/format';
import { Alert, Button, Card, CardHeader, EmptyState, PageHeader, SmsBadge, cx, inputCls, useToast } from '../../components/ui';

interface SmsStatusInfo {
  auth_key_configured: boolean;
  webhook_token_configured: boolean;
  webhook_url: string;
  enabled: boolean;
  template_id_set: boolean;
  winner_template_id_set: boolean;
  ready: boolean;
  problem: string | null;
  winner_ready: boolean;
  winner_problem: string | null;
}

const PAGE = 30;

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-red-500" />}
      <span className={ok ? '' : 'text-slate-600'}>{label}</span>
    </li>
  );
}

export default function SmsPage() {
  const toast = useToast();
  const [info, setInfo] = useState<SmsStatusInfo | null>(null);
  const [infoError, setInfoError] = useState('');
  const [logs, setLogs] = useState<(SmsLog & { registrations?: { entry_number: string; customer_name: string } | null })[] | null>(null);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(0);
  const [counts, setCounts] = useState({ failed: 0, unsent: 0 });
  const [busy, setBusy] = useState('');
  const [testMobile, setTestMobile] = useState('');
  const [testWhich, setTestWhich] = useState<'confirmation' | 'winner'>('confirmation');
  const [kind, setKind] = useState('');

  const loadInfo = useCallback(async () => {
    try {
      setInfo(await callFunction<SmsStatusInfo>('sms-admin', { action: 'status' }, true));
      setInfoError('');
    } catch (e) {
      setInfoError(`Could not reach the sms-admin Edge Function: ${(e as Error).message}. Is it deployed?`);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    let q = supabase.from('sms_logs').select('*, registrations(entry_number, customer_name)', { count: 'exact' }).order('created_at', { ascending: false });
    if (status) q = q.eq('delivery_status', status);
    if (kind) q = q.eq('kind', kind);
    const { data, count, error } = await q.range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) return toast('error', dbErrorMessage(error));
    setLogs(data as typeof logs);
    setCount(count ?? 0);
    const [f, u] = await Promise.all([
      supabase.from('registrations').select('id', { count: 'exact', head: true }).eq('sms_status', 'failed'),
      supabase.from('registrations').select('id', { count: 'exact', head: true }).in('sms_status', ['not_configured', 'pending']),
    ]);
    setCounts({ failed: f.count ?? 0, unsent: u.count ?? 0 });
  }, [status, kind, page, toast]);

  useEffect(() => {
    loadInfo();
  }, [loadInfo]);
  useEffect(() => {
    loadLogs();
  }, [loadLogs]);
  useRealtime(['sms_logs', 'registrations'], loadLogs, 800);

  const retryAll = async () => {
    setBusy('retry');
    try {
      const r = await callFunction<{ summary: { attempted: number; sent: number; failed: number }; more_remaining: boolean }>('sms-admin', { action: 'retry_failed' }, true);
      toast(r.summary.failed ? 'error' : 'success', `Attempted ${r.summary.attempted}: ${r.summary.sent} sent, ${r.summary.failed} failed${r.more_remaining ? ' — run again for more' : ''}`);
      loadLogs();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const sendTest = async () => {
    if (!isValidMobile(testMobile)) return toast('error', 'Enter a valid 10-digit mobile number');
    setBusy('test');
    try {
      const r = await callFunction<{ result: { status: string; error?: string; reason?: string } }>('sms-admin', { action: 'test', mobile: testMobile, which: testWhich }, true);
      if (r.result.status === 'sent') toast('success', 'Test SMS accepted by MSG91 — check the phone');
      else toast('error', `Test SMS ${r.result.status.replace('_', ' ')}: ${r.result.error ?? r.result.reason ?? ''}`);
      loadLogs();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <PageHeader
        title="SMS Notifications"
        subtitle="Confirmation SMS via MSG91. “Sent” means MSG91 accepted it; only a delivery report from MSG91 marks it “Delivered”."
        actions={<Link to={`${ADMIN_BASE}/settings#sms`}><Button variant="secondary" icon={<Settings className="size-4" />}>SMS settings</Button></Link>}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5">
          <div className="flex items-center gap-2 font-semibold"><MessageSquare className="size-5 text-brand-700" /> Setup status</div>
          {infoError && <div className="mt-3"><Alert>{infoError}</Alert></div>}
          {!info && !infoError && <div className="skeleton mt-3 h-24" />}
          {info && (
            <>
              <div className={cx('mt-3 rounded-xl px-3 py-2 text-sm font-semibold', info.ready ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>
                {info.ready ? 'Confirmation SMS active' : `Confirmation SMS not active: ${info.problem}`}
              </div>
              <div className={cx('mt-2 rounded-xl px-3 py-2 text-sm font-semibold', info.winner_ready ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>
                {info.winner_ready ? 'Winner SMS active' : `Winner SMS not active: ${info.winner_problem}`}
              </div>
              <ul className="mt-3 space-y-1.5">
                <Check ok={info.auth_key_configured} label="MSG91_AUTH_KEY secret set" />
                <Check ok={info.template_id_set} label="Confirmation template ID saved" />
                <Check ok={info.winner_template_id_set} label="Winner template ID saved" />
                <Check ok={info.enabled} label="SMS turned on in Settings" />
                <Check ok={info.webhook_token_configured} label="Delivery-report webhook token set" />
              </ul>
              <div className="mt-3 text-xs text-slate-500">
                Delivery-report webhook URL for MSG91:
                <div className="mt-1 break-all rounded bg-slate-50 p-2 font-mono">{info.webhook_url}</div>
              </div>
            </>
          )}
        </Card>

        <Card className="p-5">
          <div className="font-semibold">Resend confirmations</div>
          <div className="mt-3 grid grid-cols-2 gap-3 text-center">
            <div className="rounded-xl bg-red-50 p-3"><div className="text-2xl font-bold text-red-700">{counts.failed}</div><div className="text-xs text-red-800">failed</div></div>
            <div className="rounded-xl bg-slate-50 p-3"><div className="text-2xl font-bold">{counts.unsent}</div><div className="text-xs text-slate-600">never sent (SMS was off)</div></div>
          </div>
          <Button className="mt-4 w-full" icon={<RefreshCw className="size-4" />} loading={busy === 'retry'} disabled={!info?.ready || counts.failed + counts.unsent === 0} onClick={retryAll}>
            Send to all failed / unsent
          </Button>
          <p className="mt-2 text-xs text-slate-500">Registrations are never affected by SMS failures. Single entries can be retried from their details screen.</p>
        </Card>

        <Card className="p-5">
          <div className="font-semibold">Send a test SMS</div>
          <p className="mt-1 text-xs text-slate-500">Uses your template with sample values (Test Customer / PET-TEST).</p>
          <div className="mt-3 flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
            {(['confirmation', 'winner'] as const).map((w) => (
              <button key={w} onClick={() => setTestWhich(w)} className={cx('flex-1 rounded-md px-2 py-1.5', testWhich === w ? 'bg-white shadow-sm' : 'text-slate-600')}>
                {w === 'confirmation' ? 'Registration SMS' : 'Winner SMS'}
              </button>
            ))}
          </div>
          <div className="relative mt-3">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500">+91</span>
            <input type="tel" inputMode="numeric" value={testMobile} onChange={(e) => setTestMobile(normalizeMobileInput(e.target.value))} placeholder="Mobile number" className={cx(inputCls, 'pl-11')} />
          </div>
          <Button className="mt-3 w-full" variant="secondary" icon={<Send className="size-4" />} loading={busy === 'test'} onClick={sendTest}>Send test</Button>
        </Card>
      </div>

      <Card className="mt-6 overflow-hidden">
        <CardHeader
          title="SMS log"
          subtitle={`${count} attempts`}
          action={
            <div className="flex gap-2">
            <select value={kind} onChange={(e) => { setKind(e.target.value); setPage(0); }} className={cx(inputCls, 'h-9 w-auto py-0')}>
              <option value="">All messages</option>
              <option value="confirmation">Registration</option>
              <option value="winner">Winner</option>
              <option value="test">Test</option>
            </select>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} className={cx(inputCls, 'h-9 w-auto py-0')}>
              <option value="">All statuses</option>
              <option value="delivered">Delivered</option>
              <option value="sent">Sent</option>
              <option value="sending">Sending</option>
              <option value="failed">Failed</option>
            </select>
            </div>
          }
        />
        {logs?.length === 0 && <EmptyState icon={<MessageSquare className="size-10" />} title="No SMS sent yet" />}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            {!!logs?.length && (
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-2.5">Time</th><th className="px-4 py-2.5">Entry</th><th className="px-4 py-2.5">Mobile</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Details</th></tr>
              </thead>
            )}
            <tbody className="divide-y divide-slate-100">
              {logs === null && <tr><td className="p-4" colSpan={5}><div className="skeleton h-20" /></td></tr>}
              {logs?.map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{formatDateTime(l.created_at)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    {l.kind === 'winner' && <span className="mr-1.5 rounded bg-gold-100 px-1.5 py-0.5 text-xs font-semibold text-charcoal-900">🏆 Winner</span>}
                    {l.is_test ? <span className="rounded bg-violet-50 px-1.5 py-0.5 text-xs text-violet-800">Test</span> : (
                      <><span className="font-mono font-semibold">{l.registrations?.entry_number}</span> <span className="text-slate-500">{l.registrations?.customer_name}</span></>
                    )}
                    {l.attempt > 1 && <span className="ml-1 text-xs text-slate-400">(attempt {l.attempt})</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{formatMobile(l.mobile_number)}</td>
                  <td className="px-4 py-2.5"><SmsBadge status={l.delivery_status} /></td>
                  <td className="max-w-xs px-4 py-2.5 text-xs text-slate-500">
                    {l.error_message && <div className="text-red-700">{l.error_message}</div>}
                    {l.provider_status && <div>Report: {l.provider_status}</div>}
                    {l.provider_message_id && <div className="truncate font-mono">ID {l.provider_message_id}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {count > PAGE && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-4 py-3">
            <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)} icon={<ChevronLeft className="size-4" />}>Prev</Button>
            <Button variant="secondary" size="sm" disabled={(page + 1) * PAGE >= count} onClick={() => setPage(page + 1)}>Next <ChevronRight className="size-4" /></Button>
          </div>
        )}
      </Card>
    </>
  );
}

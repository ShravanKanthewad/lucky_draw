import { useCallback, useEffect, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpWideNarrow, Ban, Send, ChevronLeft, ChevronRight, Download, FileSpreadsheet, RefreshCw, RotateCcw, Search, Table2, Trophy, X } from 'lucide-react';
import { callFunction, dbErrorMessage, supabase } from '../../lib/supabase';
import { useRealtime } from '../../lib/realtime';
import type { DrawRecord, Registration, SmsLog } from '../../lib/types';
import { formatDate, formatDateTime, formatMobile, formatTime, formatVehicle, fuelLabel, istDayRange, nf } from '../../lib/format';
import { entryVars, renderWa, sendWhatsApp, useWaTemplates } from '../../lib/whatsapp';
import { downloadCsv, downloadXlsx, stamp, type Cell } from '../../lib/export';
import { Alert, Button, Card, EmptyState, EntryNumber, FuelBadge, Modal, PageHeader, SmsBadge, SourceBadge, cx, inputCls, useToast } from '../../components/ui';

interface Filters {
  q: string;
  fuel: '' | 'petrol' | 'diesel';
  source: '' | 'online' | 'manual';
  sms: '' | 'failed' | 'sent' | 'delivered' | 'not_configured';
  date: string;
  sort: 'newest' | 'oldest';
}
const EMPTY: Filters = { q: '', fuel: '', source: '', sms: '', date: '', sort: 'newest' };
const PAGE_SIZE = 25;

// PostgREST `or` filter values must not contain these characters.
const cleanSearch = (q: string) => q.replace(/[,()%*\\:"']/g, ' ').trim();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters(query: any, f: Filters) {
  const q = cleanSearch(f.q);
  if (q) {
    const digits = q.replace(/\D/g, '');
    const parts = [`customer_name.ilike.*${q}*`, `entry_number.ilike.*${q}*`];
    if (digits.length >= 3) parts.push(`mobile_number.ilike.*${digits.slice(-10)}*`);
    const plate = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (plate.length >= 3) parts.push(`vehicle_number.ilike.*${plate}*`);
    query = query.or(parts.join(','));
  }
  if (f.fuel) query = query.eq('fuel_type', f.fuel);
  if (f.source) query = query.eq('registration_source', f.source);
  if (f.sms) query = query.eq('sms_status', f.sms);
  if (f.date) {
    const { from, to } = istDayRange(f.date);
    query = query.gte('created_at', from).lt('created_at', to);
  }
  return query.order('created_at', { ascending: f.sort === 'oldest' }).order('entry_number', { ascending: true });
}

const EXPORT_HEADERS = ['Entry Number', 'Customer Name', 'Mobile Number', 'Vehicle Number', 'Fuel Type', 'Registration Date', 'Registration Time (IST)', 'Source', 'SMS Status', 'Disqualified', 'Registration ID'];
const toRow = (r: Registration): Cell[] => [
  r.entry_number,
  r.customer_name,
  r.mobile_number,
  r.vehicle_number ?? '',
  fuelLabel(r.fuel_type),
  formatDate(r.created_at),
  formatTime(r.created_at),
  r.registration_source === 'manual' ? 'Manual' : 'Online',
  r.sms_status,
  r.is_disqualified ? `Yes${r.disqualified_reason ? ` (${r.disqualified_reason})` : ''}` : 'No',
  r.id,
];

function DetailsModal({ reg, onClose, onChanged }: { reg: Registration | null; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [logs, setLogs] = useState<SmsLog[] | null>(null);
  const [wins, setWins] = useState<DrawRecord[]>([]);
  const [busy, setBusy] = useState('');
  const [reason, setReason] = useState('');
  const [confirmDq, setConfirmDq] = useState(false);
  const [current, setCurrent] = useState<Registration | null>(reg);
  const [wa, setWa] = useState<{ action: string; created_at: string }[]>([]);
  const [waTemplates] = useWaTemplates();

  const load = useCallback(async () => {
    if (!reg) return;
    const [l, w, r, wl] = await Promise.all([
      supabase.from('sms_logs').select('*').eq('registration_id', reg.id).order('created_at', { ascending: false }),
      supabase.from('draw_history').select('id, draw_number, draw_type, draw_timestamp, prize_label, prize_rank').eq('winning_registration_id', reg.id),
      supabase.from('registrations').select('*').eq('id', reg.id).single(),
      supabase.from('whatsapp_log').select('action, created_at').eq('registration_id', reg.id).eq('kind', 'confirmation').order('created_at', { ascending: false }),
    ]);
    setWa((wl.data as { action: string; created_at: string }[]) ?? []);
    setLogs((l.data as SmsLog[]) ?? []);
    setWins((w.data as DrawRecord[]) ?? []);
    if (r.data) setCurrent(r.data as Registration);
  }, [reg]);

  useEffect(() => {
    setCurrent(reg);
    setLogs(null);
    setConfirmDq(false);
    setReason('');
    load();
  }, [reg, load]);
  useRealtime(['sms_logs', 'whatsapp_log'], load);

  if (!reg || !current) return null;
  const r = current;

  const retry = async () => {
    setBusy('sms');
    try {
      const res = await callFunction<{ result: { status: string; error?: string; reason?: string } }>('sms-admin', { action: 'retry', registration_id: r.id }, true);
      const s = res.result.status;
      toast(s === 'sent' ? 'success' : 'error', s === 'sent' ? 'SMS sent to MSG91' : `SMS ${s.replace('_', ' ')}: ${res.result.error ?? res.result.reason ?? ''}`);
      load();
      onChanged();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const toggleDq = async () => {
    setBusy('dq');
    const { error } = await supabase.rpc('set_entry_disqualified', { p_registration_id: r.id, p_disqualified: !r.is_disqualified, p_reason: reason || null });
    setBusy('');
    setConfirmDq(false);
    if (error) return toast('error', dbErrorMessage(error));
    toast('success', r.is_disqualified ? 'Entry is eligible for draws again' : 'Entry excluded from future draws');
    load();
    onChanged();
  };

  return (
    <Modal open onClose={onClose} title="Registration details" wide>
      <div className="flex flex-wrap items-center gap-3">
        <EntryNumber value={r.entry_number} fuel={r.fuel_type} size="lg" />
        {r.is_disqualified && <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800">Excluded from draws</span>}
        {wins.length > 0 && <span className="flex items-center gap-1 rounded-full bg-gold-100 px-2.5 py-1 text-xs font-semibold text-charcoal-900"><Trophy className="size-3.5" /> Winner ×{wins.length}</span>}
      </div>
      <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div><dt className="text-slate-500">Customer name</dt><dd className="font-semibold">{r.customer_name}</dd></div>
        <div><dt className="text-slate-500">Mobile</dt><dd className="font-semibold">+91 {formatMobile(r.mobile_number)}</dd></div>
        <div><dt className="text-slate-500">Vehicle number</dt><dd className="font-mono font-semibold tracking-wider">{formatVehicle(r.vehicle_number)}</dd></div>
        <div><dt className="text-slate-500">Fuel type</dt><dd><FuelBadge fuel={r.fuel_type} /></dd></div>
        <div><dt className="text-slate-500">Source</dt><dd><SourceBadge source={r.registration_source} /></dd></div>
        <div><dt className="text-slate-500">Registered at</dt><dd>{formatDateTime(r.created_at)}</dd></div>
        <div><dt className="text-slate-500">SMS status</dt><dd><SmsBadge status={r.sms_status} /></dd></div>
        {r.disqualified_reason && <div className="sm:col-span-2"><dt className="text-slate-500">Exclusion reason</dt><dd>{r.disqualified_reason}</dd></div>}
        <div><dt className="text-slate-500">WhatsApp confirmation</dt><dd>{wa.length === 0 ? 'Not sent yet' : wa[0].action === 'skipped' ? 'Customer has no WhatsApp' : `Opened ${formatDateTime(wa[0].created_at)}`}</dd></div>
        <div className="sm:col-span-2"><dt className="text-slate-500">Record ID</dt><dd className="font-mono text-xs text-slate-500">{r.id}</dd></div>
      </dl>
      <p className="mt-3 text-xs text-slate-500">Entry numbers and customer details are permanent and cannot be edited.</p>

      {wins.length > 0 && (
        <div className="mt-5 rounded-xl bg-gold-100/60 p-3 text-sm">
          {wins.map((w) => (
            <div key={w.id}>🏆 Won draw #{w.draw_number} ({w.draw_type}) on {formatDateTime(w.draw_timestamp)}{w.prize_label ? ` — ${w.prize_label}` : ''}</div>
          ))}
        </div>
      )}

      <h4 className="mt-6 text-sm font-semibold">SMS attempts</h4>
      <div className="mt-2 space-y-2">
        {logs === null && <div className="skeleton h-10" />}
        {logs?.length === 0 && <p className="text-sm text-slate-500">No SMS attempts recorded.</p>}
        {logs?.map((l) => (
          <div key={l.id} className="rounded-lg border border-slate-200 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{l.kind === 'winner' ? '🏆 Winner SMS' : 'Confirmation'} · attempt {l.attempt} · {formatDateTime(l.created_at)}</span>
              <SmsBadge status={l.delivery_status} />
            </div>
            {l.error_message && <div className="mt-1 text-red-700">{l.error_message}</div>}
            {l.provider_message_id && <div className="mt-1 font-mono text-slate-500">MSG91 request: {l.provider_message_id}</div>}
            {l.provider_status && <div className="mt-0.5 text-slate-500">Provider report: {l.provider_status}</div>}
          </div>
        ))}
      </div>

      {confirmDq && (
        <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-medium text-red-900">
            {r.is_disqualified ? 'Make this entry eligible for future draws again?' : 'Exclude this entry from all future draws? (The entry is kept; past draws are not changed.)'}
          </p>
          {!r.is_disqualified && <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (e.g. test entry, fake details)" className={cx(inputCls, 'mt-3')} />}
          <div className="mt-3 flex gap-2">
            <Button variant="danger" size="sm" loading={busy === 'dq'} onClick={toggleDq}>Confirm</Button>
            <Button variant="secondary" size="sm" onClick={() => setConfirmDq(false)}>Cancel</Button>
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
        {!confirmDq && (
          <Button variant="ghost" size="sm" icon={r.is_disqualified ? <RotateCcw className="size-4" /> : <Ban className="size-4" />} onClick={() => setConfirmDq(true)}>
            {r.is_disqualified ? 'Make eligible again' : 'Exclude from draws'}
          </Button>
        )}
        <button
          onClick={() => sendWhatsApp({ registrationId: r.id, mobile: r.mobile_number, text: renderWa(waTemplates.confirmation, entryVars(r)) }).then(load).catch((e) => toast('error', dbErrorMessage(e)))}
          className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#25D366] px-3 text-sm font-semibold text-white hover:bg-[#1ebe5b]"
        >
          <Send className="size-4" /> WhatsApp
        </button>
        <Button variant="secondary" size="sm" icon={<RefreshCw className="size-4" />} loading={busy === 'sms'} disabled={r.sms_status === 'delivered' || r.sms_status === 'sending'} onClick={retry}>
          {r.sms_status === 'failed' ? 'Retry SMS' : 'Send SMS again'}
        </Button>
        <Button size="sm" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

export default function RegistrationsPage() {
  const toast = useToast();
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [qInput, setQInput] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Registration[] | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Registration | null>(null);
  const [exporting, setExporting] = useState<'' | 'csv' | 'xlsx'>('');

  // Debounce typing in the search box
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.q === qInput ? f : { ...f, q: qInput }));
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const load = useCallback(async () => {
    const from = page * PAGE_SIZE;
    const { data, count, error } = await applyFilters(supabase.from('registrations').select('*', { count: 'exact' }), filters).range(from, from + PAGE_SIZE - 1);
    if (error) return setError(dbErrorMessage(error));
    setError('');
    setRows(data as Registration[]);
    setCount(count ?? 0);
  }, [filters, page]);

  useEffect(() => {
    load();
  }, [load]);
  useRealtime(['registrations'], load, 800);

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(0);
  };

  const exportAll = async (kind: 'csv' | 'xlsx') => {
    setExporting(kind);
    try {
      const all: Registration[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await applyFilters(supabase.from('registrations').select('*'), filters).range(from, from + 999);
        if (error) throw error;
        all.push(...(data as Registration[]));
        if (data.length < 1000) break;
      }
      const name = `registrations-${stamp()}`;
      if (kind === 'csv') downloadCsv(`${name}.csv`, EXPORT_HEADERS, all.map(toRow));
      else downloadXlsx(`${name}.xlsx`, 'Registrations', EXPORT_HEADERS, all.map(toRow));
      supabase.rpc('log_admin_action', { p_action: 'export_registrations', p_details: { format: kind, rows: all.length, filters } });
      toast('success', `Exported ${nf.format(all.length)} registrations`);
    } catch (e) {
      toast('error', dbErrorMessage(e as Error));
    } finally {
      setExporting('');
    }
  };

  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const active = filters.q || filters.fuel || filters.source || filters.date || filters.sms;
  const selectCls = cx(inputCls, 'h-10 py-0');

  return (
    <>
      <PageHeader
        title="All Registrations"
        subtitle={`${nf.format(count)} ${active ? 'matching' : 'total'} entries`}
        actions={
          <>
            <Button variant="secondary" icon={<Download className="size-4" />} loading={exporting === 'csv'} onClick={() => exportAll('csv')}>CSV</Button>
            <Button variant="secondary" icon={<FileSpreadsheet className="size-4" />} loading={exporting === 'xlsx'} onClick={() => exportAll('xlsx')}>Excel</Button>
          </>
        }
      />

      <Card className="mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="relative xl:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search name, mobile, vehicle or entry no." className={cx(inputCls, 'h-10 pl-9')} />
          </div>
          <select value={filters.fuel} onChange={(e) => set('fuel', e.target.value as Filters['fuel'])} className={selectCls} aria-label="Fuel type">
            <option value="">All fuel types</option>
            <option value="petrol">Petrol only</option>
            <option value="diesel">Diesel only</option>
          </select>
          <select value={filters.source} onChange={(e) => set('source', e.target.value as Filters['source'])} className={selectCls} aria-label="Source">
            <option value="">All sources</option>
            <option value="online">Online (QR/link)</option>
            <option value="manual">Manual (counter)</option>
          </select>
          <input type="date" value={filters.date} onChange={(e) => set('date', e.target.value)} className={selectCls} aria-label="Registration date" />
          <div className="flex gap-2">
            <select value={filters.sms} onChange={(e) => set('sms', e.target.value as Filters['sms'])} className={selectCls} aria-label="SMS status">
              <option value="">Any SMS status</option>
              <option value="delivered">Delivered</option>
              <option value="sent">Sent</option>
              <option value="failed">Failed</option>
              <option value="not_configured">SMS off</option>
            </select>
            <button
              onClick={() => set('sort', filters.sort === 'newest' ? 'oldest' : 'newest')}
              className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-300 bg-white hover:bg-slate-50"
              title={filters.sort === 'newest' ? 'Newest first' : 'Oldest first'}
            >
              {filters.sort === 'newest' ? <ArrowDownWideNarrow className="size-4" /> : <ArrowUpWideNarrow className="size-4" />}
            </button>
          </div>
        </div>
        {active && (
          <button onClick={() => { setFilters(EMPTY); setQInput(''); setPage(0); }} className="mt-3 flex items-center gap-1 text-sm font-medium text-brand-800 hover:underline">
            <X className="size-4" /> Clear filters
          </button>
        )}
      </Card>

      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <Card className="overflow-hidden">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Entry No.</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Mobile</th>
                <th className="px-4 py-3">Vehicle</th>
                <th className="px-4 py-3">Fuel</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">SMS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows === null &&
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i}><td colSpan={9} className="px-4 py-3"><div className="skeleton h-5" /></td></tr>
                ))}
              {rows?.map((r) => (
                <tr key={r.id} onClick={() => setSelected(r)} className={cx('cursor-pointer hover:bg-brand-50/40', r.is_disqualified && 'opacity-50')}>
                  <td className="px-4 py-2.5"><EntryNumber value={r.entry_number} fuel={r.fuel_type} size="sm" /></td>
                  <td className="max-w-[200px] truncate px-4 py-2.5 font-medium">{r.customer_name}</td>
                  <td className="px-4 py-2.5 tabular-nums">{formatMobile(r.mobile_number)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs font-semibold">{formatVehicle(r.vehicle_number)}</td>
                  <td className="px-4 py-2.5"><FuelBadge fuel={r.fuel_type} /></td>
                  <td className="whitespace-nowrap px-4 py-2.5">{formatDate(r.created_at)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{formatTime(r.created_at)}</td>
                  <td className="px-4 py-2.5"><SourceBadge source={r.registration_source} /></td>
                  <td className="px-4 py-2.5"><SmsBadge status={r.sms_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile cards */}
        <ul className="divide-y divide-slate-100 md:hidden">
          {rows === null && Array.from({ length: 5 }).map((_, i) => <li key={i} className="p-4"><div className="skeleton h-12" /></li>)}
          {rows?.map((r) => (
            <li key={r.id} onClick={() => setSelected(r)} className={cx('flex items-center gap-3 p-4 active:bg-slate-50', r.is_disqualified && 'opacity-50')}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <EntryNumber value={r.entry_number} fuel={r.fuel_type} size="sm" />
                  <SmsBadge status={r.sms_status} />
                </div>
                <div className="mt-1.5 truncate font-semibold">{r.customer_name}</div>
                <div className="text-xs text-slate-500">{formatMobile(r.mobile_number)} · {formatVehicle(r.vehicle_number)} · {formatDate(r.created_at)} {formatTime(r.created_at)} · {r.registration_source}</div>
              </div>
              <ChevronRight className="size-4 text-slate-400" />
            </li>
          ))}
        </ul>

        {rows?.length === 0 && (
          <EmptyState icon={<Table2 className="size-10" />} title={active ? 'No registrations match these filters' : 'No registrations yet'} text={active ? 'Try clearing a filter.' : 'Entries will appear here as soon as customers register.'} />
        )}

        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm">
          <span className="text-slate-600">
            {count > 0 ? `${nf.format(page * PAGE_SIZE + 1)}–${nf.format(Math.min(count, (page + 1) * PAGE_SIZE))} of ${nf.format(count)}` : '0 results'}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)} icon={<ChevronLeft className="size-4" />}>Prev</Button>
            <span className="text-slate-600">{page + 1} / {pages}</span>
            <Button variant="secondary" size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next <ChevronRight className="size-4" /></Button>
          </div>
        </div>
      </Card>

      <DetailsModal reg={selected} onClose={() => setSelected(null)} onChanged={load} />
    </>
  );
}

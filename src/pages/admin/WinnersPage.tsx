import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Eye, EyeOff, FileSpreadsheet, MessageSquare, Send, ShieldCheck, Ticket, Trophy } from 'lucide-react';
import { ADMIN_BASE, callFunction, dbErrorMessage, supabase } from '../../lib/supabase';
import { useRealtime } from '../../lib/realtime';
import { ordinal, type DrawRecord, type DrawType, type SmsLog } from '../../lib/types';
import { drawTypeLabel, formatDate, formatDateTime, formatMobile, formatTime, formatVehicle, fuelLabel, maskMobile, nf, stateName, vehicleState } from '../../lib/format';
import { entryVars, renderWa, sendWhatsApp, useWaTemplates } from '../../lib/whatsapp';
import { downloadCsv, downloadXlsx, stamp, type Cell } from '../../lib/export';
import { Alert, Button, Card, EmptyState, EntryNumber, Modal, PageHeader, SmsBadge, cx, useToast } from '../../components/ui';

type WinnerSms = SmsLog['delivery_status'] | undefined;

const HEADERS = ['Draw No.', 'Draw ID', 'Batch ID', 'Draw Type', 'Prize Rank', 'Prize', 'Draw Date', 'Draw Time (IST)', 'Winning Entry', 'Winner Name', 'Winner Mobile', 'Winner Vehicle', 'Winner State', 'Winner Fuel', 'Eligible Entries', 'Winner SMS', 'Snapshot SHA-256', 'Conducted By'];
const toRow = (d: DrawRecord, sms: WinnerSms): Cell[] => [
  d.draw_number, d.id, d.request_id, drawTypeLabel(d.draw_type), ordinal(d.prize_rank), d.prize_label ?? '', formatDate(d.draw_timestamp), formatTime(d.draw_timestamp),
  d.winning_entry_number, d.winner_name, d.winner_mobile, d.winner_vehicle_number ?? '', d.winner_vehicle_number ? stateName(vehicleState(d.winner_vehicle_number)) : '', fuelLabel(d.winner_fuel_type), d.eligible_entry_count, sms ?? 'not sent', d.snapshot_sha256, d.conducted_by_email ?? '',
];

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function AuditModal({ draw, onClose }: { draw: DrawRecord | null; onClose: () => void }) {
  const [verified, setVerified] = useState<boolean | null>(null);
  useEffect(() => {
    setVerified(null);
    if (draw) sha256Hex(draw.eligible_snapshot.join(',')).then((h) => setVerified(h === draw.snapshot_sha256));
  }, [draw]);
  if (!draw) return null;
  const idx = Number(draw.draw_metadata.selected_index);
  const downloadSnapshot = () =>
    downloadCsv(
      `draw-${draw.draw_number}-eligible-entries.csv`,
      ['Position (0-based)', 'Entry Number', 'Winner'],
      draw.eligible_snapshot.map((n, i) => [i, n, i === idx ? 'WINNER' : '']),
    );
  return (
    <Modal open onClose={onClose} wide title={`Draw #${draw.draw_number} — audit record`}>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-slate-500">Draw ID</dt><dd className="break-all font-mono text-xs">{draw.id}</dd></div>
        <div><dt className="text-slate-500">Date & time</dt><dd>{formatDateTime(draw.draw_timestamp)}</dd></div>
        <div><dt className="text-slate-500">Type</dt><dd>{drawTypeLabel(draw.draw_type)}</dd></div>
        <div><dt className="text-slate-500">Eligible entries</dt><dd>{nf.format(draw.eligible_entry_count)}</dd></div>
        <div><dt className="text-slate-500">Prize</dt><dd>{ordinal(draw.prize_rank)} — {draw.prize_label}</dd></div>
        <div><dt className="text-slate-500">Winning entry</dt><dd><EntryNumber value={draw.winning_entry_number} fuel={draw.winner_fuel_type} size="sm" /> at position {idx}</dd></div>
        <div><dt className="text-slate-500">Entries still in the running at this pick</dt><dd>{String(draw.draw_metadata.candidates_at_pick ?? draw.eligible_entry_count)}</dd></div>
        {draw.draw_metadata.tickets_at_pick != null && (
          <div><dt className="text-slate-500">Tickets at this pick</dt><dd>{nf.format(Number(draw.draw_metadata.tickets_at_pick))} (winner held {String(draw.draw_metadata.winner_tickets)} on this entry)</dd></div>
        )}
        <div><dt className="text-slate-500">One prize per customer</dt><dd>{draw.draw_metadata.one_prize_per_customer === false ? 'No' : 'Yes'}</dd></div>
        <div><dt className="text-slate-500">Conducted by</dt><dd>{draw.conducted_by_email ?? '—'}</dd></div>
        <div className="sm:col-span-2"><dt className="text-slate-500">Previous-winner rule</dt><dd>{String(draw.draw_metadata.previous_winner_policy ?? 'allow_all').replaceAll('_', ' ')}</dd></div>
        {(draw.draw_metadata.date_from || draw.draw_metadata.date_to) ? (
          <div className="sm:col-span-2"><dt className="text-slate-500">Registration date filter</dt><dd>{String(draw.draw_metadata.date_from ?? 'start')} → {String(draw.draw_metadata.date_to ?? 'end')}</dd></div>
        ) : null}
        <div className="sm:col-span-2"><dt className="text-slate-500">Random source</dt><dd>{String(draw.draw_metadata.random_source ?? '')}</dd></div>
        <div className="sm:col-span-2"><dt className="text-slate-500">Snapshot SHA-256</dt><dd className="break-all font-mono text-xs">{draw.snapshot_sha256}</dd></div>
      </dl>
      <div className={cx('mt-4 flex items-center gap-2 rounded-xl p-3 text-sm', verified ? 'bg-emerald-50 text-emerald-900' : verified === false ? 'bg-red-50 text-red-800' : 'bg-slate-50')}>
        <ShieldCheck className="size-4" />
        {verified === null ? 'Verifying snapshot…' : verified ? 'Snapshot verified: the saved list of eligible entries matches its fingerprint.' : 'Snapshot does NOT match its fingerprint.'}
      </div>
      <div className="mt-4 max-h-40 overflow-y-auto rounded-xl border border-slate-200 p-3 font-mono text-xs leading-6 text-slate-600">
        {draw.eligible_snapshot.slice(0, 500).map((n, i) => (
          <span key={i} className={cx('mr-2 inline-block', i === idx && 'rounded bg-gold-300 px-1 font-bold text-charcoal-900')}>{n}</span>
        ))}
        {draw.eligible_snapshot.length > 500 && <span>… and {nf.format(draw.eligible_snapshot.length - 500)} more (download for full list)</span>}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" size="sm" icon={<Download className="size-4" />} onClick={downloadSnapshot}>Download eligible list</Button>
        <Button size="sm" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

export default function WinnersPage() {
  const toast = useToast();
  const [rows, setRows] = useState<DrawRecord[] | null>(null);
  const [filter, setFilter] = useState<'' | DrawType>('');
  const [error, setError] = useState('');
  const [reveal, setReveal] = useState(false);
  const [audit, setAudit] = useState<DrawRecord | null>(null);
  const [sms, setSms] = useState<Record<string, WinnerSms>>({});
  const [sending, setSending] = useState('');
  const [waTemplates] = useWaTemplates();
  const [waDone, setWaDone] = useState<Set<string>>(new Set());

  const whatsapp = (d: DrawRecord) => {
    const entry = {
      id: d.winning_registration_id, entry_number: d.winning_entry_number, customer_name: d.winner_name, mobile_number: d.winner_mobile,
      vehicle_number: d.winner_vehicle_number, fuel_type: d.winner_fuel_type, created_at: d.draw_timestamp,
    };
    setWaDone((s) => new Set(s).add(d.id));
    sendWhatsApp({ registrationId: entry.id, mobile: entry.mobile_number, text: renderWa(waTemplates.winner, entryVars(entry, d.prize_label)), kind: 'winner', drawId: d.id })
      .catch((e) => toast('error', dbErrorMessage(e)));
  };

  const load = useCallback(async () => {
    let q = supabase.from('draw_history').select('*').order('draw_timestamp', { ascending: false }).order('prize_rank').limit(1000);
    if (filter) q = q.eq('draw_type', filter);
    const [{ data, error }, logs, wa] = await Promise.all([
      q,
      supabase.from('sms_logs').select('draw_id, delivery_status, created_at').eq('kind', 'winner').order('created_at'),
      supabase.from('whatsapp_log').select('draw_id').eq('kind', 'winner'),
    ]);
    if (error) return setError(dbErrorMessage(error));
    setWaDone(new Set(((wa.data ?? []) as { draw_id: string | null }[]).map((w) => w.draw_id ?? '').filter(Boolean)));
    setRows(data as DrawRecord[]);
    const map: Record<string, WinnerSms> = {};
    for (const l of (logs.data ?? []) as Pick<SmsLog, 'draw_id' | 'delivery_status'>[]) {
      if (!l.draw_id || map[l.draw_id] === 'delivered') continue;
      map[l.draw_id] = l.delivery_status;
    }
    setSms(map);
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);
  useRealtime(['draw_history', 'sms_logs', 'whatsapp_log'], load);

  const batches = (rows ?? []).reduce<DrawRecord[][]>((acc, d) => {
    const last = acc.at(-1);
    if (last && last[0].request_id === d.request_id) last.push(d);
    else acc.push([d]);
    return acc;
  }, []);

  const sendSms = async (ids: string[], key: string) => {
    setSending(key);
    try {
      const r = await callFunction<{ results: Record<string, { status: string; reason?: string }> }>('sms-admin', { action: 'winner_sms', draw_ids: ids, force: true }, true);
      const v = Object.values(r.results);
      const nc = v.find((x) => x.status === 'not_configured');
      if (nc) toast('error', `Not sent: ${nc.reason}`);
      else if (v.some((x) => x.status === 'failed')) toast('error', 'Winner SMS failed — check the SMS page');
      else toast('success', 'Winner SMS sent to MSG91');
      load();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setSending('');
    }
  };

  const exportReport = (kind: 'csv' | 'xlsx') => {
    if (!rows?.length) return;
    const name = `winners-${stamp()}`;
    const data = rows.map((d) => toRow(d, sms[d.id]));
    if (kind === 'csv') downloadCsv(`${name}.csv`, HEADERS, data);
    else downloadXlsx(`${name}.xlsx`, 'Winners', HEADERS, data);
    supabase.rpc('log_admin_action', { p_action: 'export_winners', p_details: { format: kind, rows: rows.length } });
    toast('success', 'Winner report downloaded');
  };

  return (
    <>
      <PageHeader
        title="Winner History"
        subtitle="Permanent record of every lucky draw"
        actions={
          <>
            <Button variant="secondary" icon={<Download className="size-4" />} onClick={() => exportReport('csv')} disabled={!rows?.length}>CSV</Button>
            <Button variant="secondary" icon={<FileSpreadsheet className="size-4" />} onClick={() => exportReport('xlsx')} disabled={!rows?.length}>Excel</Button>
          </>
        }
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl bg-white p-1 text-sm font-medium shadow-sm ring-1 ring-slate-200">
          {(['', 'petrol', 'diesel', 'combined'] as const).map((t) => (
            <button key={t} onClick={() => setFilter(t)} className={cx('rounded-lg px-3 py-1.5', filter === t ? 'bg-brand-800 text-white' : 'text-slate-600 hover:bg-slate-50')}>
              {t ? drawTypeLabel(t) : 'All'}
            </button>
          ))}
        </div>
        <button onClick={() => setReveal(!reveal)} className="flex items-center gap-1.5 text-sm text-slate-600 hover:text-charcoal-900">
          {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />} {reveal ? 'Mask mobile numbers' : 'Show full mobile numbers'}
        </button>
      </div>

      <Card className="overflow-hidden">
        {rows === null && <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-14" />)}</div>}
        {rows?.length === 0 && (
          <EmptyState
            icon={<Trophy className="size-10" />}
            title="No draws yet"
            text="Winners will be listed here permanently after each draw."
            action={<Link to={`${ADMIN_BASE}/draw`}><Button icon={<Ticket className="size-4" />}>Go to Lucky Draw</Button></Link>}
          />
        )}
        {!!rows?.length && (
          <div className="divide-y divide-slate-200">
            {batches.map((batch) => {
              const d0 = batch[0];
              const unsent = batch.filter((d) => !sms[d.id] || sms[d.id] === 'failed').map((d) => d.id);
              return (
                <section key={d0.request_id} className="px-5 py-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{drawTypeLabel(d0.draw_type)} draw · {batch.length} winner{batch.length > 1 ? 's' : ''}</div>
                      <div className="text-xs text-slate-500">
                        {formatDateTime(d0.draw_timestamp)} · {nf.format(d0.eligible_entry_count)} eligible entries{d0.conducted_by_email ? ` · by ${d0.conducted_by_email}` : ''}
                      </div>
                    </div>
                    {unsent.length > 0 && (
                      <Button size="sm" variant="secondary" icon={<MessageSquare className="size-4" />} loading={sending === d0.request_id} onClick={() => sendSms(unsent, d0.request_id)}>
                        Send winner SMS ({unsent.length})
                      </Button>
                    )}
                  </div>
                  <ul className="space-y-2">
                    {batch.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-3 py-2.5">
                        <div className={cx('grid size-10 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-xs font-black', d.prize_rank === 1 ? 'from-gold-300 to-gold-500' : d.prize_rank === 2 ? 'from-slate-200 to-slate-400' : d.prize_rank === 3 ? 'from-amber-600 to-amber-800 text-white' : 'from-slate-300 to-slate-400')}>
                          {ordinal(d.prize_rank)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <EntryNumber value={d.winning_entry_number} fuel={d.winner_fuel_type} size="sm" />
                            <span className="font-semibold">{d.winner_name}</span>
                            <span className="text-sm text-slate-500">+91 {reveal ? formatMobile(d.winner_mobile) : maskMobile(d.winner_mobile)}</span>
                            {d.winner_vehicle_number && <span className="font-mono text-xs font-semibold text-slate-600">🚗 {formatVehicle(d.winner_vehicle_number)} · {stateName(vehicleState(d.winner_vehicle_number))}</span>}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">{d.prize_label} · Draw #{d.draw_number}</div>
                        </div>
                        {sms[d.id] ? <SmsBadge status={sms[d.id]!} /> : <span className="text-xs text-slate-400">SMS not sent</span>}
                        {sms[d.id] && sms[d.id] !== 'sending' && (
                          <button className="text-xs font-medium text-brand-800 hover:underline disabled:opacity-50" disabled={!!sending} onClick={() => sendSms([d.id], d.id)}>
                            {sending === d.id ? 'Sending…' : 'Resend'}
                          </button>
                        )}
                        <button
                          onClick={() => whatsapp(d)}
                          title="Open WhatsApp with the winner message"
                          className={cx('inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold', waDone.has(d.id) ? 'bg-[#25D366]/15 text-[#128C7E]' : 'bg-[#25D366] text-white hover:bg-[#1ebe5b]')}
                        >
                          <Send className="size-4" /> {waDone.has(d.id) ? 'WhatsApp again' : 'WhatsApp'}
                        </button>
                        <Button variant="ghost" size="sm" icon={<ShieldCheck className="size-4" />} onClick={() => setAudit(d)}>Audit</Button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </Card>
      <AuditModal draw={audit} onClose={() => setAudit(null)} />
    </>
  );
}

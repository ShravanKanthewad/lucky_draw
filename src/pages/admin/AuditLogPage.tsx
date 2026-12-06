import { useCallback, useEffect, useState } from 'react';
import { Activity, ChevronLeft, ChevronRight } from 'lucide-react';
import { dbErrorMessage, supabase } from '../../lib/supabase';
import { formatDateTime } from '../../lib/format';
import { Alert, Button, Card, EmptyState, PageHeader } from '../../components/ui';

interface AuditRow {
  id: number;
  action: string;
  details: Record<string, unknown>;
  actor_email: string | null;
  created_at: string;
}

const LABELS: Record<string, string> = {
  manual_registration: 'Manual registration',
  lucky_draw: 'Lucky draw conducted',
  settings_updated: 'Settings changed',
  entry_disqualified: 'Entry excluded from draws',
  entry_requalified: 'Entry made eligible again',
  sms_retry: 'SMS retried',
  sms_retry_bulk: 'SMS bulk resend',
  sms_test: 'Test SMS',
  winner_sms: 'Winner SMS sent',
  ui_export_registrations: 'Registrations exported',
  ui_export_winners: 'Winner report exported',
  ui_password_changed: 'Admin password changed',
};

function summary(r: AuditRow): string {
  const d = r.details ?? {};
  switch (r.action) {
    case 'manual_registration':
      return String(d.entry_number ?? '');
    case 'lucky_draw': {
      const w = (d.winners as { rank: number; prize: string; entry: string }[] | undefined) ?? [];
      return `${d.draw_type} draw from ${d.eligible_entry_count} entries → ` + w.map((x) => `${x.prize}: ${x.entry}`).join(', ');
    }
    case 'winner_sms':
      return ((d.winners as { entry: string; result: string }[] | undefined) ?? []).map((x) => `${x.entry} → ${x.result}`).join(', ');
    case 'settings_updated':
      return Object.entries(d)
        .map(([k, v]) => {
          const c = v as { from: unknown; to: unknown };
          const fmt = (x: unknown) => (x && typeof x === 'object' ? '…' : String(x ?? '—'));
          return `${k.replaceAll('_', ' ')}: ${fmt(c?.from)} → ${fmt(c?.to)}`;
        })
        .join(' · ');
    case 'entry_disqualified':
    case 'entry_requalified':
      return `${d.entry_number ?? ''}${d.reason ? ` — ${d.reason}` : ''}`;
    case 'sms_retry':
      return `${d.entry_number} → ${d.result}`;
    case 'sms_retry_bulk':
      return `${d.attempted} attempted, ${d.sent} sent, ${d.failed} failed`;
    case 'ui_export_registrations':
    case 'ui_export_winners':
      return `${d.rows} rows (${d.format})`;
    default:
      return JSON.stringify(d).slice(0, 160);
  }
}

const PAGE = 50;

export default function AuditLogPage() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, count, error } = await supabase.from('audit_logs').select('*', { count: 'exact' }).order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) return setError(dbErrorMessage(error));
    setRows(data as AuditRow[]);
    setCount(count ?? 0);
  }, [page]);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <PageHeader title="Activity Log" subtitle="Permanent record of administrative actions. It cannot be edited or deleted." />
      {error && <Alert>{error}</Alert>}
      <Card className="overflow-hidden">
        {rows?.length === 0 && <EmptyState icon={<Activity className="size-10" />} title="No activity yet" />}
        <ul className="divide-y divide-slate-100">
          {rows === null && <li className="p-4"><div className="skeleton h-24" /></li>}
          {rows?.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-start sm:gap-4">
              <div className="w-48 shrink-0 text-xs text-slate-500">{formatDateTime(r.created_at)}</div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{LABELS[r.action] ?? r.action}</div>
                <div className="break-words text-sm text-slate-600">{summary(r)}</div>
              </div>
              <div className="text-xs text-slate-400">{r.actor_email ?? 'system'}</div>
            </li>
          ))}
        </ul>
        {count > PAGE && (
          <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
            <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)} icon={<ChevronLeft className="size-4" />}>Newer</Button>
            <Button size="sm" variant="secondary" disabled={(page + 1) * PAGE >= count} onClick={() => setPage(page + 1)}>Older <ChevronRight className="size-4" /></Button>
          </div>
        )}
      </Card>
    </>
  );
}

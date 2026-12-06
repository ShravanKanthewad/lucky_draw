import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";
import { ArrowRight, CalendarDays, CalendarRange, Fuel, Hash, ListChecks, Smartphone, Sun, Table2, Trophy, Truck, UserPlus, BarChart3 } from 'lucide-react';
import { supabase, ADMIN_BASE, dbErrorMessage } from '../../lib/supabase';
import { useRealtime } from '../../lib/realtime';
import type { DashboardStats, Registration } from '../../lib/types';
import { formatDate, formatShortTime, formatMobile, formatVehicle, nf, formatPlainDate } from '../../lib/format';
import { Alert, Button, Card, CardHeader, EntryNumber, PageHeader, SmsBadge, SourceBadge, cx } from '../../components/ui';

const PETROL = '#166534';
const DIESEL = '#d97706';

function BigStat({ label, value, icon, tone, sub }: { label: string; value?: number; icon: ReactNode; tone: 'dark' | 'petrol' | 'diesel' | 'gold'; sub?: string }) {
  const tones = {
    dark: 'from-charcoal-900 to-charcoal-800 text-white',
    petrol: 'from-brand-900 to-brand-700 text-white',
    diesel: 'from-amber-700 to-amber-500 text-white',
    gold: 'from-gold-400 to-gold-500 text-charcoal-900',
  };
  return (
    <div className={cx('relative overflow-hidden rounded-2xl bg-gradient-to-br p-5 shadow-sm', tones[tone])}>
      <div className="absolute -right-4 -top-4 size-24 rounded-full bg-white/10" />
      <div className="relative flex items-start justify-between">
        <div className="text-xs font-semibold uppercase tracking-wider opacity-80">{label}</div>
        <div className="opacity-80">{icon}</div>
      </div>
      <div className="relative mt-3 text-4xl font-extrabold tabular-nums tracking-tight">
        {value === undefined ? <span className="inline-block h-9 w-20 animate-pulse rounded bg-white/20" /> : nf.format(value)}
      </div>
      {sub && <div className="relative mt-1 text-xs opacity-75">{sub}</div>}
    </div>
  );
}

function SmallStat({ label, value, icon }: { label: string; value?: number; icon: ReactNode }) {
  return (
    <Card className="flex items-center gap-4 p-4">
      <div className="grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-800">{icon}</div>
      <div>
        <div className="text-xs font-medium text-slate-500">{label}</div>
        <div className="text-2xl font-bold tabular-nums">{value === undefined ? '—' : nf.format(value)}</div>
      </div>
    </Card>
  );
}

function ChartTooltip({ active, payload, label }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const petrol = Number(payload.find((p) => p.dataKey === 'petrol')?.value ?? 0);
  const diesel = Number(payload.find((p) => p.dataKey === 'diesel')?.value ?? 0);
  return (
    <div className="rounded-xl bg-white px-3 py-2.5 text-sm shadow-lg ring-1 ring-slate-200">
      <div className="mb-1.5 font-semibold">{formatPlainDate(String(label))}</div>
      <div className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: PETROL }} /> Petrol <b className="ml-auto pl-4 tabular-nums">{petrol}</b></div>
      <div className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: DIESEL }} /> Diesel <b className="ml-auto pl-4 tabular-nums">{diesel}</b></div>
      <div className="mt-1 border-t border-slate-100 pt-1 text-slate-600">Total <b className="float-right tabular-nums text-charcoal-900">{petrol + diesel}</b></div>
    </div>
  );
}

export default function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [latest, setLatest] = useState<Registration[] | null>(null);
  const [days, setDays] = useState(14);
  const [error, setError] = useState('');
  const [asTable, setAsTable] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, l] = await Promise.all([
      supabase.rpc('get_dashboard_stats', { p_days: days }),
      supabase.from('registrations').select('*').order('created_at', { ascending: false }).limit(8),
    ]);
    if (s.error) setError(dbErrorMessage(s.error));
    else {
      setError('');
      setStats(s.data as DashboardStats);
    }
    if (!l.error) {
      setLatest((prev) => {
        const next = l.data as Registration[];
        if (prev && next[0] && prev[0]?.id !== next[0].id) setFlash(next[0].id);
        return next;
      });
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);
  useRealtime(['registrations', 'draw_history'], load);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(t);
  }, [flash]);

  const chartData = useMemo(() => stats?.daily ?? [], [stats]);
  const tickFmt = (d: string) => {
    const [, m, day] = d.split('-');
    return `${Number(day)}/${Number(m)}`;
  };

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={`Live overview · ${formatDate(new Date().toISOString())} (IST)`}
        actions={
          <Link to={`${ADMIN_BASE}/manual`}>
            <Button icon={<UserPlus className="size-4" />}>Manual registration</Button>
          </Link>
        }
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <BigStat label="Total entries" value={stats?.total} icon={<ListChecks className="size-5" />} tone="dark" sub={stats ? `${nf.format(stats.online)} online · ${nf.format(stats.manual)} manual` : undefined} />
        <BigStat label="Petrol entries" value={stats?.petrol} icon={<Fuel className="size-5" />} tone="petrol" sub={stats ? `Last number PET-${String(stats.counters.petrol).padStart(4, '0')}` : undefined} />
        <BigStat label="Diesel entries" value={stats?.diesel} icon={<Truck className="size-5" />} tone="diesel" sub={stats ? `Last number DSL-${String(stats.counters.diesel).padStart(4, '0')}` : undefined} />
        <BigStat label="Unique mobiles" value={stats?.unique_mobiles} icon={<Smartphone className="size-5" />} tone="gold" sub={stats && stats.unique_mobiles ? `${(stats.total / stats.unique_mobiles).toFixed(1)} entries per customer` : undefined} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <SmallStat label="Today" value={stats?.today} icon={<Sun className="size-5" />} />
        <SmallStat label="This week" value={stats?.this_week} icon={<CalendarRange className="size-5" />} />
        <SmallStat label="This month" value={stats?.this_month} icon={<CalendarDays className="size-5" />} />
        <SmallStat label="Winners selected" value={stats?.winners} icon={<Trophy className="size-5" />} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader
            title="Registration activity"
            subtitle="Daily entries by fuel type (IST)"
            icon={<BarChart3 className="size-5" />}
            action={
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                  {[7, 14, 30].map((d) => (
                    <button key={d} onClick={() => setDays(d)} className={cx('rounded-md px-2.5 py-1', days === d ? 'bg-white shadow-sm' : 'text-slate-600')}>
                      {d}d
                    </button>
                  ))}
                </div>
                <button onClick={() => setAsTable(!asTable)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" title={asTable ? 'Show chart' : 'Show as table'}>
                  {asTable ? <BarChart3 className="size-4" /> : <Table2 className="size-4" />}
                </button>
              </div>
            }
          />
          <div className="px-3 pb-4 pt-3 sm:px-5">
            <div className="mb-2 flex gap-4 text-xs text-slate-600">
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: PETROL }} />Petrol</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: DIESEL }} />Diesel</span>
            </div>
            {asTable ? (
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-white text-left text-xs text-slate-500">
                    <tr><th className="py-1.5">Date</th><th className="text-right">Petrol</th><th className="text-right">Diesel</th><th className="text-right">Total</th></tr>
                  </thead>
                  <tbody>
                    {[...chartData].reverse().map((d) => (
                      <tr key={d.day} className="border-t border-slate-100 tabular-nums">
                        <td className="py-1.5">{formatPlainDate(d.day)}</td><td className="text-right">{d.petrol}</td><td className="text-right">{d.diesel}</td><td className="text-right font-semibold">{d.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 4, left: -16, bottom: 0 }} barCategoryGap="22%">
                    <CartesianGrid vertical={false} stroke="#eef2f1" />
                    <XAxis dataKey="day" tickFormatter={tickFmt} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={12} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip content={ChartTooltip} cursor={{ fill: 'rgba(22,101,52,0.06)' }} />
                    <Bar dataKey="petrol" stackId="f" fill={PETROL} stroke="#fff" strokeWidth={1} maxBarSize={36} isAnimationActive={false} />
                    <Bar dataKey="diesel" stackId="f" fill={DIESEL} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader
            title="Latest registrations"
            subtitle="Updates automatically"
            icon={<Hash className="size-5" />}
            action={
              <Link to={`${ADMIN_BASE}/registrations`} className="flex items-center gap-1 text-sm font-medium text-brand-800 hover:underline">
                View all <ArrowRight className="size-4" />
              </Link>
            }
          />
          <ul className="divide-y divide-slate-100">
            {latest === null &&
              Array.from({ length: 5 }).map((_, i) => (
                <li key={i} className="flex items-center gap-3 px-5 py-3">
                  <div className="skeleton h-6 w-20" />
                  <div className="skeleton h-4 flex-1" />
                </li>
              ))}
            {latest?.length === 0 && <li className="px-5 py-10 text-center text-sm text-slate-500">No registrations yet. Share the QR code to get started.</li>}
            {latest?.map((r) => (
              <li key={r.id} className={cx('flex items-center gap-3 px-5 py-3 transition-colors duration-1000', flash === r.id && 'bg-gold-100')}>
                <EntryNumber value={r.entry_number} fuel={r.fuel_type} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{r.customer_name}</div>
                  <div className="text-xs text-slate-500">{formatMobile(r.mobile_number)}{r.vehicle_number ? ` · ${formatVehicle(r.vehicle_number)}` : ''} · {formatShortTime(r.created_at)}</div>
                </div>
                <div className="hidden flex-col items-end gap-1 sm:flex">
                  <SourceBadge source={r.registration_source} />
                  <SmsBadge status={r.sms_status} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {stats && (stats.sms_failed > 0) && (
        <div className="mt-6">
          <Alert tone="warning">
            {stats.sms_failed} confirmation SMS {stats.sms_failed === 1 ? 'has' : 'have'} failed.{' '}
            <Link to={`${ADMIN_BASE}/sms`} className="font-semibold underline">Open SMS page to retry</Link>
          </Alert>
        </div>
      )}
    </>
  );
}

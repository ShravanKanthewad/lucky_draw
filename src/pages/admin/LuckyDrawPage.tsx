import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, Fuel, MapPin, Medal, MessageSquare, Play, Printer, RotateCcw, ShieldCheck, SlidersHorizontal, Sparkles, Trophy, Truck } from 'lucide-react';
import { ADMIN_BASE, callFunction, dbErrorMessage, supabase } from '../../lib/supabase';
import { useRealtime } from '../../lib/realtime';
import { ordinal, resolveDrawConfig, type DrawConfiguration, type DrawRecord, type DrawType, type PreviousWinnerPolicy, type SmsLog } from '../../lib/types';
import { drawTypeLabel, formatDateTime, formatMobile, formatVehicle, maskMobile, nf, stateName, vehicleState } from '../../lib/format';
import { Alert, Button, Card, CardHeader, Field, Modal, PageHeader, SmsBadge, cx, inputCls, useToast } from '../../components/ui';

const MIN_ANIMATION_MS = 4500;
/** Every Petrol draw and every Diesel draw picks exactly this many winners. */
const WINNERS = 3;

const POLICY_TEXT: Record<PreviousWinnerPolicy, string> = {
  allow_all: 'Entries that won in earlier draws can win again.',
  exclude_winning_entries: 'Entries that won in earlier draws are excluded.',
  exclude_winner_mobiles: 'Customers (mobile numbers) who won in earlier draws are excluded.',
};

const TYPES: { type: DrawType; title: string; hint: string; icon: typeof Fuel; cls: string; ring: string }[] = [
  { type: 'petrol', title: 'Petrol Draw', hint: '3 winners from Petrol entries', icon: Fuel, cls: 'bg-brand-800 text-gold-300', ring: 'border-brand-700 bg-brand-50' },
  { type: 'diesel', title: 'Diesel Draw', hint: '3 winners from Diesel entries, each from a different state', icon: Truck, cls: 'bg-amber-500 text-white', ring: 'border-amber-500 bg-amber-50' },
];

const RANK_STYLE = [
  'from-gold-300 to-gold-500 text-charcoal-900',
  'from-slate-200 to-slate-400 text-charcoal-900',
  'from-amber-600 to-amber-800 text-white',
];

function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 80 }, (_, i) => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.8,
        duration: 2.2 + Math.random() * 2,
        color: ['#facc15', '#166534', '#d97706', '#ffffff', '#22c55e'][i % 5],
        rotate: Math.random() * 360,
      })),
    [],
  );
  return (
    <div className="pointer-events-none fixed inset-0 z-[70] overflow-hidden" aria-hidden>
      {pieces.map((p, i) => (
        <span key={i} className="confetti-piece" style={{ left: `${p.left}%`, background: p.color, animationDelay: `${p.delay}s`, animationDuration: `${p.duration}s`, transform: `rotate(${p.rotate}deg)` }} />
      ))}
    </div>
  );
}

function Shuffler({ pool, type }: { pool: string[]; type: DrawType }) {
  const [shown, setShown] = useState('----');
  useEffect(() => {
    const fake = (i: number) => (type === 'diesel' ? 'DSL-' : type === 'petrol' ? 'PET-' : i % 2 ? 'PET-' : 'DSL-') + String(1 + Math.floor(Math.random() * 999)).padStart(4, '0');
    let i = 0;
    const t = setInterval(() => {
      i++;
      setShown(pool.length ? pool[Math.floor(Math.random() * pool.length)] : fake(i));
    }, 70);
    return () => clearInterval(t);
  }, [pool, type]);
  return <div className="font-mono text-5xl font-black tracking-wider text-gold-300 sm:text-7xl">{shown}</div>;
}

function drawError(err: { message?: string } | null): string {
  const m = err?.message ?? '';
  const notEnough = m.match(/NOT_ENOUGH_ELIGIBLE:(\d+)/);
  if (notEnough) {
    return `Not enough different eligible customers for ${WINNERS} winners (only ${notEnough[1]} could be picked). Nothing was saved. Allow more than one prize per customer, or wait for more entries.`;
  }
  const notEnoughStates = m.match(/NOT_ENOUGH_STATES:(\d+)/);
  if (notEnoughStates) {
    return `Diesel winners must come from ${WINNERS} different states (by vehicle number), but only ${notEnoughStates[1]} could be picked. Nothing was saved. Wait for diesel entries from more states.`;
  }
  return dbErrorMessage(err);
}

export default function LuckyDrawPage() {
  const toast = useToast();
  const [config, setConfig] = useState<DrawConfiguration>(resolveDrawConfig(null));
  const [type, setType] = useState<DrawType>('petrol');
  const [counts, setCounts] = useState<Partial<Record<DrawType, number>>>({});
  const [wonSoFar, setWonSoFar] = useState<Partial<Record<DrawType, number>>>({});
  const [dieselStates, setDieselStates] = useState<number | undefined>();
  const winnerCount = WINNERS;
  const [prizes, setPrizes] = useState<string[]>(['', '', '']);
  const [onePerCustomer, setOnePerCustomer] = useState(true);
  const [autoSms, setAutoSms] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [phase, setPhase] = useState<'setup' | 'drawing' | 'result'>('setup');
  const [pool, setPool] = useState<string[]>([]);
  const [winners, setWinners] = useState<DrawRecord[]>([]);
  const [revealed, setRevealed] = useState(0);
  const [error, setError] = useState('');
  const [showMobile, setShowMobile] = useState(false);
  const [smsLogs, setSmsLogs] = useState<SmsLog[]>([]);
  const [smsBusy, setSmsBusy] = useState(false);
  const requestId = useRef<string>('');
  const smsSent = useRef(false);

  const loadCounts = useCallback(async () => {
    const args = { p_from: from || null, p_to: to || null };
    const types: DrawType[] = ['petrol', 'diesel'];
    const [res, hist, states] = await Promise.all([
      Promise.all(types.map((t) => supabase.rpc('draw_eligible_count', { p_draw_type: t, ...args }))),
      supabase.from('draw_history').select('draw_type'),
      supabase.rpc('draw_state_count', { p_draw_type: 'diesel', ...args }),
    ]);
    setDieselStates(states.error ? undefined : (states.data as number));
    const next: Partial<Record<DrawType, number>> = {};
    types.forEach((t, i) => {
      if (!res[i].error) next[t] = res[i].data as number;
    });
    setCounts(next);
    const won: Partial<Record<DrawType, number>> = {};
    for (const r of (hist.data ?? []) as { draw_type: DrawType }[]) won[r.draw_type] = (won[r.draw_type] ?? 0) + 1;
    setWonSoFar(won);
  }, [from, to]);

  // Load campaign draw settings once
  useEffect(() => {
    supabase.from('admin_settings').select('draw_configuration').eq('id', true).single().then(({ data }) => {
      const c = resolveDrawConfig(data?.draw_configuration);
      setConfig(c);
      setOnePerCustomer(c.one_prize_per_customer);
      setAutoSms(c.auto_winner_sms);
    });
  }, []);

  // Prize names follow the selected category
  useEffect(() => {
    const list = config.prizes[type] ?? [];
    setPrizes(Array.from({ length: 10 }, (_, i) => list[i] ?? `${ordinal(i + 1)} Prize`));
  }, [type, config]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const loadSms = useCallback(async () => {
    if (!winners.length) return;
    const { data } = await supabase.from('sms_logs').select('*').in('draw_id', winners.map((w) => w.id)).eq('kind', 'winner').order('created_at');
    setSmsLogs((data as SmsLog[]) ?? []);
  }, [winners]);
  useEffect(() => {
    loadSms();
  }, [loadSms]);

  useRealtime(['registrations', 'draw_history', 'sms_logs'], () => {
    if (phase === 'setup') loadCounts();
    else loadSms();
  }, 800);

  const sendWinnerSms = async (ids: string[], force = false) => {
    setSmsBusy(true);
    try {
      const r = await callFunction<{ results: Record<string, { status: string; reason?: string; error?: string }> }>('sms-admin', { action: 'winner_sms', draw_ids: ids, force }, true);
      const values = Object.values(r.results);
      const notReady = values.find((v) => v.status === 'not_configured');
      if (notReady) toast('error', `Winner SMS not sent: ${notReady.reason}`);
      else if (values.some((v) => v.status === 'failed')) toast('error', 'Some winner SMS failed — you can resend them');
      else toast('success', 'Winner SMS sent to MSG91');
      loadSms();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setSmsBusy(false);
    }
  };

  const openConfirm = () => {
    setError('');
    requestId.current = crypto.randomUUID(); // one id per confirmed draw: double clicks / retries cannot create a second draw
    setConfirmOpen(true);
  };

  const runDraw = async () => {
    setConfirmOpen(false);
    setPhase('drawing');
    setError('');
    setShowMobile(false);
    setRevealed(0);
    setSmsLogs([]);
    smsSent.current = false;
    const started = Date.now();

    // Entry numbers for the on-screen shuffle only — the winners are chosen in the database.
    let q = supabase.from('registrations').select('entry_number').eq('is_disqualified', false).limit(300);
    if (type !== 'combined') q = q.eq('fuel_type', type);
    q.then(({ data }) => data && setPool(data.map((d) => d.entry_number)));

    const { data, error } = await supabase.rpc('run_lucky_draw', {
      p_draw_type: type,
      p_request_id: requestId.current,
      p_winner_count: winnerCount,
      p_prize_labels: prizes.slice(0, winnerCount).map((p) => p.trim()),
      p_one_prize_per_customer: onePerCustomer,
      p_from: from || null,
      p_to: to || null,
    });
    const wait = MIN_ANIMATION_MS - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));

    if (error || !data || !(data as DrawRecord[]).length) {
      setPhase('setup');
      const network = !error || /fetch|network|Failed/i.test(error.message);
      setError(drawError(error) + (network ? ' — If you lost connection, press “Retry same draw”: it shows the same result and never creates a second draw.' : ''));
      if (!network) requestId.current = '';
      return;
    }
    setWinners((data as DrawRecord[]).sort((a, b) => a.prize_rank - b.prize_rank));
    setPhase('result');
  };

  // Reveal order: last prize first, 1st prize last.
  const revealOrder = useMemo(() => [...winners].sort((a, b) => b.prize_rank - a.prize_rank), [winners]);
  const allRevealed = winners.length > 0 && revealed >= winners.length;

  useEffect(() => {
    if (allRevealed && autoSms && !smsSent.current) {
      smsSent.current = true;
      sendWinnerSms(winners.map((w) => w.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allRevealed]);

  const reset = () => {
    setWinners([]);
    setPhase('setup');
    setRevealed(0);
    requestId.current = '';
    loadCounts();
  };

  const eligible = counts[type];
  const statesShort = type === 'diesel' && dieselStates !== undefined && dieselStates < WINNERS;
  const smsFor = (id: string) => {
    const logs = smsLogs.filter((l) => l.draw_id === id);
    if (logs.some((l) => l.delivery_status === 'delivered')) return 'delivered' as const;
    return logs.at(-1)?.delivery_status;
  };

  // ------------------------------------------------------------------ drawing
  if (phase === 'drawing') {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-br from-brand-950 via-brand-900 to-charcoal-900 p-6 text-center text-white">
        <Sparkles className="mb-6 size-10 animate-pulse text-gold-300" />
        <div className="text-sm font-semibold uppercase tracking-[0.3em] text-white/70">{drawTypeLabel(type)} Lucky Draw</div>
        <div className="mt-2 text-white/60">
          Selecting {winnerCount} winner{winnerCount > 1 ? 's' : ''} from {nf.format(eligible ?? 0)} entries…
        </div>
        <div className="mt-10 rounded-3xl bg-white/5 px-8 py-10 ring-1 ring-white/10 sm:px-16">
          <Shuffler pool={pool} type={type} />
        </div>
        <div className="mt-8 flex items-center gap-2 text-xs text-white/50">
          <ShieldCheck className="size-4" /> Secure random selection on the server
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ result
  if (phase === 'result' && winners.length) {
    const next = revealOrder[revealed];
    return (
      <>
        {allRevealed && <Confetti />}
        <div className="mx-auto max-w-3xl">
          <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-brand-950 via-brand-900 to-charcoal-900 p-6 text-white shadow-2xl sm:p-10">
            <div className="text-center">
              <Trophy className="mx-auto size-12 text-gold-300 animate-pop" />
              <div className="mt-3 text-sm font-semibold uppercase tracking-[0.3em] text-gold-200">{drawTypeLabel(type)} Draw · Winners</div>
              <div className="mt-1 text-sm text-white/60">{nf.format(winners[0].eligible_entry_count)} eligible entries · {formatDateTime(winners[0].draw_timestamp)}</div>
            </div>

            <div className="mt-8 space-y-4">
              {winners.map((w) => {
                const shown = revealOrder.indexOf(w) < revealed;
                const petrol = w.winner_fuel_type === 'petrol';
                return (
                  <div key={w.id} className={cx('flex items-center gap-4 rounded-2xl p-4 ring-1 transition-all', shown ? 'bg-white/10 ring-white/15 animate-fade-up' : 'bg-white/5 ring-white/5')}>
                    <div className={cx('grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br text-lg font-black', RANK_STYLE[w.prize_rank - 1] ?? 'from-slate-500 to-slate-700 text-white')}>
                      {ordinal(w.prize_rank)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold uppercase tracking-wider text-gold-200">{w.prize_label}</div>
                      {shown ? (
                        <>
                          <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                            <span className={cx('font-mono text-3xl font-black tracking-wider animate-pop', petrol ? 'text-gold-300' : 'text-amber-300')}>{w.winning_entry_number}</span>
                            <span className="text-xl font-bold">{w.winner_name}</span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-white/70">
                            +91 {showMobile ? formatMobile(w.winner_mobile) : maskMobile(w.winner_mobile)}{w.winner_vehicle_number ? ` · 🚗 ${formatVehicle(w.winner_vehicle_number)}` : ''} · {petrol ? 'Petrol' : 'Diesel'} · Draw #{w.draw_number}
                            {w.winner_vehicle_number && <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold text-white"><MapPin className="size-3" />{stateName(vehicleState(w.winner_vehicle_number))}</span>}
                            {smsFor(w.id) && <SmsBadge status={smsFor(w.id)!} />}
                          </div>
                        </>
                      ) : (
                        <div className="mt-1 font-mono text-3xl font-black tracking-wider text-white/20">???-????</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-8 flex flex-wrap justify-center gap-2">
              {!allRevealed ? (
                <>
                  <Button variant="gold" size="lg" icon={<Medal className="size-5" />} onClick={() => setRevealed(revealed + 1)}>
                    Reveal {next ? `${ordinal(next.prize_rank)} prize` : ''} winner
                  </Button>
                  <Button variant="ghost" className="text-white/70 hover:bg-white/10" onClick={() => setRevealed(winners.length)}>Reveal all</Button>
                </>
              ) : (
                <button onClick={() => setShowMobile(!showMobile)} className="flex items-center gap-1.5 text-sm text-white/60 hover:text-white">
                  {showMobile ? <EyeOff className="size-4" /> : <Eye className="size-4" />} {showMobile ? 'Mask mobile numbers' : 'Show full mobile numbers'}
                </button>
              )}
            </div>
          </div>

          <p className="mt-4 text-center text-sm text-slate-500">These results are saved permanently in Winner History and cannot be changed.</p>
          {allRevealed && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button variant="secondary" icon={<MessageSquare className="size-4" />} loading={smsBusy} onClick={() => sendWinnerSms(winners.map((w) => w.id), smsLogs.length > 0)}>
                {smsLogs.length ? 'Resend winner SMS' : 'Send winner SMS'}
              </Button>
              <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => window.print()}>Print</Button>
              <Link to={`${ADMIN_BASE}/winners`}><Button variant="secondary" icon={<Trophy className="size-4" />}>Winner history</Button></Link>
              <Button icon={<RotateCcw className="size-4" />} onClick={reset}>New draw</Button>
            </div>
          )}
        </div>
      </>
    );
  }

  // ------------------------------------------------------------------ setup
  return (
    <>
      <PageHeader title="Lucky Draw" subtitle="Every registration is one chance. Winners are chosen by the server using cryptographically secure randomness." />
      {error && (
        <div className="mb-4">
          <Alert>
            {error}
            {requestId.current && <div className="mt-2"><Button size="sm" variant="secondary" onClick={runDraw}>Retry same draw</Button></div>}
          </Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="1. Choose category" />
            <div className="grid gap-3 p-5 sm:grid-cols-2" role="radiogroup">
              {TYPES.map((t) => (
                <button
                  key={t.type}
                  role="radio"
                  aria-checked={type === t.type}
                  onClick={() => setType(t.type)}
                  className={cx('rounded-2xl border-2 p-4 text-left transition', type === t.type ? t.ring : 'border-slate-200 hover:border-slate-300')}
                >
                  <span className={cx('grid size-11 place-items-center rounded-xl', t.cls)}><t.icon className="size-5" /></span>
                  <div className="mt-3 font-bold">{t.title}</div>
                  <div className="text-xs text-slate-500">{t.hint}</div>
                  <div className="mt-3 text-2xl font-extrabold tabular-nums">{counts[t.type] === undefined ? '…' : nf.format(counts[t.type]!)}</div>
                  <div className="text-xs text-slate-500">eligible entries{t.type === 'diesel' && dieselStates !== undefined ? ` · ${dieselStates} state${dieselStates === 1 ? '' : 's'}` : ''}</div>
                  <div className="mt-2 flex items-center gap-1 text-xs font-medium text-slate-600"><Trophy className="size-3.5 text-gold-600" /> {wonSoFar[t.type] ?? 0} winners so far</div>
                </button>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="2. Winners & prizes"
              action={
                <button onClick={() => setShowAdvanced(!showAdvanced)} className="flex items-center gap-1 text-sm font-medium text-brand-800">
                  <SlidersHorizontal className="size-4" /> {showAdvanced ? 'Hide' : 'Date range'}
                </button>
              }
            />
            <div className="space-y-5 p-5">
              <p className="text-sm text-slate-600">
                Each draw picks <b>{WINNERS} winners</b> (1st, 2nd and 3rd prize).
                {type === 'diesel' && <> The {WINNERS} diesel winners always come from <b>{WINNERS} different states</b>, read from the vehicle number (e.g. <span className="font-mono">MH</span> 12 AB 1234 → Maharashtra).</>}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: winnerCount }).map((_, i) => (
                  <Field key={i} label={`${ordinal(i + 1)} prize`}>
                    <div className="flex items-center gap-2">
                      <span className={cx('grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-xs font-black', RANK_STYLE[i] ?? 'from-slate-300 to-slate-400')}>{ordinal(i + 1)}</span>
                      <input value={prizes[i] ?? ''} maxLength={60} onChange={(e) => setPrizes(prizes.map((p, j) => (j === i ? e.target.value : p)))} className={inputCls} />
                    </div>
                  </Field>
                ))}
              </div>
              <p className="-mt-2 text-xs text-slate-500">Default prize names come from Settings → Prizes. Changes here apply to this draw only.</p>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-slate-50 p-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 accent-brand-800" checked={onePerCustomer} onChange={(e) => setOnePerCustomer(e.target.checked)} />
                <span><b>One prize per customer in this draw</b><br /><span className="text-slate-600">If a mobile number wins a prize, its other entries cannot win another prize in the same draw.</span></span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-slate-50 p-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 accent-brand-800" checked={autoSms} onChange={(e) => setAutoSms(e.target.checked)} />
                <span><b>Send “You have won” SMS to winners</b><br /><span className="text-slate-600">Sent automatically after all winners are revealed. Needs the winner SMS template in Settings.</span></span>
              </label>
              {showAdvanced && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Only entries registered from" hint="IST date, inclusive">
                    <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
                  </Field>
                  <Field label="Until">
                    <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
                  </Field>
                </div>
              )}
            </div>
          </Card>

          <Button size="lg" variant="gold" className="h-16 w-full text-xl" icon={<Play className="size-6" />} disabled={!eligible || statesShort} onClick={openConfirm}>
            START LUCKY DRAW
          </Button>
          {eligible === 0 && <p className="text-center text-sm text-slate-500">There are no eligible entries for this category.</p>}
          {!!eligible && statesShort && (
            <p className="text-center text-sm text-slate-500">Diesel entries come from only {dieselStates} state{dieselStates === 1 ? '' : 's'} so far — {WINNERS} different states are needed for the diesel draw.</p>
          )}
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-5 text-brand-700" /> Fairness</div>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li>• Each entry is 1 ticket. A customer with <b>3 or more entries</b> in this draw gets <b>2 tickets per entry</b>: with 3 entries they hold 6 tickets, against 1 for a customer with 1 entry.</li>
              <li>• Winners are picked inside the database with a cryptographically secure random generator — never in the browser.</li>
              <li>• The 1st prize is drawn first from all eligible entries; each next prize is drawn from the entries still remaining.</li>
              <li>• Diesel: once a state has won, the other entries from that state leave the running, so the {WINNERS} diesel winners are from {WINNERS} different states.</li>
              <li>• The full list of eligible entries and its SHA-256 fingerprint are saved with every draw.</li>
            </ul>
            <div className="mt-4 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="font-medium">Earlier winners</div>
              <div className="text-slate-600">{POLICY_TEXT[config.previous_winner_policy]}</div>
              <Link to={`${ADMIN_BASE}/settings`} className="mt-1 inline-block text-xs font-medium text-brand-800 hover:underline">Change in Settings</Link>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm lucky draw"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button variant="gold" icon={<Play className="size-4" />} onClick={runDraw}>Yes, start the draw</Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>The results will be saved <b>permanently</b> and cannot be undone or edited.</p>
          <div className="space-y-1 rounded-xl bg-slate-50 p-4">
            <div className="flex justify-between"><span className="text-slate-500">Category</span><b>{drawTypeLabel(type)}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">Eligible entries</span><b>{nf.format(eligible ?? 0)}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">Winners</span><b>{winnerCount}</b></div>
            {prizes.slice(0, winnerCount).map((p, i) => (
              <div key={i} className="flex justify-between pl-3"><span className="text-slate-500">{ordinal(i + 1)}</span><span>{p.trim() || `${ordinal(i + 1)} Prize`}</span></div>
            ))}
            <div className="flex justify-between"><span className="text-slate-500">One prize per customer</span><b>{onePerCustomer ? 'Yes' : 'No'}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">3+ entries bonus</span><b>2 tickets per entry</b></div>
            {type === 'diesel' && <div className="flex justify-between"><span className="text-slate-500">One winner per state</span><b>Yes</b></div>}
            {(from || to) && <div className="flex justify-between"><span className="text-slate-500">Registered</span><b>{from || 'start'} → {to || 'today'}</b></div>}
            <div className="flex justify-between"><span className="text-slate-500">Winner SMS</span><b>{autoSms ? 'Send after reveal' : 'Do not send'}</b></div>
          </div>
        </div>
      </Modal>
    </>
  );
}

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CalendarDays, Car, Check, CheckCircle2, Clock, Fuel, Gift, Lock, MessageSquare, Phone, Plus, Send, Sparkles, Truck, User } from 'lucide-react';
import { ApiError, callFunction, supabase } from '../../lib/supabase';
import { formatDate, formatPlainDate, formatTime, formatVehicle, isValidMobile, isValidName, isValidVehicle, normalizeMobileInput, normalizeVehicleInput } from '../../lib/format';
import type { FuelType, PublicCampaign, RegisterResponse } from '../../lib/types';
import { Logo, Spinner, cx } from '../../components/ui';
import { DEFAULT_WA_CONFIRMATION, entryVars, renderWa, sendWhatsAppFromForm } from '../../lib/whatsapp';

// Earlier versions remembered the last customer's details; the form is now
// filled in by staff for many customers, so nothing is remembered.
const OLD_REMEMBER_KEY = 'spp_lucky_draw_customer';

/** English text with its Hindi (Devanagari) translation. */
function Bi({ en, hi, className, hiClass }: { en: ReactNode; hi: ReactNode; className?: string; hiClass?: string }) {
  return (
    <span className={className}>
      {en}
      <span className="mx-1.5 text-slate-300" aria-hidden>/</span>
      <span lang="hi" className={cx('hi', hiClass)}>{hi}</span>
    </span>
  );
}

function Header({ campaign }: { campaign: PublicCampaign | null }) {
  return (
    <header className="relative overflow-hidden bg-gradient-to-br from-brand-950 via-brand-900 to-brand-800 px-5 pb-24 pt-6 text-white">
      <div className="pointer-events-none absolute -right-16 -top-16 size-64 rounded-full bg-gold-400/10 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-10 size-72 rounded-full bg-brand-500/10 blur-2xl" />
      <div className="relative mx-auto max-w-md">
        <Logo light />
        <h1 className="mt-7 text-[2rem] font-extrabold leading-tight tracking-tight">
          Fuel Up. Register. <span className="text-gold-300">Win!</span>
        </h1>
        <p lang="hi" className="hi mt-1 text-lg font-semibold text-gold-100/90">ईंधन भरवाएँ। रजिस्टर करें। जीतें!</p>
        <p className="mt-3 text-sm leading-relaxed text-white/75">
          Thank you for choosing Shravan Petrol Pump. Register your entry and get a chance to win exciting prizes!
        </p>
        <p lang="hi" className="hi mt-1 text-sm leading-relaxed text-white/60">
          श्रवण पेट्रोल पंप चुनने के लिए धन्यवाद। अपनी एंट्री दर्ज करें और शानदार इनाम जीतने का मौका पाएँ!
        </p>
        {campaign?.prize_description && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-white/10 px-3.5 py-2.5 text-sm ring-1 ring-white/15 backdrop-blur">
            <Gift className="mt-0.5 size-4 shrink-0 text-gold-300" />
            <div>
              <span className="font-semibold text-gold-200">Prize / <span className="hi">इनाम</span>: </span>
              {campaign.prize_description}
              {campaign.draw_date && (
                <div className="mt-0.5 text-white/70">
                  Draw date / <span className="hi">ड्रॉ की तारीख</span>: {formatPlainDate(campaign.draw_date)}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

function FuelCard({ type, selected, onSelect }: { type: FuelType; selected: boolean; onSelect: () => void }) {
  const petrol = type === 'petrol';
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cx(
        'relative flex flex-col items-center gap-2 rounded-2xl border-2 px-3 py-5 transition-all active:scale-[0.98]',
        selected
          ? petrol
            ? 'border-brand-700 bg-brand-50 shadow-lg shadow-brand-800/15'
            : 'border-amber-500 bg-amber-50 shadow-lg shadow-amber-600/15'
          : 'border-slate-200 bg-white hover:border-slate-300',
      )}
    >
      {selected && (
        <span className={cx('absolute right-2.5 top-2.5 grid size-6 place-items-center rounded-full text-white animate-pop', petrol ? 'bg-brand-700' : 'bg-amber-500')}>
          <Check className="size-4" strokeWidth={3} />
        </span>
      )}
      <span className={cx('grid size-14 place-items-center rounded-2xl', petrol ? 'bg-brand-800 text-gold-300' : 'bg-amber-500 text-white')}>
        {petrol ? <Fuel className="size-7" /> : <Truck className="size-7" />}
      </span>
      <span className="text-lg font-bold text-charcoal-900">{petrol ? 'Petrol' : 'Diesel'}</span>
      <span lang="hi" className="hi -mt-1.5 text-base font-semibold text-slate-600">{petrol ? 'पेट्रोल' : 'डीज़ल'}</span>
    </button>
  );
}

function ClosedScreen({ campaign }: { campaign: PublicCampaign }) {
  const notStarted = campaign.state === 'not_started';
  return (
    <div className="px-6 py-10 text-center">
      <div className="mx-auto grid size-16 place-items-center rounded-full bg-slate-100">
        {notStarted ? <Clock className="size-8 text-slate-500" /> : <Lock className="size-8 text-slate-500" />}
      </div>
      <h2 className="mt-4 text-xl font-bold">
        {notStarted ? 'Registration has not started yet' : 'Registration is closed'}
      </h2>
      <p lang="hi" className="hi mt-1 text-lg font-semibold text-slate-600">
        {notStarted ? 'पंजीकरण अभी शुरू नहीं हुआ है' : 'पंजीकरण बंद है'}
      </p>
      {notStarted && campaign.campaign_start_date && (
        <p className="mt-3 text-sm text-slate-600">
          Opens on / <span className="hi">शुरू होगा</span>: <b>{formatPlainDate(campaign.campaign_start_date)}</b>
        </p>
      )}
      <p className="mt-4 text-sm leading-relaxed text-slate-600">
        {campaign.closed_message ||
          'Thank you for your interest. All registered entries are safe and will be part of the lucky draw.'}
      </p>
      {!campaign.closed_message && (
        <p lang="hi" className="hi mt-1 text-sm text-slate-500">
          आपकी रुचि के लिए धन्यवाद। सभी दर्ज एंट्री सुरक्षित हैं और लकी ड्रॉ में शामिल होंगी।
        </p>
      )}
    </div>
  );
}

function SuccessScreen({ result, mobile, waTemplate, onAgain }: { result: RegisterResponse; mobile: string; waTemplate: string; onAgain: () => void }) {
  const r = result.registration;
  const petrol = r.fuel_type === 'petrol';
  const [waOpened, setWaOpened] = useState(false);
  const sendWa = () => {
    // The reply masks the mobile number, so use the full number typed in the form.
    const entry = { ...r, mobile_number: mobile };
    sendWhatsAppFromForm(r.id, mobile, renderWa(waTemplate, entryVars(entry)));
    setWaOpened(true);
  };
  return (
    <div className="animate-fade-up px-5 py-8 text-center">
      <div className="mx-auto grid size-20 place-items-center rounded-full bg-brand-100 animate-pop">
        <CheckCircle2 className="size-12 text-brand-700" />
      </div>
      <h2 className="mt-4 text-2xl font-extrabold tracking-tight text-brand-900">REGISTRATION SUCCESSFUL!</h2>
      <p lang="hi" className="hi text-lg font-bold text-brand-800">पंजीकरण सफल!</p>

      <p className="mt-4 text-lg">
        Congratulations <b>{r.customer_name}</b>! <span lang="hi" className="hi">बधाई हो!</span>
      </p>
      <p className="text-sm text-slate-600">Your lucky draw entry has been registered.</p>
      <p lang="hi" className="hi text-sm text-slate-500">आपकी लकी ड्रॉ एंट्री दर्ज हो गई है।</p>

      <div
        className={cx(
          'relative mx-auto mt-6 overflow-hidden rounded-2xl p-5 text-white shadow-xl',
          petrol ? 'bg-gradient-to-br from-brand-900 to-brand-700' : 'bg-gradient-to-br from-amber-700 to-amber-500',
        )}
      >
        <Sparkles className="absolute right-3 top-3 size-5 text-white/40" />
        <div className="text-xs font-semibold uppercase tracking-[0.2em] text-white/70">
          Your Entry Number / <span className="hi normal-case tracking-normal">आपका एंट्री नंबर</span>
        </div>
        <div className="mt-2 font-mono text-5xl font-black tracking-wider text-gold-300 drop-shadow animate-pop">{r.entry_number}</div>
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/20 pt-4 text-left text-sm">
          {r.vehicle_number && (
            <div className="col-span-2">
              <div className="text-white/60">Vehicle No. / <span className="hi">गाड़ी नंबर</span></div>
              <div className="font-mono text-base font-bold tracking-wider">{formatVehicle(r.vehicle_number)}</div>
            </div>
          )}
          <div>
            <div className="text-white/60">Fuel / <span className="hi">ईंधन</span></div>
            <div className="font-bold">
              {petrol ? 'PETROL' : 'DIESEL'} <span className="hi font-semibold">· {petrol ? 'पेट्रोल' : 'डीज़ल'}</span>
            </div>
          </div>
          <div>
            <div className="text-white/60">Date & Time / <span className="hi">तारीख व समय</span></div>
            <div className="font-bold">{formatDate(r.created_at)}</div>
            <div className="text-white/80">{formatTime(r.created_at)}</div>
          </div>
        </div>
      </div>

      <button
        onClick={sendWa}
        className={cx(
          'mt-5 flex h-16 w-full flex-col items-center justify-center rounded-2xl font-bold text-white shadow-lg transition active:scale-[0.99]',
          waOpened ? 'bg-[#128C7E] shadow-[#128C7E]/25' : 'bg-[#25D366] shadow-[#25D366]/30',
        )}
      >
        <span className="flex items-center gap-2 text-lg">
          <Send className="size-5" /> {waOpened ? 'WhatsApp opened — send again' : 'Send on WhatsApp'}
        </span>
        <span lang="hi" className="hi -mt-0.5 text-sm font-semibold text-white/90">
          {waOpened ? 'फिर से भेजें' : 'व्हाट्सऐप पर भेजें'} · +91 {mobile}
        </span>
      </button>

      <p className="mt-4 rounded-xl bg-gold-100 px-4 py-3 text-sm font-medium text-charcoal-800">
        📸 Please take a screenshot or note down your entry number.
        <br />
        <span lang="hi" className="hi">कृपया अपना एंट्री नंबर नोट करें या स्क्रीनशॉट लें।</span>
      </p>

      {result.sms === 'queued' && (
        <p className="mt-3 flex items-start justify-center gap-2 text-sm text-slate-600">
          <MessageSquare className="mt-0.5 size-4 shrink-0 text-brand-700" />
          <span>
            A confirmation SMS is being sent to {r.mobile_number}.
            <br />
            <span lang="hi" className="hi text-slate-500">आपके मोबाइल पर पुष्टि SMS भेजा जा रहा है।</span>
          </span>
        </p>
      )}

      <p className="mt-6 font-semibold text-brand-900">Thank you for choosing Shravan Petrol Pump. Best of luck!</p>
      <p lang="hi" className="hi text-sm text-slate-600">श्रवण पेट्रोल पंप चुनने के लिए धन्यवाद। शुभकामनाएँ!</p>

      <button
        onClick={onAgain}
        className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand-800 font-semibold text-brand-900 hover:bg-brand-50"
      >
        <Plus className="size-5" />
        <Bi en="Register next entry" hi="अगली एंट्री दर्ज करें" />
      </button>
    </div>
  );
}

export default function RegisterPage() {
  const [campaign, setCampaign] = useState<PublicCampaign | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [fuel, setFuel] = useState<FuelType | null>(null);
  const [website, setWebsite] = useState(''); // honeypot
  const [errors, setErrors] = useState<{ name?: string; mobile?: string; vehicle?: string; fuel?: string; form?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<RegisterResponse | null>(null);
  // Same details re-submitted after a network error reuse the request id, so a
  // registration that was saved but whose reply was lost is not duplicated.
  const requestId = useRef<string>(crypto.randomUUID());
  const lastSubmitKey = useRef<string>('');

  useEffect(() => {
    document.title = 'Register — Shravan Petrol Pump Lucky Draw';
    try {
      localStorage.removeItem(OLD_REMEMBER_KEY);
    } catch { /* ignore */ }
    supabase.rpc('get_public_campaign').then(({ data, error }) => {
      if (error) setLoadError(true);
      else setCampaign(data as PublicCampaign);
    });
  }, []);

  const validate = () => {
    const e: typeof errors = {};
    if (!isValidName(name)) e.name = 'Please enter your full name. / कृपया अपना पूरा नाम लिखें।';
    if (!isValidMobile(mobile)) e.mobile = 'Enter a valid 10-digit mobile number. / सही 10 अंकों का मोबाइल नंबर लिखें।';
    if (!isValidVehicle(vehicle)) e.vehicle = 'Enter your vehicle number, e.g. MH12AB1234. / अपना गाड़ी नंबर लिखें, जैसे MH12AB1234।';
    if (!fuel) e.fuel = 'Please choose Petrol or Diesel. / कृपया पेट्रोल या डीज़ल चुनें।';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (submitting || !validate()) return;
    setSubmitting(true);
    setErrors({});
    const key = `${name.trim()}|${mobile}|${vehicle}|${fuel}`;
    if (key !== lastSubmitKey.current) {
      requestId.current = crypto.randomUUID();
      lastSubmitKey.current = key;
    }
    try {
      const res = await callFunction<RegisterResponse>('register', {
        name: name.trim(),
        mobile,
        vehicle_number: vehicle,
        fuel_type: fuel,
        website,
        request_id: requestId.current,
      });
      setResult(res);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'REGISTRATION_CLOSED') {
        const { data } = await supabase.rpc('get_public_campaign');
        if (data) setCampaign(data as PublicCampaign);
      }
      if (e.field === 'name') setErrors({ name: e.message });
      else if (e.field === 'mobile') setErrors({ mobile: e.message });
      else if (e.field === 'vehicle_number') setErrors({ vehicle: e.message });
      else if (e.field === 'fuel_type') setErrors({ fuel: e.message });
      else setErrors({ form: e.message });
      // Keep the same request id: if the entry was actually saved, a retry returns it instead of a duplicate.
    } finally {
      setSubmitting(false);
    }
  };

  const again = () => {
    lastSubmitKey.current = '';
    setResult(null);
    setName('');
    setMobile('');
    setVehicle('');
    setFuel(null);
    setErrors({});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const inputBase =
    'w-full rounded-xl border-2 bg-white px-4 py-3.5 text-lg text-charcoal-900 placeholder:text-slate-400 focus:outline-none focus:ring-4';

  return (
    <div className="min-h-screen bg-slate-50 pb-10">
      <Header campaign={campaign} />
      <main className="relative mx-auto -mt-16 max-w-md px-4">
        <div className="overflow-hidden rounded-3xl bg-white shadow-xl shadow-slate-900/10 ring-1 ring-slate-200">
          {!campaign && !loadError && (
            <div className="grid place-items-center py-20">
              <Spinner className="size-8" />
            </div>
          )}
          {loadError && (
            <div className="px-6 py-12 text-center">
              <p className="font-semibold">Could not connect. Please check your internet and refresh.</p>
              <p lang="hi" className="hi mt-1 text-slate-600">कनेक्ट नहीं हो सका। कृपया इंटरनेट जांचें और पेज रीफ़्रेश करें।</p>
              <button onClick={() => window.location.reload()} className="mt-4 rounded-xl bg-brand-800 px-5 py-2.5 font-semibold text-white">
                Refresh / <span className="hi">रीफ़्रेश करें</span>
              </button>
            </div>
          )}
          {campaign && result && (
            <SuccessScreen result={result} mobile={mobile} waTemplate={campaign.whatsapp_text || DEFAULT_WA_CONFIRMATION} onAgain={again} />
          )}
          {campaign && !result && !campaign.is_open && <ClosedScreen campaign={campaign} />}
          {campaign && !result && campaign.is_open && (
            <form onSubmit={submit} noValidate className="space-y-5 px-5 py-6">
              <div className="text-center">
                <h2 className="text-xl font-bold text-charcoal-900">Lucky Draw Registration</h2>
                <p lang="hi" className="hi font-semibold text-slate-600">लकी ड्रॉ पंजीकरण</p>
              </div>

              {campaign.announcement_text && (
                <div className="flex gap-2 rounded-xl bg-gold-100 px-4 py-3 text-sm text-charcoal-800">
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-gold-600" />
                  <p className="whitespace-pre-line">{campaign.announcement_text}</p>
                </div>
              )}

              <div>
                <label htmlFor="name" className="mb-2 flex items-center gap-2 text-base font-semibold text-charcoal-800">
                  <User className="size-5 text-brand-700" />
                  <Bi en="Full Name" hi="पूरा नाम" />
                </label>
                <input
                  id="name"
                  autoComplete="name"
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rahul Patil / उदा. राहुल पाटील"
                  className={cx(inputBase, errors.name ? 'border-red-400 focus:ring-red-500/15' : 'border-slate-200 focus:border-brand-600 focus:ring-brand-600/15')}
                  aria-invalid={!!errors.name}
                />
                {errors.name && <p className="mt-1.5 text-sm text-red-600">{errors.name}</p>}
              </div>

              <div>
                <label htmlFor="mobile" className="mb-2 flex items-center gap-2 text-base font-semibold text-charcoal-800">
                  <Phone className="size-5 text-brand-700" />
                  <Bi en="Mobile Number" hi="मोबाइल नंबर" />
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg font-semibold text-slate-500">+91</span>
                  <input
                    id="mobile"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    value={mobile}
                    onChange={(e) => setMobile(normalizeMobileInput(e.target.value))}
                    placeholder="10-digit number / 10 अंक"
                    className={cx(
                      inputBase,
                      'pl-14 font-semibold tracking-wider',
                      errors.mobile ? 'border-red-400 focus:ring-red-500/15' : 'border-slate-200 focus:border-brand-600 focus:ring-brand-600/15',
                    )}
                    aria-invalid={!!errors.mobile}
                  />
                </div>
                {errors.mobile && <p className="mt-1.5 text-sm text-red-600">{errors.mobile}</p>}
              </div>

              <div>
                <label htmlFor="vehicle" className="mb-2 flex items-center gap-2 text-base font-semibold text-charcoal-800">
                  <Car className="size-5 text-brand-700" />
                  <Bi en="Vehicle Number" hi="गाड़ी नंबर" />
                </label>
                <input
                  id="vehicle"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  value={vehicle}
                  onChange={(e) => setVehicle(normalizeVehicleInput(e.target.value))}
                  placeholder="e.g. MH12AB1234 / उदा. MH12AB1234"
                  className={cx(
                    inputBase,
                    'font-mono font-semibold uppercase tracking-wider',
                    errors.vehicle ? 'border-red-400 focus:ring-red-500/15' : 'border-slate-200 focus:border-brand-600 focus:ring-brand-600/15',
                  )}
                  aria-invalid={!!errors.vehicle}
                />
                {errors.vehicle && <p className="mt-1.5 text-sm text-red-600">{errors.vehicle}</p>}
              </div>

              <div>
                <div className="mb-2 flex items-center gap-2 text-base font-semibold text-charcoal-800">
                  <Fuel className="size-5 text-brand-700" />
                  <Bi en="Fuel Type" hi="ईंधन का प्रकार" />
                </div>
                <div role="radiogroup" className="grid grid-cols-2 gap-3">
                  <FuelCard type="petrol" selected={fuel === 'petrol'} onSelect={() => setFuel('petrol')} />
                  <FuelCard type="diesel" selected={fuel === 'diesel'} onSelect={() => setFuel('diesel')} />
                </div>
                {errors.fuel && <p className="mt-1.5 text-sm text-red-600">{errors.fuel}</p>}
              </div>

              {/* Honeypot: hidden from people, filled in by bots */}
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                className="absolute -left-[9999px] h-0 w-0 opacity-0"
                aria-hidden
              />

              {errors.form && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{errors.form}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="flex h-16 w-full flex-col items-center justify-center rounded-2xl bg-gradient-to-r from-brand-800 to-brand-700 text-white shadow-lg shadow-brand-900/25 transition active:scale-[0.99] disabled:opacity-70"
              >
                {submitting ? (
                  <span className="flex items-center gap-2 text-lg font-bold">
                    <Spinner className="size-5 text-white" /> Registering… / <span className="hi">दर्ज हो रहा है…</span>
                  </span>
                ) : (
                  <>
                    <span className="text-lg font-extrabold tracking-wide">REGISTER NOW</span>
                    <span lang="hi" className="hi -mt-0.5 text-sm font-semibold text-gold-200">अभी रजिस्टर करें</span>
                  </>
                )}
              </button>

              <p className="text-center text-xs leading-relaxed text-slate-500">
                Every registration is a separate entry — register on every visit!
                <br />
                <span lang="hi" className="hi">हर बार रजिस्टर करें — हर पंजीकरण एक अलग एंट्री है!</span>
              </p>
            </form>
          )}
        </div>

        {campaign && (campaign.campaign_start_date || campaign.campaign_end_date) && (
          <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-slate-500">
            <CalendarDays className="size-3.5" />
            Campaign: {formatPlainDate(campaign.campaign_start_date)} – {formatPlainDate(campaign.campaign_end_date)}
          </p>
        )}
        <p className="mt-2 text-center text-xs text-slate-400">© Shravan Petrol Pump</p>
      </main>
    </div>
  );
}

import { useRef, useState, type FormEvent } from 'react';
import { Car, CheckCircle2, Fuel, MessageSquare, Phone, Send, Truck, User, UserPlus } from 'lucide-react';
import { ApiError, callFunction, dbErrorMessage } from '../../lib/supabase';
import { entryVars, renderWa, sendWhatsApp, useWaTemplates } from '../../lib/whatsapp';
import { formatDateTime, formatMobile, formatVehicle, isValidMobile, isValidName, isValidVehicle, normalizeMobileInput, normalizeVehicleInput } from '../../lib/format';
import type { FuelType, RegisterResponse } from '../../lib/types';
import { Alert, Button, Card, CardHeader, EntryNumber, FuelBadge, PageHeader, cx, inputCls, useToast } from '../../components/ui';

type Done = RegisterResponse & { at: number };

export default function ManualRegistrationPage() {
  const toast = useToast();
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [fuel, setFuel] = useState<FuelType | null>(null);
  const [errors, setErrors] = useState<{ name?: string; mobile?: string; vehicle?: string; fuel?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<Done | null>(null);
  const [session, setSession] = useState<Done[]>([]);
  const [waTemplates] = useWaTemplates();
  const [waSent, setWaSent] = useState<string | null>(null);

  const whatsapp = (d: Done) => {
    setWaSent(d.registration.id);
    sendWhatsApp({ registrationId: d.registration.id, mobile: d.registration.mobile_number, text: renderWa(waTemplates.confirmation, entryVars(d.registration)) }).catch((e) => {
      setWaSent(null);
      toast('error', dbErrorMessage(e));
    });
  };
  const nameRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(crypto.randomUUID());
  const lastKey = useRef('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: typeof errors = {};
    if (!isValidName(name)) errs.name = 'Enter the customer name (at least 2 letters).';
    if (!isValidMobile(mobile)) errs.mobile = 'Enter a valid 10-digit Indian mobile number.';
    if (!isValidVehicle(vehicle)) errs.vehicle = 'Enter a valid vehicle number, e.g. MH12AB1234.';
    if (!fuel) errs.fuel = 'Select Petrol or Diesel.';
    setErrors(errs);
    if (Object.keys(errs).length || busy) return;

    const key = `${name.trim()}|${mobile}|${vehicle}|${fuel}`;
    if (key !== lastKey.current) {
      requestId.current = crypto.randomUUID();
      lastKey.current = key;
    }
    setBusy(true);
    try {
      const res = await callFunction<RegisterResponse>(
        'register',
        { name: name.trim(), mobile, vehicle_number: vehicle, fuel_type: fuel, source: 'manual', request_id: requestId.current },
        true,
      );
      const done = { ...res, at: Date.now() };
      setLast(done);
      setSession((s) => [done, ...s].slice(0, 20));
      toast('success', `Registered ${res.registration.entry_number}`);
      setName('');
      setMobile('');
      setVehicle('');
      setFuel(null);
      lastKey.current = '';
      nameRef.current?.focus();
    } catch (err) {
      const ae = err as ApiError;
      if (ae.field === 'name') setErrors({ name: ae.message });
      else if (ae.field === 'mobile') setErrors({ mobile: ae.message });
      else if (ae.field === 'vehicle_number') setErrors({ vehicle: ae.message });
      else setErrors({ form: ae.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Manual Registration"
        subtitle="For customers with keypad phones or without internet. Works exactly like online registration and uses the same entry numbers."
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Register a customer" subtitle="ग्राहक का पंजीकरण करें" icon={<UserPlus className="size-5" />} />
          <form onSubmit={submit} className="space-y-5 p-5" noValidate>
            <div>
              <label htmlFor="m-name" className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                <User className="size-4 text-brand-700" /> Customer Name <span className="hi font-medium text-slate-500">/ ग्राहक का नाम</span>
              </label>
              <input ref={nameRef} id="m-name" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rahul Patil" className={cx(inputCls, 'h-12 text-base', errors.name && 'border-red-400')} />
              {errors.name && <p className="mt-1 text-sm text-red-600">{errors.name}</p>}
            </div>
            <div>
              <label htmlFor="m-mobile" className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                <Phone className="size-4 text-brand-700" /> Mobile Number <span className="hi font-medium text-slate-500">/ मोबाइल नंबर</span>
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-slate-500">+91</span>
                <input id="m-mobile" type="tel" inputMode="numeric" value={mobile} onChange={(e) => setMobile(normalizeMobileInput(e.target.value))} placeholder="10-digit mobile" className={cx(inputCls, 'h-12 pl-12 text-base font-semibold tracking-wider', errors.mobile && 'border-red-400')} />
              </div>
              {errors.mobile && <p className="mt-1 text-sm text-red-600">{errors.mobile}</p>}
            </div>
            <div>
              <label htmlFor="m-vehicle" className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                <Car className="size-4 text-brand-700" /> Vehicle Number <span className="hi font-medium text-slate-500">/ गाड़ी नंबर</span>
              </label>
              <input id="m-vehicle" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={vehicle} onChange={(e) => setVehicle(normalizeVehicleInput(e.target.value))} placeholder="e.g. MH12AB1234" className={cx(inputCls, 'h-12 font-mono text-base font-semibold uppercase tracking-wider', errors.vehicle && 'border-red-400')} />
              {errors.vehicle && <p className="mt-1 text-sm text-red-600">{errors.vehicle}</p>}
            </div>
            <div>
              <div className="mb-1.5 text-sm font-semibold">
                Fuel Type <span className="hi font-medium text-slate-500">/ ईंधन का प्रकार</span>
              </div>
              <div className="grid grid-cols-2 gap-3" role="radiogroup">
                {(['petrol', 'diesel'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    role="radio"
                    aria-checked={fuel === f}
                    onClick={() => setFuel(f)}
                    className={cx(
                      'flex items-center gap-3 rounded-xl border-2 px-4 py-3.5 text-left transition',
                      fuel === f ? (f === 'petrol' ? 'border-brand-700 bg-brand-50' : 'border-amber-500 bg-amber-50') : 'border-slate-200 hover:border-slate-300',
                    )}
                  >
                    <span className={cx('grid size-10 place-items-center rounded-lg', f === 'petrol' ? 'bg-brand-800 text-gold-300' : 'bg-amber-500 text-white')}>
                      {f === 'petrol' ? <Fuel className="size-5" /> : <Truck className="size-5" />}
                    </span>
                    <span>
                      <span className="block font-bold">{f === 'petrol' ? 'Petrol' : 'Diesel'}</span>
                      <span className="hi block text-sm text-slate-600">{f === 'petrol' ? 'पेट्रोल' : 'डीज़ल'}</span>
                    </span>
                  </button>
                ))}
              </div>
              {errors.fuel && <p className="mt-1 text-sm text-red-600">{errors.fuel}</p>}
            </div>
            {errors.form && <Alert>{errors.form}</Alert>}
            <Button type="submit" size="lg" loading={busy} className="w-full" icon={<UserPlus className="size-5" />}>
              Register Customer
            </Button>
            <p className="text-center text-xs text-slate-500">The same mobile number can be registered any number of times — each registration is a new entry.</p>
          </form>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          {last ? (
            <Card className="overflow-hidden">
              <div className={cx('p-6 text-center text-white', last.registration.fuel_type === 'petrol' ? 'bg-gradient-to-br from-brand-900 to-brand-700' : 'bg-gradient-to-br from-amber-700 to-amber-500')}>
                <CheckCircle2 className="mx-auto size-10 text-gold-300 animate-pop" />
                <div className="mt-2 text-sm font-semibold uppercase tracking-wider text-white/80">Registration successful</div>
                <div className="mt-2 font-mono text-4xl font-black tracking-wider text-gold-300 animate-pop">{last.registration.entry_number}</div>
                <div className="mt-3 text-lg font-semibold">{last.registration.customer_name}</div>
                <div className="text-sm text-white/80">+91 {formatMobile(last.registration.mobile_number)}</div>
                <div className="mt-1 font-mono text-sm font-semibold tracking-wider text-white/90">{formatVehicle(last.registration.vehicle_number)}</div>
              </div>
              <div className="space-y-2 p-4 text-sm">
                <button
                  onClick={() => whatsapp(last)}
                  className="mb-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] font-bold text-white hover:bg-[#1ebe5b]"
                >
                  <Send className="size-4" /> {waSent === last.registration.id ? 'WhatsApp opened — send again' : 'Send confirmation on WhatsApp'}
                </button>
                <div className="flex justify-between"><span className="text-slate-500">Fuel</span><FuelBadge fuel={last.registration.fuel_type} /></div>
                <div className="flex justify-between"><span className="text-slate-500">Time</span><span>{formatDateTime(last.registration.created_at)}</span></div>
                <div className="flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-slate-600">
                  <MessageSquare className="mt-0.5 size-4 shrink-0" />
                  {last.sms === 'queued'
                    ? 'Confirmation SMS is being sent. Tell the customer to keep the SMS. Also read the entry number aloud.'
                    : 'SMS is not configured — please write the entry number on the bill or read it out to the customer.'}
                </div>
              </div>
            </Card>
          ) : (
            <Card className="p-6 text-center text-sm text-slate-500">
              <UserPlus className="mx-auto mb-2 size-8 text-slate-300" />
              The entry number will appear here after registration.
            </Card>
          )}

          {session.length > 0 && (
            <Card>
              <CardHeader title="Registered from this device" subtitle="This session only" />
              <ul className="divide-y divide-slate-100">
                {session.map((d) => (
                  <li key={d.registration.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                    <EntryNumber value={d.registration.entry_number} fuel={d.registration.fuel_type} size="sm" />
                    <span className="flex-1 truncate">{d.registration.customer_name}</span>
                    <span className="text-xs text-slate-500">{formatMobile(d.registration.mobile_number)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Lock, Mail } from 'lucide-react';
import { supabase, ADMIN_BASE } from '../../lib/supabase';
import { Alert, Button, Logo, inputCls } from '../../components/ui';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [sent, setSent] = useState(false);

  const login = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(error.message === 'Invalid login credentials' ? 'Incorrect email or password.' : error.message);
  };

  const forgot = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}${ADMIN_BASE}/reset-password`,
    });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-950 via-brand-900 to-brand-800 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-24 top-1/3 size-96 rounded-full bg-gold-400/10 blur-3xl" />
        <Logo light />
        <div className="relative">
          <h1 className="text-4xl font-extrabold leading-tight">
            Lucky Draw
            <br />
            <span className="text-gold-300">Control Panel</span>
          </h1>
          <p className="mt-4 max-w-md text-white/70">
            Registrations, manual entries for keypad-phone customers, live statistics, SMS and fair lucky draws — all in one place.
          </p>
        </div>
        <p className="text-sm text-white/40">Authorised staff only. All actions are logged.</p>
      </div>

      <div className="flex items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <div className="rounded-2xl bg-white p-7 shadow-sm ring-1 ring-slate-200">
            <div className="mb-6 flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-brand-50 text-brand-800">
                {mode === 'login' ? <Lock className="size-5" /> : <KeyRound className="size-5" />}
              </div>
              <div>
                <h2 className="font-bold">{mode === 'login' ? 'Admin sign in' : 'Reset password'}</h2>
                <p className="text-sm text-slate-500">{mode === 'login' ? 'Use the shared admin login' : 'We will email you a reset link'}</p>
              </div>
            </div>

            {error && <div className="mb-4"><Alert>{error}</Alert></div>}

            {mode === 'login' ? (
              <form onSubmit={login} className="space-y-4">
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                  <input type="email" required autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={`${inputCls} pl-9`} />
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type={show ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${inputCls} pl-9 pr-10`}
                  />
                  <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600" aria-label="Show password">
                    {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                <Button type="submit" loading={busy} className="w-full" size="md">
                  Sign in
                </Button>
                <button type="button" onClick={() => { setMode('forgot'); setError(''); }} className="w-full text-center text-sm text-brand-800 hover:underline">
                  Forgot password?
                </button>
              </form>
            ) : sent ? (
              <div className="space-y-4">
                <Alert tone="success">If this email belongs to the admin account, a reset link has been sent. Check the inbox (and spam folder).</Alert>
                <Button variant="secondary" className="w-full" onClick={() => { setMode('login'); setSent(false); }}>
                  Back to sign in
                </Button>
              </div>
            ) : (
              <form onSubmit={forgot} className="space-y-4">
                <input type="email" required placeholder="Admin email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
                <Button type="submit" loading={busy} className="w-full">
                  Send reset link
                </Button>
                <button type="button" onClick={() => setMode('login')} className="w-full text-center text-sm text-slate-600 hover:underline">
                  Back to sign in
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

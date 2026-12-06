import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { ADMIN_BASE, supabase } from '../../lib/supabase';
import { Alert, Button, Logo, inputCls } from '../../components/ui';

export default function ResetPasswordPage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.length < 10) return setError('Use at least 10 characters.');
    if (pw !== pw2) return setError('The two passwords do not match.');
    setBusy(true);
    setError('');
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setError(error.message);
    // Recovery flag is cleared by signing in fresh with the new password.
    await supabase.auth.signOut();
    navigate(ADMIN_BASE, { replace: true });
  };

  return (
    <div className="grid min-h-screen place-items-center bg-slate-50 p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6"><Logo /></div>
        <div className="rounded-2xl bg-white p-7 shadow-sm ring-1 ring-slate-200">
          <div className="mb-5 flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-brand-50 text-brand-800"><KeyRound className="size-5" /></div>
            <h1 className="font-bold">Choose a new password</h1>
          </div>
          {!session ? (
            <Alert tone="warning">This reset link is invalid or has expired. Request a new one from the sign-in page.</Alert>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              {error && <Alert>{error}</Alert>}
              <input type="password" autoComplete="new-password" placeholder="New password (min 10 characters)" value={pw} onChange={(e) => setPw(e.target.value)} className={inputCls} />
              <input type="password" autoComplete="new-password" placeholder="Repeat new password" value={pw2} onChange={(e) => setPw2(e.target.value)} className={inputCls} />
              <Button type="submit" loading={busy} className="w-full">Save password</Button>
              <p className="text-xs text-slate-500">Everyone who uses the shared admin login will need the new password.</p>
            </form>
          )}
          <button onClick={() => navigate(ADMIN_BASE)} className="mt-4 w-full text-center text-sm text-slate-600 hover:underline">Back to sign in</button>
        </div>
      </div>
    </div>
  );
}

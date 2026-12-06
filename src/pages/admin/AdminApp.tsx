import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { ADMIN_BASE } from '../../lib/supabase';
import { Button, Logo, Spinner } from '../../components/ui';
import AdminLayout from './AdminLayout';
import LoginPage from './LoginPage';
import ResetPasswordPage from './ResetPasswordPage';
import DashboardPage from './DashboardPage';
import ManualRegistrationPage from './ManualRegistrationPage';
import RegistrationsPage from './RegistrationsPage';
import LuckyDrawPage from './LuckyDrawPage';
import WinnersPage from './WinnersPage';
import SmsPage from './SmsPage';
import WhatsAppPage from './WhatsAppPage';
import QrPage from './QrPage';
import SettingsPage from './SettingsPage';
import AuditLogPage from './AuditLogPage';

function NotAuthorized() {
  const { session, signOut } = useAuth();
  return (
    <div className="grid min-h-screen place-items-center bg-slate-50 p-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
        <ShieldAlert className="mx-auto size-10 text-red-500" />
        <h1 className="mt-3 text-lg font-bold">Access not allowed</h1>
        <p className="mt-2 text-sm text-slate-600">
          {session?.user.email} is signed in but is not on the admin list. Ask the owner to add this account (see README → “Create the admin login”).
        </p>
        <Button className="mt-5 w-full" variant="secondary" onClick={signOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

export default function AdminApp() {
  const { loading, session, isAdmin, recovery } = useAuth();

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-brand-950">
        <div className="flex flex-col items-center gap-4">
          <Logo light />
          <Spinner className="size-7 text-gold-300" />
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="reset-password" element={<ResetPasswordPage />} />
      <Route
        path="*"
        element={
          recovery && session ? (
            <Navigate to={`${ADMIN_BASE}/reset-password`} replace />
          ) : !session ? (
            <LoginPage />
          ) : !isAdmin ? (
            <NotAuthorized />
          ) : (
            <AdminLayout>
              <Routes>
                <Route index element={<DashboardPage />} />
                <Route path="manual" element={<ManualRegistrationPage />} />
                <Route path="registrations" element={<RegistrationsPage />} />
                <Route path="draw" element={<LuckyDrawPage />} />
                <Route path="winners" element={<WinnersPage />} />
                <Route path="whatsapp" element={<WhatsAppPage />} />
                <Route path="sms" element={<SmsPage />} />
                <Route path="qr" element={<QrPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="activity" element={<AuditLogPage />} />
                <Route path="*" element={<Navigate to={ADMIN_BASE} replace />} />
              </Routes>
            </AdminLayout>
          )
        }
      />
    </Routes>
  );
}

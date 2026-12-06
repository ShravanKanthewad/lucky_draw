import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider, Spinner } from './components/ui';
import { AuthProvider } from './lib/auth';
import { ADMIN_BASE, isConfigured } from './lib/supabase';
import RegisterPage from './pages/public/RegisterPage';
import SetupNotice from './pages/public/SetupNotice';

// Admin code is loaded only when the dashboard is opened, keeping /register fast.
const AdminApp = lazy(() => import('./pages/admin/AdminApp'));

function Loading() {
  return (
    <div className="grid min-h-screen place-items-center">
      <Spinner className="size-8" />
    </div>
  );
}

export default function App() {
  if (!isConfigured) return <SetupNotice />;
  return (
    <ToastProvider>
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route
          path={`${ADMIN_BASE}/*`}
          element={
            <AuthProvider>
              <Suspense fallback={<Loading />}>
                <AdminApp />
              </Suspense>
            </AuthProvider>
          }
        />
        <Route path="*" element={<Navigate to="/register" replace />} />
      </Routes>
    </ToastProvider>
  );
}

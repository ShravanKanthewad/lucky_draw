import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Activity, ExternalLink, LayoutDashboard, LogOut, Menu, MessageCircle, MessageSquare, QrCode, Settings, Table2, Trophy, UserPlus, X, Ticket } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { useRealtimeStatus } from '../../lib/realtime';
import { ADMIN_BASE } from '../../lib/supabase';
import { Logo, cx } from '../../components/ui';

const NAV = [
  { to: '', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: 'manual', label: 'Manual Registration', icon: UserPlus },
  { to: 'registrations', label: 'All Registrations', icon: Table2 },
  { to: 'draw', label: 'Lucky Draw', icon: Ticket },
  { to: 'winners', label: 'Winner History', icon: Trophy },
  { to: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { to: 'sms', label: 'SMS', icon: MessageSquare },
  { to: 'qr', label: 'QR Code & Share', icon: QrCode },
  { to: 'settings', label: 'Settings', icon: Settings },
  { to: 'activity', label: 'Activity Log', icon: Activity },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const live = useRealtimeStatus();
  const location = useLocation();

  const sidebar = (
    <div className="flex h-full flex-col bg-gradient-to-b from-brand-950 to-brand-900 text-white">
      <div className="flex items-center justify-between px-5 py-5">
        <Logo light />
        <button className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
          <X className="size-5" />
        </button>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to ? `${ADMIN_BASE}/${n.to}` : ADMIN_BASE}
            end={n.end}
            onClick={() => setOpen(false)}
            className={({ isActive }) =>
              cx(
                'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                isActive ? 'bg-white/12 text-white shadow-inner ring-1 ring-white/10' : 'text-white/70 hover:bg-white/5 hover:text-white',
              )
            }
          >
            {({ isActive }) => (
              <>
                <n.icon className={cx('size-[18px]', isActive ? 'text-gold-300' : '')} />
                {n.label}
              </>
            )}
          </NavLink>
        ))}
        <a href="/register" target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-white/70 hover:bg-white/5 hover:text-white">
          <ExternalLink className="size-[18px]" />
          Open public form
        </a>
      </nav>
      <div className="border-t border-white/10 p-4">
        <div className="mb-3 flex items-center gap-2 text-xs">
          <span className={cx('size-2 rounded-full', live ? 'bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400' : 'bg-slate-400')} />
          <span className="text-white/60">{live ? 'Live updates on' : 'Connecting live updates…'}</span>
        </div>
        <div className="truncate text-xs text-white/50">{session?.user.email}</div>
        <button onClick={signOut} className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-white/80 hover:bg-white/10">
          <LogOut className="size-4" /> Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-charcoal-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 animate-fade-up">{sidebar}</aside>
        </div>
      )}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <Logo />
          <span className={cx('size-2.5 rounded-full', live ? 'bg-emerald-500' : 'bg-slate-300')} title={live ? 'Live' : 'Offline'} />
        </header>
        <main key={location.pathname} className="mx-auto max-w-7xl animate-fade-up px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}

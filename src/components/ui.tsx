import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CircleDashed, Clock, Fuel, Loader2, MailX, Send, Truck, X, XCircle } from 'lucide-react';
import type { FuelType, SmsStatus } from '../lib/types';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------------------------------------------------------------- Button
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-800 text-white hover:bg-brand-900 shadow-sm shadow-brand-900/20 disabled:bg-brand-800/50',
  secondary: 'bg-white text-charcoal-800 border border-slate-300 hover:bg-slate-50 disabled:text-slate-400',
  ghost: 'text-charcoal-700 hover:bg-slate-100 disabled:text-slate-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300',
  gold: 'bg-gold-400 text-charcoal-900 hover:bg-gold-300 shadow-sm shadow-gold-600/30 disabled:opacity-60',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  icon,
  children,
  className,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode }) {
  const sizes = { sm: 'h-8 px-3 text-sm gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-14 px-6 text-lg gap-2.5' };
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center rounded-xl font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed',
        sizes[size],
        variants[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- Card
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl border border-slate-200 bg-white shadow-sm', className)}>{children}</div>;
}

export function CardHeader({ title, subtitle, action, icon }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <div className="flex items-start gap-3">
        {icon && <div className="mt-0.5 text-brand-800">{icon}</div>}
        <div>
          <h2 className="font-semibold text-charcoal-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-charcoal-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Badges
export function EntryNumber({ value, fuel, size = 'md' }: { value: string; fuel: FuelType; size?: 'sm' | 'md' | 'lg' }) {
  const sizes = { sm: 'text-xs px-2 py-0.5', md: 'text-sm px-2.5 py-1', lg: 'text-2xl px-4 py-2' };
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-lg font-mono font-bold tracking-wide ring-1 ring-inset whitespace-nowrap',
        fuel === 'petrol' ? 'bg-brand-50 text-brand-800 ring-brand-200' : 'bg-amber-50 text-amber-800 ring-amber-200',
        sizes[size],
      )}
    >
      {fuel === 'petrol' ? <Fuel className="size-[1em]" /> : <Truck className="size-[1em]" />}
      {value}
    </span>
  );
}

export function FuelBadge({ fuel }: { fuel: FuelType }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold',
        fuel === 'petrol' ? 'bg-brand-100 text-brand-900' : 'bg-amber-100 text-amber-900',
      )}
    >
      <span className={cx('size-1.5 rounded-full', fuel === 'petrol' ? 'bg-petrol' : 'bg-diesel')} />
      {fuel === 'petrol' ? 'Petrol' : 'Diesel'}
    </span>
  );
}

const smsMeta: Record<SmsStatus, { label: string; cls: string; icon: ReactNode; hint: string }> = {
  delivered: { label: 'Delivered', cls: 'bg-emerald-50 text-emerald-800 ring-emerald-200', icon: <CheckCircle2 className="size-3.5" />, hint: 'Delivery confirmed by MSG91' },
  sent: { label: 'Sent', cls: 'bg-sky-50 text-sky-800 ring-sky-200', icon: <Send className="size-3.5" />, hint: 'Accepted by MSG91, waiting for delivery report' },
  sending: { label: 'Sending', cls: 'bg-sky-50 text-sky-800 ring-sky-200', icon: <Loader2 className="size-3.5 animate-spin" />, hint: 'Sending to MSG91' },
  pending: { label: 'Pending', cls: 'bg-slate-100 text-slate-700 ring-slate-200', icon: <Clock className="size-3.5" />, hint: 'Not attempted yet' },
  failed: { label: 'Failed', cls: 'bg-red-50 text-red-800 ring-red-200', icon: <XCircle className="size-3.5" />, hint: 'Sending failed — can be retried' },
  not_configured: { label: 'SMS off', cls: 'bg-slate-100 text-slate-600 ring-slate-200', icon: <MailX className="size-3.5" />, hint: 'SMS was not configured at the time' },
};

export function SmsBadge({ status }: { status: SmsStatus }) {
  const m = smsMeta[status] ?? smsMeta.pending;
  return (
    <span title={m.hint} className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', m.cls)}>
      {m.icon}
      {m.label}
    </span>
  );
}

export function SourceBadge({ source }: { source: string }) {
  return (
    <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', source === 'manual' ? 'bg-violet-50 text-violet-800' : 'bg-slate-100 text-slate-700')}>
      {source === 'manual' ? 'Manual (counter)' : 'Online (QR/link)'}
    </span>
  );
}

// ---------------------------------------------------------------- Form fields
export function Field({ label, hint, error, children, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-charcoal-800">
        {label}
      </label>
      {children}
      {error ? <p className="mt-1.5 text-sm text-red-600">{error}</p> : hint ? <p className="mt-1.5 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export const inputCls =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-charcoal-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-600/15 disabled:bg-slate-50';

// ---------------------------------------------------------------- Feedback
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('animate-spin text-brand-700', className ?? 'size-6')} />;
}

export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 text-slate-300">{icon ?? <CircleDashed className="size-10" />}</div>
      <p className="font-semibold text-charcoal-800">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-slate-500">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Alert({ tone = 'error', children }: { tone?: 'error' | 'warning' | 'info' | 'success'; children: ReactNode }) {
  const tones = {
    error: 'bg-red-50 text-red-800 border-red-200',
    warning: 'bg-amber-50 text-amber-900 border-amber-200',
    info: 'bg-sky-50 text-sky-900 border-sky-200',
    success: 'bg-emerald-50 text-emerald-900 border-emerald-200',
  };
  const icons = { error: <XCircle className="size-5 shrink-0" />, warning: <AlertTriangle className="size-5 shrink-0" />, info: <Clock className="size-5 shrink-0" />, success: <CheckCircle2 className="size-5 shrink-0" /> };
  return (
    <div className={cx('flex gap-3 rounded-xl border px-4 py-3 text-sm', tones[tone])} role={tone === 'error' ? 'alert' : 'status'}>
      {icons[tone]}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------- Modal
export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-charcoal-900/50 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className={cx('max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-2xl animate-fade-up sm:rounded-2xl', wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Toasts
type Toast = { id: number; tone: 'success' | 'error' | 'info'; text: string };
const ToastCtx = createContext<(tone: Toast['tone'], text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const idRef = useRef(0);
  const push = useCallback((tone: Toast['tone'], text: string) => {
    const id = ++idRef.current;
    setToasts((t) => [...t, { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4 sm:items-end sm:pr-6">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto flex max-w-sm items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg animate-fade-up',
              t.tone === 'success' ? 'bg-brand-800' : t.tone === 'error' ? 'bg-red-600' : 'bg-charcoal-800',
            )}
          >
            {t.tone === 'success' ? <CheckCircle2 className="size-4" /> : t.tone === 'error' ? <XCircle className="size-4" /> : <Clock className="size-4" />}
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------- Brand
export function Logo({ light, compact }: { light?: boolean; compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-gold-400 to-gold-600 shadow-md shadow-gold-600/30">
        <Fuel className="size-5 text-brand-950" strokeWidth={2.5} />
      </div>
      {!compact && (
        <div className="leading-tight">
          <div className={cx('text-sm font-extrabold tracking-wide', light ? 'text-white' : 'text-charcoal-900')}>SHRAVAN PETROL PUMP</div>
          <div className={cx('text-[11px] font-semibold tracking-[0.2em]', light ? 'text-gold-300' : 'text-gold-600')}>LUCKY DRAW</div>
        </div>
      )}
    </div>
  );
}

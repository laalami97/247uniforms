import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2 } from 'lucide-react';
import { useI18n } from '../i18n.jsx';

export const cx = (...c) => c.filter(Boolean).join(' ');

export function Button({ variant = 'primary', size = 'md', className, loading, children, ...props }) {
  const base = 'inline-flex items-center justify-center gap-2 font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-peri';
  const sizes = { sm: 'h-8 px-3 text-sm rounded-md', md: 'h-10 px-4 text-sm rounded-lg', icon: 'h-8 w-8 rounded-md' };
  const variants = {
    primary: 'bg-ink text-white hover:bg-ink-2',
    brand: 'brand-gradient text-white hover:brightness-105 shadow-sm',
    accent: 'bg-accent text-white hover:brightness-95',
    ghost: 'text-ink-2 hover:bg-paper-2',
    outline: 'border border-line bg-card text-ink hover:bg-paper-2',
    danger: 'text-danger hover:bg-danger-soft',
  };
  return (
    <button className={cx(base, sizes[size], variants[variant], className)} disabled={loading || props.disabled} {...props}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Field({ label, hint, children, className }) {
  return (
    <label className={cx('block', className)}>
      {label && <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">{label}</span>}
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const inputCls = 'w-full rounded-lg border border-line bg-card px-3 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-peri focus:outline-none focus:ring-2 focus:ring-peri/20 disabled:bg-paper-2/50 disabled:text-muted';

export const Input = ({ className, ...p }) => <input className={cx(inputCls, 'h-10', className)} {...p} />;
export const Textarea = ({ className, ...p }) => <textarea className={cx(inputCls, 'min-h-24', className)} {...p} />;
export const Select = ({ className, children, ...p }) => (
  <select className={cx(inputCls, 'h-10', className)} {...p}>{children}</select>
);

export function Modal({ open, onClose, title, children, width = 'max-w-lg' }) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
  }, [open, onClose]);
  if (!open) return null;
  // Portal to <body>: animated cards (transform) would otherwise trap the fixed overlay inside them.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 pt-[8vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div className={cx('rise w-full rounded-xl border border-line bg-card shadow-[0_24px_60px_-20px_rgba(23,24,28,.45)]', width)} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="font-display text-lg font-bold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-muted hover:bg-paper-2 hover:text-ink" aria-label={t('close')}>
            <X className="size-5" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

const tones = {
  neutral: 'bg-paper-2 text-ink-2',
  accent: 'bg-accent-soft text-accent',
  moss: 'bg-moss-soft text-moss',
  amber: 'bg-amber-soft text-amber',
  sky: 'bg-sky-soft text-sky',
  ink: 'bg-ink text-white',
  danger: 'bg-danger-soft text-danger',
};

export function Badge({ tone = 'neutral', children, className }) {
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', tones[tone], className)}>
      {children}
    </span>
  );
}

export const stageTone = { new: 'neutral', requirements: 'sky', quoted: 'accent', won: 'moss', lost: 'neutral' };
export const projectTone = { active: 'sky', on_hold: 'amber', completed: 'moss', cancelled: 'neutral' };
export const quoteTone = { draft: 'neutral', sent: 'accent', accepted: 'moss', rejected: 'danger', superseded: 'neutral' };
export const stepTone = { pending: 'neutral', in_progress: 'sky', done: 'moss' };
export const approvalTone = { none: 'neutral', in_review: 'amber', approved: 'moss', changes_requested: 'danger' };
export const fabricTone = { needed: 'amber', ordered: 'sky', received: 'moss' };
export const sourceTone = { website: 'sky', walk_in: 'neutral', ads: 'accent', referral: 'moss' };
export const STAGES = ['design', 'fabric', 'cutting', 'stitching', 'branding', 'qc', 'delivery'];

export function PageHeader({ eyebrow, title, actions, children }) {
  return (
    <div className="rise mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
      <div>
        {eyebrow && <div className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-accent">{eyebrow}</div>}
        <h1 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">{title}</h1>
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ className, children, ...p }) {
  return <div className={cx('rounded-xl border border-line bg-card', className)} {...p}>{children}</div>;
}

export function Empty({ children }) {
  const { t } = useI18n();
  return <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-muted">{children || t('empty')}</div>;
}

export function Spinner() {
  return <div className="flex justify-center py-16 text-muted"><Loader2 className="size-6 animate-spin" /></div>;
}

export function ErrorText({ code }) {
  const { t } = useI18n();
  if (!code) return null;
  const msg = t(code);
  return <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{msg === code ? t('error') : msg}</p>;
}

export function Progress({ value }) {
  const pct = Math.round(Math.max(0, Math.min(1, value || 0)) * 100);
  return (
    <div className="flex items-center gap-3">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper-2">
        <div className="brand-gradient h-full rounded-full transition-all" style={{ width: `${pct}%` }} />
      </div>
      <span className="num w-10 text-end text-xs font-medium text-muted">{pct}%</span>
    </div>
  );
}

export function Avatar({ name = '?', client }) {
  const initials = name.split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className={cx('inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
      client ? 'bg-accent-soft text-accent' : 'bg-ink text-white')}>
      {initials}
    </span>
  );
}

// Hook: load data via an async fn, with reload. With live on (default) it reloads quietly when the
// server reports a change made elsewhere; turn it off for screens that copy the data into a form.
export function useLoad(fn, deps = [], { live = true } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => alive && setState((s) => (s.data && tick > 0 ? { ...s, loading: false } : { data: null, error, loading: false })),
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  useEffect(() => {
    if (!live) return undefined;
    let timer;
    const onLive = (e) => {
      if (e.detail?.name !== 'changed') return;
      clearTimeout(timer);
      timer = setTimeout(() => setTick((x) => x + 1), 400);
    };
    window.addEventListener('u247:live', onLive);
    return () => { clearTimeout(timer); window.removeEventListener('u247:live', onLive); };
  }, [live]);
  return { ...state, reload: () => setTick((x) => x + 1) };
}

export function CopyButton({ text }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? t('copied') : t('copy')}
    </Button>
  );
}

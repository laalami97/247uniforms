import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Handshake, Building2, FileText, Package, Factory, ShieldCheck, UserCog, LogOut, Languages, Menu, X,
  Library, Settings as SettingsIcon, Bell, CheckCheck, CalendarDays, Volume2, VolumeX, MonitorSmartphone,
} from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { api } from '../api.js';
import { cx, Avatar } from './ui.jsx';
import { Toaster, announce, setSound, soundOn, useLive, useLiveEvent } from './Live.jsx';

export function Logo({ light, className }) {
  const { t, lang } = useI18n();
  // Mark (icon) alone + wordmark set in site type: stays crisp at any size, no stretching.
  return (
    <span className={cx('ltr inline-flex items-center gap-2.5', className)}>
      <img
        src={light ? '/mark-light.png' : '/mark-dark.png'}
        alt=""
        className="h-9 w-auto shrink-0"
      />
      <span className={cx('whitespace-nowrap text-[15px] font-light leading-none tracking-[0.28em]', light ? 'text-white' : 'text-ink')}>
        <span className="font-semibold">24·7</span> {lang === 'ar' ? 'يونيفورمز' : 'UNIFORMS'}
      </span>
    </span>
  );
}

export function LangToggle({ className }) {
  const { lang, setLang, t } = useI18n();
  const { user } = useAuth() || {};
  const toggle = () => {
    const next = lang === 'ar' ? 'en' : 'ar';
    setLang(next);
    if (user) api('setLang', { lang: next }).catch(() => {});
  };
  return (
    <button onClick={toggle} className={cx('inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium', className)}>
      <Languages className="size-4" /> {t('language')}
    </button>
  );
}

// Human text for a notification row: "n_quote_accepted" with {number, name, total …} filled in.
function notificationText(n, t, money, dateTime) {
  const d = n.data || {};
  let text = t(`n_${n.kind}`);
  const fill = {
    number: d.number || n.number || '', name: d.name || '', note: d.note || '', qty: d.qty ?? '',
    total: d.total != null ? money(d.total, false, 2) : '', amount: d.amount != null ? money(d.amount, false, 2) : '',
    kind: d.kind ? t(`doc_${d.kind}`) : '', reason: d.reason ? t(`ret_${d.reason}`) : '',
    mkind: d.mkind ? t(`mk_${d.mkind}`) : '', when: d.when ? dateTime(d.when) : '',
  };
  for (const [k, v] of Object.entries(fill)) text = text.replaceAll(`{${k}}`, v);
  return text.replace(/\s*[:—]\s*$/, '');
}

const notificationPath = (n) => (n.project_id ? `/projects/${n.project_id}` : n.data?.meeting_id ? '/meetings' : null);

function NotificationBell({ dark }) {
  const { t, money, dateTime } = useI18n();
  const navigate = useNavigate();
  const [data, setData] = useState({ notifications: [], unread: 0 });
  const [open, setOpen] = useState(false);
  const [sound, setSoundState] = useState(soundOn());
  const [desktop, setDesktop] = useState(() => ('Notification' in window ? Notification.permission : 'denied'));
  const box = useRef(null);
  const seen = useRef(null); // highest notification id already shown
  const load = () => api('notifications.list').then((d) => {
    setData(d);
    const top = d.notifications[0]?.id || 0;
    if (seen.current !== null) {
      const fresh = d.notifications.filter((n) => n.id > seen.current && !n.read_at);
      if (fresh.length) {
        const n = fresh[0];
        const to = notificationPath(n);
        announce({
          title: fresh.length > 1 ? t('newNotifications').replace('{n}', fresh.length) : (n.project_name || t('newNotification')),
          body: notificationText(n, t, money, dateTime),
          onClick: to ? () => navigate(to) : undefined,
        });
      }
    }
    seen.current = Math.max(seen.current || 0, top);
  }).catch(() => {});
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 120000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLiveEvent((e) => { if (e.name === 'notify') load(); }, []);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const go = async (n) => {
    setOpen(false);
    if (!n.read_at) await api('notifications.read', { ids: [n.id] }).catch(() => {});
    load();
    const to = notificationPath(n);
    if (to) navigate(to);
  };
  const toggleSound = () => { setSound(!sound); setSoundState(!sound); };
  const askDesktop = () => Notification.requestPermission().then(setDesktop).catch(() => {});
  const readAll = async () => { await api('notifications.read', {}).catch(() => {}); load(); };

  return (
    <div ref={box} className="relative">
      <button onClick={() => { setOpen(!open); if (!open) load(); }} aria-label={t('notifications')}
        className={cx('relative rounded-md p-2', dark ? 'text-white/70 hover:bg-white/10 hover:text-white' : 'hover:bg-paper-2')}>
        <Bell className="size-5" />
        {data.unread > 0 && (
          <span className="num absolute -top-0.5 -end-0.5 flex min-w-4.5 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-white">
            {data.unread > 99 ? '99+' : data.unread}
          </span>
        )}
      </button>
      {open && (
        <div className={cx('z-50 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-card text-ink shadow-xl',
          dark ? 'fixed start-4 top-20' : 'absolute end-0 mt-2')}>
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="font-display text-sm font-bold">{t('notifications')}</span>
            <span className="flex items-center gap-1">
              <button onClick={toggleSound} title={sound ? t('soundOff') : t('soundOn')} aria-label={sound ? t('soundOff') : t('soundOn')}
                className="rounded-md p-1.5 text-muted hover:bg-paper-2 hover:text-ink">
                {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
              </button>
              {data.unread > 0 && (
                <button onClick={readAll} className="flex items-center gap-1 text-xs font-medium text-brand hover:underline"><CheckCheck className="size-3.5" />{t('markAllRead')}</button>
              )}
            </span>
          </div>
          {desktop === 'default' && (
            <button onClick={askDesktop} className="flex w-full items-center gap-2 border-b border-line bg-sky-soft/40 px-4 py-2 text-start text-xs font-medium text-sky hover:bg-sky-soft">
              <MonitorSmartphone className="size-4" />{t('enableDesktopAlerts')}
            </button>
          )}
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto">
            {data.notifications.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">{t('noNotifications')}</li>}
            {data.notifications.map((n) => (
              <li key={n.id}>
                <button onClick={() => go(n)} className={cx('flex w-full gap-3 px-4 py-3 text-start text-sm hover:bg-paper-2/60', !n.read_at && 'bg-sky-soft/40')}>
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-accent')} />
                  <span className="min-w-0 flex-1">
                    <span className="block">{notificationText(n, t, money, dateTime)}</span>
                    <span className="mt-0.5 block text-xs text-muted">
                      {n.project_name && <>{n.project_name} · </>}{dateTime(n.created_at)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Portal customers hear about changes to their company's orders made by our team.
function PortalAlerts() {
  const { t } = useI18n();
  useLiveEvent((e) => {
    if (e.name === 'changed' && !e.mine && e.channel?.startsWith('company:')) announce({ title: t('liveUpdatedTitle'), body: t('liveUpdatedBody') });
  }, [t]);
  return null;
}

export default function Shell({ portal, children }) {
  const { user, signOut, isOffice, canCrm, canSell, isAdmin, canMeet } = useAuth();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useLive(() => api('live.realtime'), user?.id);

  const role = user.role;
  const nav = portal
    ? [
      { to: '/portal', icon: Package, label: t('myProjects'), end: true },
      { to: '/portal/meetings', icon: CalendarDays, label: t('meetings') },
      { to: '/portal/account', icon: UserCog, label: t('account') },
    ]
    : [
      isOffice && { to: '/dashboard', icon: LayoutDashboard, label: t('dashboard') },
      canCrm && { to: '/deals', icon: Handshake, label: t('deals') },
      isOffice && { to: '/companies', icon: Building2, label: t('companies') },
      { to: '/projects', icon: Package, label: t('projects') },
      { to: '/meetings', icon: CalendarDays, label: canMeet ? t('meetings') : t('myMeetings') },
      { to: '/production', icon: Factory, label: t('production') },
      { to: '/catalog', icon: Library, label: t('catalog') },
      canSell && { to: '/quotes', icon: FileText, label: t('oldQuotes') },
      { to: '/team', icon: ShieldCheck, label: t('team') },
      isAdmin && { to: '/settings', icon: SettingsIcon, label: t('settings') },
      { to: '/account', icon: UserCog, label: t('account') },
    ].filter(Boolean);

  const sidebar = (
    <div className="relative flex h-full flex-col overflow-hidden bg-ink text-white">
      <div aria-hidden className="brand-gradient pointer-events-none absolute -bottom-32 -start-32 size-72 rounded-full opacity-25 blur-3xl" />
      <div className="px-5 pt-6 pb-8">
        <div className="flex items-start justify-between gap-2">
          <Logo light />
          {!portal && <span className="hidden lg:block"><NotificationBell dark /></span>}
        </div>
        <div className="mt-4 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/45">
          {portal ? (user.company_name || t('clientPortal')) : t(`role_${role}`)}
        </div>
      </div>
      <nav className="relative flex-1 space-y-0.5 px-3">
        {nav.map(({ to, icon: Icon, label, end }) => (
          <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
            className={({ isActive }) => cx(
              'group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
              isActive || (end && /^\/portal\/(projects|quotes)/.test(loc.pathname))
                ? 'bg-white text-ink shadow-sm'
                : 'text-white/70 hover:bg-white/8 hover:text-white',
            )}>
            <Icon className="size-[18px]" strokeWidth={1.8} />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="relative border-t border-white/10 p-3">
        <LangToggle className="w-full text-white/70 hover:bg-white/8 hover:text-white" />
        <div className="mt-2 flex items-center gap-3 rounded-lg px-2 py-2">
          <Avatar name={user.name} client={portal} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{user.name}</div>
            <div className="truncate text-xs text-white/50">{user.email}</div>
          </div>
          <button onClick={signOut} title={t('logout')} aria-label={t('logout')}
            className="rounded-md p-1.5 text-white/60 hover:bg-white/10 hover:text-white">
            <LogOut className="size-4 rtl:-scale-x-100" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:ps-64">
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 lg:block">{sidebar}</aside>

      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-paper/90 px-4 py-3 backdrop-blur lg:hidden">
        <Logo className="h-7" />
        <div className="flex items-center gap-1">
          {!portal && <NotificationBell />}
          <button onClick={() => setOpen(true)} className="rounded-md p-2 hover:bg-paper-2" aria-label="Menu"><Menu className="size-5" /></button>
        </div>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-ink/40" />
          <div className="absolute inset-y-0 start-0 w-72" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setOpen(false)} className="absolute end-3 top-5 z-10 rounded-md p-1 text-white/70" aria-label={t('close')}><X className="size-5" /></button>
            {sidebar}
          </div>
        </div>
      )}

      <Toaster />
      {portal && <PortalAlerts />}
      <main className="no-print-pad mx-auto max-w-[1400px] px-4 py-8 md:px-8 lg:py-10">{children}</main>
    </div>
  );
}

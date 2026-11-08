import { useEffect, useState } from 'react';
import { Building2, CalendarDays, CalendarPlus, Clock, MapPin, Ruler, Video, X } from 'lucide-react';
import { useI18n } from '../i18n.jsx';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Spinner, Textarea, cx } from './ui.jsx';

export const MEETING_KINDS = ['office', 'online', 'measure'];
export const meetingIcon = { office: Building2, online: Video, measure: Ruler };
export const meetingTone = { requested: 'amber', confirmed: 'sky', done: 'moss', cancelled: 'neutral' };
export const TZ = 'Asia/Dubai';

// Times are always shown in the showroom's time zone so customers abroad book the right hour.
export function useMeetingFormat() {
  const { lang } = useI18n();
  const locale = lang === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB';
  const fmt = (opts) => (d) => new Intl.DateTimeFormat(locale, { timeZone: TZ, ...opts }).format(new Date(d));
  return {
    day: fmt({ weekday: 'long', day: 'numeric', month: 'long' }),
    dayShort: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
    time: fmt({ hour: '2-digit', minute: '2-digit' }),
    full: fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
  };
}

export const dubaiDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));

// Pick a day, then a free time. `load()` resolves to { days: [{ date, slots: [iso] }], minutes }.
export function SlotPicker({ load, value, onChange, deps = [] }) {
  const { t } = useI18n();
  const f = useMeetingFormat();
  const [state, setState] = useState({ loading: true, days: [] });
  const [day, setDay] = useState(null);
  useEffect(() => {
    let alive = true;
    setState({ loading: true, days: [] });
    load().then((r) => {
      if (!alive) return;
      const days = (r.days || []).filter((d) => d.slots.length);
      setState({ loading: false, days });
      setDay((cur) => (days.some((d) => d.date === cur) ? cur : days[0]?.date || null));
    }).catch((e) => alive && setState({ loading: false, days: [], error: e.code }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  if (state.loading) return <div className="py-6"><Spinner /></div>;
  if (state.error) return <ErrorText code={state.error} />;
  if (!state.days.length) return <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm text-muted">{t('noSlots')}</p>;
  const slots = state.days.find((d) => d.date === day)?.slots || [];
  return (
    <div className="space-y-3">
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {state.days.map((d) => (
          <button type="button" key={d.date} onClick={() => setDay(d.date)}
            className={cx('shrink-0 rounded-lg border px-3 py-2 text-start text-sm transition-colors',
              d.date === day ? 'border-ink bg-ink text-white' : 'border-line bg-card hover:bg-paper-2')}>
            <span className="block font-semibold">{f.dayShort(`${d.date}T12:00:00+04:00`)}</span>
            <span className={cx('block text-xs', d.date === day ? 'text-white/70' : 'text-muted')}>{t('slotsFree').replace('{n}', d.slots.length)}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {slots.map((s) => (
          <button type="button" key={s} onClick={() => onChange(s)}
            className={cx('num ltr rounded-lg border py-2 text-sm font-medium transition-colors',
              value === s ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:border-peri')}>
            {f.time(s)}
          </button>
        ))}
      </div>
    </div>
  );
}

// Customer-side booking form: kind, slot, contact and (for a measurement visit) the address.
export function BookModal({ open, onClose, booking, loadSlots, onBook, defaults = {} }) {
  const { t } = useI18n();
  const f = useMeetingFormat();
  const kinds = (booking?.kinds || MEETING_KINDS);
  const blank = { kind: kinds[0], starts_at: null, contact_name: '', contact_phone: '', location: '', people: '', notes: '' };
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (open) { setForm({ ...blank, ...defaults }); setError(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (!form.starts_at) { setError('pick_slot'); return; }
    setBusy(true); setError(null);
    try {
      await onBook({ ...form, people: form.people || null });
      onClose(true);
    } catch (err) {
      setError(err.code);
      if (err.code === 'slot_unavailable') setForm((x) => ({ ...x, starts_at: null }));
    } finally { setBusy(false); }
  }

  return (
    <Modal open={open} onClose={() => onClose(false)} title={t('bookMeeting')} width="max-w-2xl">
      <form onSubmit={submit} className="space-y-5">
        <div>
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">{t('meetingKind')}</span>
          <div className="grid gap-2 sm:grid-cols-3">
            {kinds.map((k) => {
              const Icon = meetingIcon[k];
              return (
                <button type="button" key={k} onClick={() => setForm({ ...form, kind: k, starts_at: null })}
                  className={cx('rounded-xl border p-3 text-start transition-colors',
                    form.kind === k ? 'border-brand bg-brand/5 ring-2 ring-brand/20' : 'border-line bg-card hover:bg-paper-2')}>
                  <Icon className={cx('size-5', form.kind === k ? 'text-brand' : 'text-muted')} />
                  <span className="mt-1.5 block text-sm font-semibold">{t(`mk_${k}`)}</span>
                  <span className="block text-xs text-muted">{t(`mk_${k}_hint`)}</span>
                </button>
              );
            })}
          </div>
          {form.kind === 'office' && booking?.address && (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-2"><MapPin className="size-4 text-muted" />{booking.address}</p>
          )}
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">{t('pickTime')}</span>
          <SlotPicker load={() => loadSlots(form.kind)} deps={[form.kind, open]} value={form.starts_at}
            onChange={(s) => setForm({ ...form, starts_at: s })} />
          {form.starts_at && <p className="mt-2 text-sm font-medium text-brand">{f.full(form.starts_at)}</p>}
        </div>

        {form.kind === 'measure' && (
          <Field label={t('measureAddress')} hint={t('measureAddressHint')}>
            <Textarea required value={form.location} onChange={set('location')} className="min-h-16" />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('contactName')}><Input required value={form.contact_name} onChange={set('contact_name')} /></Field>
          <Field label={t('phone')}><Input required dir="ltr" type="tel" value={form.contact_phone} onChange={set('contact_phone')} /></Field>
          {form.kind === 'measure' && (
            <Field label={t('peopleToMeasure')}><Input type="number" min="0" dir="ltr" value={form.people} onChange={set('people')} /></Field>
          )}
        </div>
        <Field label={t('notes')}><Textarea value={form.notes} onChange={set('notes')} className="min-h-16" /></Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onClose(false)}>{t('cancel')}</Button>
          <Button type="submit" variant="brand" loading={busy}><CalendarPlus className="size-4" />{t('requestBooking')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function MeetingLine({ m, children, showCompany }) {
  const { t } = useI18n();
  const f = useMeetingFormat();
  const Icon = meetingIcon[m.kind] || CalendarDays;
  return (
    <div className="flex flex-wrap items-start gap-3">
      <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-xl',
        m.status === 'cancelled' ? 'bg-paper-2 text-muted' : 'bg-sky-soft text-sky')}><Icon className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cx('font-semibold', m.status === 'cancelled' && 'text-muted line-through')}>{t(`mk_${m.kind}`)}</span>
          <Badge tone={meetingTone[m.status]}>{t(`mst_${m.status}`)}</Badge>
          {showCompany && <span className="text-sm text-ink-2">{m.company_name}</span>}
          {m.project_number && <span className="num ltr text-xs text-muted">{m.project_number}</span>}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-sm text-ink-2">
          <span className="flex items-center gap-1"><Clock className="size-3.5 text-muted" />{f.full(m.starts_at)}</span>
          {m.location && <span className="flex items-center gap-1"><MapPin className="size-3.5 text-muted" />{m.location}</span>}
          {m.assigned_name && <span className="text-muted">{t('withPerson')}: {m.assigned_name}</span>}
        </div>
        {m.cancel_reason && m.status === 'cancelled' && <div className="mt-0.5 text-xs text-muted">{t('reason')}: {m.cancel_reason}</div>}
      </div>
      {children}
    </div>
  );
}

// The customer's own bookings with "book" and "cancel" — used on the order link and in the portal.
export function CustomerMeetings({ data, loadSlots, onBook, onCancel, reload, defaults }) {
  const { t } = useI18n();
  const [booking, setBooking] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const now = Date.now();
  const upcoming = data.meetings.filter((m) => ['requested', 'confirmed'].includes(m.status) && new Date(m.starts_at).getTime() > now - 3600000)
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const past = data.meetings.filter((m) => !upcoming.includes(m));
  const kinds = data.booking?.kinds || [];

  async function cancel(m) {
    const reason = prompt(t('cancelMeetingPrompt'));
    if (reason === null) return;
    setBusy(m.id); setError(null);
    try { await onCancel(m.id, reason); reload(); } catch (e) { setError(e.code); } finally { setBusy(null); }
  }

  return (
    <>
      <Card className="rise brand-gradient relative overflow-hidden p-6 text-white">
        <div className="relative flex flex-wrap items-center gap-4">
          <CalendarDays className="size-9 shrink-0 opacity-90" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-bold">{t('bookTitle')}</h2>
            <p className="text-sm text-white/80">{t('bookHint')}</p>
          </div>
          {kinds.length > 0 && (
            <Button variant="outline" className="border-white/40 bg-white text-ink hover:bg-white/90" onClick={() => setBooking(true)}>
              <CalendarPlus className="size-4" />{t('bookMeeting')}
            </Button>
          )}
        </div>
      </Card>
      <ErrorText code={error} />
      <section className="rise-2 space-y-3">
        <h2 className="font-display text-lg font-bold">{t('upcomingMeetings')}</h2>
        {upcoming.length === 0 && <p className="text-sm text-muted">{t('noMeetings')}</p>}
        {upcoming.map((m) => (
          <Card key={m.id} className="p-4">
            <MeetingLine m={m}>
              <Button size="sm" variant="danger" loading={busy === m.id} onClick={() => cancel(m)}><X className="size-4" />{t('cancelBooking')}</Button>
            </MeetingLine>
            {m.status === 'requested' && <p className="mt-2 text-xs text-muted">{t('awaitingConfirmation')}</p>}
          </Card>
        ))}
      </section>
      {past.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-ink-2">{t('pastMeetings')}</h2>
          {past.map((m) => <Card key={m.id} className="p-4 opacity-80"><MeetingLine m={m} /></Card>)}
        </section>
      )}
      <BookModal open={booking} booking={data.booking} loadSlots={loadSlots} onBook={onBook} defaults={defaults}
        onClose={(done) => { setBooking(false); if (done) reload(); }} />
    </>
  );
}

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Button, Card, ErrorText, Field, Input, PageHeader, Spinner, Textarea, cx, useLoad } from '../components/ui.jsx';
import { MEETING_KINDS } from '../components/Booking.jsx';

// Admin: terms & conditions the customer signs with the order details (both languages).
export default function Settings() {
  const { t } = useI18n();
  const { data, loading, error } = useLoad(() => api('settings.get'), [], { live: false });
  const [f, setF] = useState({ terms_en: '', terms_ar: '', booking: null });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(null);
  useEffect(() => {
    if (data) setF({ terms_en: data.terms_en || '', terms_ar: data.terms_ar || '', booking: { ...data.booking, blocked: (data.booking?.blocked || []).join('\n') } });
  }, [data]);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorText code={error.code} />;

  async function save(e) {
    e.preventDefault();
    setBusy(true); setSaveError(null); setSaved(false);
    const booking = { ...f.booking, blocked: f.booking.blocked.split(/[\s,]+/).filter(Boolean) };
    try { await api('settings.save', { ...f, booking }); setSaved(true); }
    catch (err) { setSaveError(err.code); } finally { setBusy(false); }
  }
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setSaved(false); };
  const setB = (patch) => { setF({ ...f, booking: { ...f.booking, ...patch } }); setSaved(false); };

  return (
    <form onSubmit={save} className="space-y-6">
      <PageHeader eyebrow={t('settings')} title={t('termsTitle')}
        actions={<Button type="submit" variant="brand" loading={busy}><Check className="size-4" />{t('save')}</Button>}>
        {t('termsHint')}
      </PageHeader>
      {saved && <p className="text-sm font-medium text-moss">{t('saved')}</p>}
      <ErrorText code={saveError} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <Field label={t('termsArabic')}><Textarea dir="rtl" lang="ar" value={f.terms_ar} onChange={set('terms_ar')} className="min-h-[28rem] leading-relaxed" /></Field>
        </Card>
        <Card className="p-5">
          <Field label={t('termsEnglish')}><Textarea dir="ltr" lang="en" value={f.terms_en} onChange={set('terms_en')} className="min-h-[28rem] leading-relaxed" /></Field>
        </Card>
      </div>
      {f.booking && <BookingSettings b={f.booking} setB={setB} />}
    </form>
  );
}

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function BookingSettings({ b, setB }) {
  const { t, lang } = useI18n();
  const dayName = (d) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', { weekday: 'short' }).format(new Date(Date.UTC(2024, 0, 7 + d)));
  const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const num = (k) => (e) => setB({ [k]: e.target.value === '' ? '' : Number(e.target.value) });
  const chip = (on) => cx('rounded-full px-3 py-1.5 text-sm font-medium transition-colors', on ? 'bg-ink text-white' : 'bg-paper-2 text-ink-2 hover:bg-line');
  return (
    <Card className="space-y-5 p-5">
      <div>
        <h2 className="font-display text-lg font-bold">{t('bookingSettings')}</h2>
        <p className="text-sm text-muted">{t('bookingSettingsHint')}</p>
      </div>
      <div>
        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">{t('bookingKinds')}</span>
        <div className="flex flex-wrap gap-2">
          {MEETING_KINDS.map((k) => <button type="button" key={k} className={chip(b.kinds.includes(k))} onClick={() => setB({ kinds: toggle(b.kinds, k) })}>{t(`mk_${k}`)}</button>)}
        </div>
      </div>
      <div>
        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">{t('workingDays')}</span>
        <div className="flex flex-wrap gap-2">
          {DAY_ORDER.map((d) => <button type="button" key={d} className={chip(b.days.includes(d))} onClick={() => setB({ days: toggle(b.days, d) })}>{dayName(d)}</button>)}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('openFrom')}><Input type="time" dir="ltr" value={b.start} onChange={(e) => setB({ start: e.target.value })} /></Field>
        <Field label={t('openUntil')}><Input type="time" dir="ltr" value={b.end} onChange={(e) => setB({ end: e.target.value })} /></Field>
        <Field label={t('meetingMinutes')}><Input type="number" min="15" max="240" step="15" dir="ltr" value={b.minutes} onChange={num('minutes')} /></Field>
        <Field label={t('measureMinutes')}><Input type="number" min="15" max="480" step="15" dir="ltr" value={b.measureMinutes} onChange={num('measureMinutes')} /></Field>
        <Field label={t('bookingCapacity')} hint={t('bookingCapacityHint')}><Input type="number" min="1" max="20" dir="ltr" value={b.capacity} onChange={num('capacity')} /></Field>
        <Field label={t('leadHours')} hint={t('leadHoursHint')}><Input type="number" min="0" max="720" dir="ltr" value={b.leadHours} onChange={num('leadHours')} /></Field>
        <Field label={t('horizonDays')} hint={t('horizonDaysHint')}><Input type="number" min="1" max="120" dir="ltr" value={b.horizonDays} onChange={num('horizonDays')} /></Field>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Field label={t('officeAddress')} hint={t('officeAddressHint')}><Textarea value={b.address} onChange={(e) => setB({ address: e.target.value })} className="min-h-20" /></Field>
        <Field label={t('blockedDates')} hint={t('blockedDatesHint')}><Textarea dir="ltr" value={b.blocked} onChange={(e) => setB({ blocked: e.target.value })} className="min-h-20 font-mono" placeholder="2026-12-02" /></Field>
      </div>
    </Card>
  );
}

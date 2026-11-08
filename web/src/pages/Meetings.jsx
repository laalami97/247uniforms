import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, CalendarPlus, Check, CheckCheck, Pencil, Phone, Users, X } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import {
  Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, cx, useLoad,
} from '../components/ui.jsx';
import { MEETING_KINDS, MeetingLine, SlotPicker, dubaiDate, useMeetingFormat } from '../components/Booking.jsx';

// <input type="datetime-local"> works in the browser's zone; meetings are planned in Dubai time (UTC+4, no DST).
const DUBAI_MS = 4 * 3600000;
const toInput = (iso) => (iso ? new Date(new Date(iso).getTime() + DUBAI_MS).toISOString().slice(0, 16) : '');
const fromInput = (v) => (v ? new Date(`${v}:00+04:00`).toISOString() : null);
const startOfToday = () => new Date(`${dubaiDate(new Date())}T00:00:00+04:00`).toISOString();

const FILTERS = ['upcoming', 'requested', 'past', 'all'];

export default function Meetings() {
  const { t } = useI18n();
  const { canMeet, isOffice } = useAuth();
  const f = useMeetingFormat();
  const [filter, setFilter] = useState('upcoming');
  const query = {
    upcoming: { from: startOfToday() },
    requested: { status: 'requested' },
    past: { to: new Date().toISOString() },
    all: {},
  }[filter];
  const { data, loading, error, reload } = useLoad(() => api('meetings.list', query), [filter]);
  const team = useLoad(() => (canMeet ? api('users.list').then((r) => r.users.filter((u) => u.role !== 'client')) : Promise.resolve([])), [canMeet], { live: false });
  const [editing, setEditing] = useState(null); // {} = new, meeting = edit
  const [busy, setBusy] = useState(null);
  const [actionError, setActionError] = useState(null);

  const groups = useMemo(() => {
    const list = [...(data?.meetings || [])];
    if (filter === 'past') list.reverse();
    const out = [];
    for (const m of list) {
      const day = dubaiDate(m.starts_at);
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1).items.push(m);
    }
    return out;
  }, [data, filter]);

  async function update(m, patch) {
    setBusy(m.id); setActionError(null);
    try { await api('meetings.update', { id: m.id, ...patch }); reload(); } catch (e) { setActionError(e.code); } finally { setBusy(null); }
  }
  function cancel(m) {
    const reason = prompt(t('cancelMeetingPrompt'));
    if (reason !== null) update(m, { status: 'cancelled', cancel_reason: reason });
  }

  const requested = data?.meetings.filter((m) => m.status === 'requested').length || 0;
  return (
    <>
      <PageHeader eyebrow={t('workspace')} title={canMeet ? t('meetings') : t('myMeetings')}
        actions={canMeet && <Button variant="brand" onClick={() => setEditing({})}><CalendarPlus className="size-4" />{t('newMeeting')}</Button>}>
        {t('meetingsHint')}
      </PageHeader>

      <div className="mb-5 flex flex-wrap gap-1.5">
        {FILTERS.map((k) => (
          <button key={k} onClick={() => setFilter(k)}
            className={cx('rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
              filter === k ? 'bg-ink text-white' : 'bg-card text-ink-2 ring-1 ring-line hover:bg-paper-2')}>
            {t(`mf_${k}`)}
            {k === 'upcoming' && filter === 'upcoming' && requested > 0 && (
              <span className="num ms-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">{requested}</span>
            )}
          </button>
        ))}
      </div>
      <ErrorText code={actionError} />

      {loading && !data ? <Spinner /> : error ? <ErrorText code={error.code} /> : groups.length === 0 ? <Empty>{t('noMeetings')}</Empty> : (
        <div className="space-y-7">
          {groups.map((g) => (
            <section key={g.day} className="rise">
              <h2 className="mb-2.5 flex items-center gap-2 font-display text-base font-bold">
                {f.day(`${g.day}T12:00:00+04:00`)}
                {g.day === dubaiDate(new Date()) && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">{t('today')}</span>}
              </h2>
              <Card className="divide-y divide-line">
                {g.items.map((m) => (
                  <div key={m.id} className={cx('p-4', m.status === 'requested' && 'bg-amber-soft/30')}>
                    <MeetingLine m={m}>
                      {canMeet && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {m.status === 'requested' && (
                            <Button size="sm" variant="brand" loading={busy === m.id} onClick={() => update(m, { status: 'confirmed' })}><Check className="size-4" />{t('confirmMeeting')}</Button>
                          )}
                          {m.status === 'confirmed' && new Date(m.starts_at) < new Date() && (
                            <Button size="sm" variant="outline" loading={busy === m.id} onClick={() => update(m, { status: 'done' })}><CheckCheck className="size-4" />{t('markDone')}</Button>
                          )}
                          {['requested', 'confirmed'].includes(m.status) && (
                            <>
                              <Button size="icon" variant="ghost" title={t('editMeeting')} aria-label={t('editMeeting')} onClick={() => setEditing(m)}><Pencil className="size-4" /></Button>
                              <Button size="icon" variant="danger" title={t('cancelBooking')} aria-label={t('cancelBooking')} onClick={() => cancel(m)}><X className="size-4" /></Button>
                            </>
                          )}
                        </div>
                      )}
                    </MeetingLine>
                    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 ps-[52px] text-sm text-ink-2">
                      {isOffice
                        ? <Link to={`/companies/${m.company_id}`} className="font-medium hover:underline">{m.company_name}</Link>
                        : <span className="font-medium">{m.company_name}</span>}
                      {m.project_id && <Link to={`/projects/${m.project_id}`} className="hover:underline">{m.project_name}</Link>}
                      {(m.contact_name || m.contact_phone) && (
                        <span className="flex items-center gap-1"><Phone className="size-3.5 text-muted" />{m.contact_name}
                          {m.contact_phone && <a href={`tel:${m.contact_phone}`} className="ltr num text-brand hover:underline">{m.contact_phone}</a>}
                        </span>
                      )}
                      {m.people != null && <span className="flex items-center gap-1"><Users className="size-3.5 text-muted" />{m.people}</span>}
                      <span className="text-xs text-muted">{t(`via_${m.via}`)}{m.booked_by_name ? ` · ${m.booked_by_name}` : ''}</span>
                    </div>
                    {m.notes && <p className="mt-1.5 ps-[52px] text-sm whitespace-pre-line text-ink-2">{m.notes}</p>}
                    {m.staff_note && <p className="mt-1.5 ms-[52px] rounded-md bg-paper-2 px-2.5 py-1.5 text-xs text-ink-2">{t('staffNote')}: {m.staff_note}</p>}
                    {canMeet && ['requested', 'confirmed'].includes(m.status) && (
                      <div className="mt-2 ps-[52px]">
                        <Select className="h-8 w-auto py-0 text-xs" value={m.assigned_to || ''} disabled={busy === m.id}
                          onChange={(e) => update(m, { assigned_to: e.target.value || null })} aria-label={t('assignedTo')}>
                          <option value="">{t('unassigned')}</option>
                          {(team.data || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </Select>
                      </div>
                    )}
                  </div>
                ))}
              </Card>
            </section>
          ))}
        </div>
      )}

      <MeetingModal meeting={editing} team={team.data || []} onClose={(done) => { setEditing(null); if (done) reload(); }} />
    </>
  );
}

// Staff create / edit. Staff may book any time (also outside opening hours); free slots are offered as a shortcut.
export function MeetingModal({ meeting, team, onClose, preset = {} }) {
  const { t } = useI18n();
  const isNew = meeting && !meeting.id;
  const [form, setForm] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [orders, setOrders] = useState([]);
  const [showSlots, setShowSlots] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!meeting) return;
    setError(null); setShowSlots(false);
    setForm(isNew
      ? { company_id: '', project_id: '', kind: 'office', at: '', minutes: '', assigned_to: '', location: '', contact_name: '', contact_phone: '', people: '', notes: '', staff_note: '', ...preset }
      : {
        kind: meeting.kind, at: toInput(meeting.starts_at), minutes: meeting.minutes, location: meeting.location || '',
        contact_name: meeting.contact_name || '', contact_phone: meeting.contact_phone || '', people: meeting.people ?? '',
        notes: meeting.notes || '', staff_note: meeting.staff_note || '', assigned_to: meeting.assigned_to || '',
      });
    if (isNew && !preset.company_id) api('companies.options').then((r) => setCompanies(r.companies)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting]);
  useEffect(() => {
    if (!isNew || !form?.company_id) { setOrders([]); return; }
    api('projects.list', { company_id: form.company_id }).then((r) => setOrders(r.projects)).catch(() => setOrders([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, form?.company_id]);

  if (!meeting || !form) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    const body = {
      kind: form.kind, starts_at: fromInput(form.at), minutes: form.minutes || null, assigned_to: form.assigned_to || null,
      location: form.location, contact_name: form.contact_name, contact_phone: form.contact_phone,
      people: form.people === '' ? null : form.people, notes: form.notes, staff_note: form.staff_note,
    };
    try {
      if (isNew) await api('meetings.create', { ...body, company_id: form.company_id, project_id: form.project_id || null });
      else await api('meetings.update', { id: meeting.id, ...body, minutes: form.minutes || meeting.minutes });
      onClose(true);
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={() => onClose(false)} title={isNew ? t('newMeeting') : t('editMeeting')} width="max-w-2xl">
      <form onSubmit={submit} className="space-y-4">
        {isNew && !preset.company_id && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('company')}>
              <Select required value={form.company_id} onChange={(e) => setForm({ ...form, company_id: e.target.value, project_id: '' })}>
                <option value="">—</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label={t('orderOptional')}>
              <Select value={form.project_id} onChange={set('project_id')} disabled={!orders.length}>
                <option value="">—</option>
                {orders.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.name}</option>)}
              </Select>
            </Field>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('meetingKind')}>
            <Select value={form.kind} onChange={set('kind')}>
              {MEETING_KINDS.map((k) => <option key={k} value={k}>{t(`mk_${k}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('dateTimeDubai')}>
            <Input required type="datetime-local" dir="ltr" value={form.at} onChange={set('at')} />
          </Field>
          <Field label={t('durationMinutes')}>
            <Input type="number" min="15" max="600" step="15" dir="ltr" value={form.minutes} onChange={set('minutes')} placeholder={t('auto')} />
          </Field>
        </div>
        <div>
          <button type="button" onClick={() => setShowSlots(!showSlots)} className="flex items-center gap-1.5 text-sm font-medium text-brand hover:underline">
            <CalendarClock className="size-4" />{showSlots ? t('hideFreeSlots') : t('showFreeSlots')}
          </button>
          {showSlots && (
            <div className="mt-3 rounded-lg border border-line p-3">
              <SlotPicker load={() => api('meetings.slots', { kind: form.kind, exclude_id: meeting.id })} deps={[form.kind]}
                value={fromInput(form.at)} onChange={(s) => setForm({ ...form, at: toInput(s) })} />
            </div>
          )}
        </div>
        {(form.kind === 'measure' || form.location) && (
          <Field label={t('measureAddress')}><Textarea required={form.kind === 'measure'} value={form.location} onChange={set('location')} className="min-h-16" /></Field>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('contactName')}><Input value={form.contact_name} onChange={set('contact_name')} /></Field>
          <Field label={t('phone')}><Input type="tel" dir="ltr" value={form.contact_phone} onChange={set('contact_phone')} /></Field>
          <Field label={t('peopleToMeasure')}><Input type="number" min="0" dir="ltr" value={form.people} onChange={set('people')} /></Field>
        </div>
        <Field label={t('assignedTo')}>
          <Select value={form.assigned_to} onChange={set('assigned_to')}>
            <option value="">{t('unassigned')}</option>
            {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
        <Field label={t('customerNotes')}><Textarea value={form.notes} onChange={set('notes')} className="min-h-16" /></Field>
        <Field label={t('staffNote')} hint={t('staffNoteHint')}><Textarea value={form.staff_note} onChange={set('staff_note')} className="min-h-16" /></Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onClose(false)}>{t('cancel')}</Button>
          <Button type="submit" variant="brand" loading={busy}><Check className="size-4" />{t('save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// Compact list for a company or order page, with "new meeting" preset to that record.
export function RecordMeetings({ companyId, projectId, className }) {
  const { t } = useI18n();
  const { canMeet } = useAuth();
  const { data, reload } = useLoad(() => api('meetings.list', { company_id: companyId, project_id: projectId }), [companyId, projectId]);
  const team = useLoad(() => (canMeet ? api('users.list').then((r) => r.users.filter((u) => u.role !== 'client')) : Promise.resolve([])), [canMeet], { live: false });
  const [editing, setEditing] = useState(null);
  const now = Date.now();
  const list = (data?.meetings || []).filter((m) => m.status !== 'cancelled');
  const upcoming = list.filter((m) => new Date(m.starts_at).getTime() > now - 3600000);
  const shown = [...upcoming, ...list.filter((m) => !upcoming.includes(m)).reverse()].slice(0, 5);
  return (
    <Card className={cx('h-fit p-5', className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-display text-base font-bold">{t('meetings')}</h3>
        {canMeet && (
          <Button size="sm" variant="outline" onClick={() => setEditing({})}><CalendarPlus className="size-4" />{t('newMeeting')}</Button>
        )}
      </div>
      {shown.length === 0 ? <p className="text-sm text-muted">{t('noMeetings')}</p> : (
        <ul className="space-y-3">
          {shown.map((m) => <li key={m.id}><Link to="/meetings" className="block hover:opacity-80"><MeetingLine m={m} /></Link></li>)}
        </ul>
      )}
      <MeetingModal meeting={editing} team={team.data || []} preset={{ company_id: companyId, project_id: projectId || '' }}
        onClose={(done) => { setEditing(null); if (done) reload(); }} />
    </Card>
  );
}

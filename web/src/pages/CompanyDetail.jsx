import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Phone, Mail as MailIcon, MapPin, Pencil, Plus, StickyNote, PhoneCall, Mail, Users2, Trash2, UserPlus, KeyRound, Receipt, BadgeCheck, Package,
} from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import {
  Avatar, Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Progress, Spinner, Textarea,
  projectTone, quoteTone, stageTone, useLoad, cx,
} from '../components/ui.jsx';
import { CompanyForm, SourceBadge } from './Companies.jsx';
import { DealForm, startOrder } from './Deals.jsx';
import { CredentialsModal, InviteModal } from '../components/Invite.jsx';
import { RecordMeetings } from './Meetings.jsx';

const activityIcon = { note: StickyNote, call: PhoneCall, email: Mail, meeting: Users2 };

function Section({ title, action, children, className }) {
  return (
    <Card className={cx('rise p-5', className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

function ContactForm({ contact, open, companyId, onClose, onSaved }) {
  const { t } = useI18n();
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  if (open && !form) setForm({ company_id: companyId, ...contact });
  if (!open && form) setForm(null);
  if (!open || !form) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    try { await api('contacts.save', form); onSaved(); onClose(); } catch (err) { setError(err.code); }
  }
  async function remove() {
    if (!confirm(t('confirmDelete'))) return;
    await api('contacts.delete', { id: contact.id }); onSaved(); onClose();
  }

  return (
    <Modal open title={contact?.id ? contact.name : t('newContact')} onClose={onClose}>
      <form onSubmit={save} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t('name')}><Input required autoFocus value={form.name || ''} onChange={set('name')} /></Field>
        <Field label={t('jobTitle')}><Input value={form.title || ''} onChange={set('title')} /></Field>
        <Field label={t('email')}><Input type="email" value={form.email || ''} onChange={set('email')} className="ltr text-start" /></Field>
        <Field label={t('phone')}><Input value={form.phone || ''} onChange={set('phone')} className="ltr text-start" /></Field>
        <Field label={t('notes')} className="sm:col-span-2"><Textarea value={form.notes || ''} onChange={set('notes')} className="min-h-16" /></Field>
        <div className="sm:col-span-2"><ErrorText code={error} /></div>
        <div className="flex items-center justify-between sm:col-span-2">
          {contact?.id ? <Button type="button" variant="danger" onClick={remove}>{t('delete')}</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit">{t('save')}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function Stat({ label, value, tone }) {
  return (
    <div className="rounded-xl border border-line bg-card px-4 py-3">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cx('num mt-1 font-display text-xl font-bold', tone)}>{value}</div>
    </div>
  );
}

export default function CompanyDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, money, date, dateTime, num } = useI18n();
  const { isAdmin, canCrm } = useAuth();
  const { data, loading, reload } = useLoad(() => api('companies.get', { id }), [id]);
  const [modal, setModal] = useState(null);
  const [activity, setActivity] = useState({ type: 'note', body: '' });
  const [creds, setCreds] = useState(null);

  if (loading && !data) return <Spinner />;
  if (!data) return <Empty>{t('error')}</Empty>;
  const { company, contacts, deals, quotes, orders, activities, portalUsers, stats } = data;

  async function logActivity(e) {
    e.preventDefault();
    if (!activity.body.trim()) return;
    await api('activities.add', { ...activity, company_id: company.id });
    setActivity({ type: activity.type, body: '' });
    reload();
  }

  async function removeCompany() {
    if (!confirm(t('confirmDelete'))) return;
    await api('companies.delete', { id: company.id });
    navigate('/companies');
  }

  async function resetPassword(u) {
    const r = await api('users.resetPassword', { id: u.id });
    setCreds({ email: u.email, password: r.tempPassword });
    reload();
  }

  async function newOrder() {
    const name = prompt(t('orderName'), company.name);
    if (!name?.trim()) return;
    const { project } = await api('projects.create', { company_id: company.id, name, contact_id: contacts[0]?.id });
    navigate(`/projects/${project.id}`);
  }

  async function reorder(o) {
    const { project } = await api('projects.reorder', { id: o.id });
    navigate(`/projects/${project.id}`);
  }

  const openDeals = deals.filter((d) => !['won', 'lost'].includes(d.stage));

  return (
    <>
      <Link to="/companies" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:-scale-x-100" />{t('companies')}
      </Link>
      <PageHeader eyebrow={company.industry || t('company')} title={company.name}
        actions={<>
          {isAdmin && <Button variant="danger" size="sm" onClick={removeCompany} aria-label={t('delete')}><Trash2 className="size-4" /></Button>}
          <Button variant="outline" onClick={() => setModal({ type: 'company' })}><Pencil className="size-4" />{t('edit')}</Button>
          {canCrm && <Button variant="outline" onClick={newOrder}><Package className="size-4" />{t('newOrder')}</Button>}
          {canCrm && <Button variant="brand" onClick={() => setModal({ type: 'deal', item: {} })}><Plus className="size-4" />{t('newDeal')}</Button>}
        </>}>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
          <SourceBadge company={company} />
          {company.credit_allowed && <Badge tone="amber"><BadgeCheck className="size-3.5" />{t('creditBadge')}</Badge>}
          {company.phone && <span className="ltr flex items-center gap-1.5"><Phone className="size-4" />{company.phone}</span>}
          {company.email && <span className="ltr flex items-center gap-1.5"><MailIcon className="size-4" />{company.email}</span>}
          {company.address && <span className="flex items-center gap-1.5"><MapPin className="size-4" />{company.address}</span>}
          {company.trn && <span className="flex items-center gap-1.5"><Receipt className="size-4" />{t('trn')}: <span className="ltr">{company.trn}</span></span>}
        </div>
      </PageHeader>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('orderHistory')} value={num(stats.orders)} />
        <Stat label={t('lifetimeValue')} value={money(stats.ordered)} />
        <Stat label={t('paid')} value={money(stats.paid)} tone="text-moss" />
        <Stat label={t('balance')} value={money(stats.balance)} tone={stats.balance > 0.005 ? 'text-danger' : ''} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
          <Section title={t('orderHistory')}>
            {orders.length === 0 ? <Empty>{t('noOrders')}</Empty> : (
              <ul className="divide-y divide-line">
                {orders.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-3 py-3">
                    <Link to={`/projects/${o.id}`} className="min-w-0 flex-1 hover:opacity-75">
                      <div className="flex items-center gap-2">
                        <span className="ltr text-xs font-semibold text-accent">{o.number}</span>
                        <span className="truncate text-sm font-medium">{o.name}</span>
                      </div>
                      <div className="mt-1 max-w-56"><Progress value={o.done_count / 7} /></div>
                    </Link>
                    <div className="text-end">
                      <div className="num text-sm font-semibold">{money(o.total)}</div>
                      <div className="text-xs text-muted">{date(o.created_at)}</div>
                    </div>
                    <Badge tone={projectTone[o.status]}>{t(`status_${o.status}`)}</Badge>
                    <Button size="sm" variant="ghost" onClick={() => reorder(o)}>{t('reorder')}</Button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <RecordMeetings companyId={company.id} className="rise-1" />

          <div className="grid gap-6 xl:grid-cols-2">
            <Section title={t('deals')} className="rise-1">
              {openDeals.length === 0 ? <Empty /> : (
                <ul className="divide-y divide-line">
                  {openDeals.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
                      <button className="min-w-0 text-start hover:opacity-75" onClick={() => setModal({ type: 'deal', item: d })}>
                        <div className="truncate text-sm font-medium">{d.title}</div>
                        <Badge tone={stageTone[d.stage]} className="mt-1">{t(`stage_${d.stage}`)}</Badge>
                      </button>
                      {!quotes.some((q) => q.deal_id === d.id) && (
                        <Button size="sm" variant="outline" onClick={() => startOrder(navigate, d)}>{t('createOrderDetails')}</Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title={t('quotes')} className="rise-1">
              {quotes.length === 0 ? <Empty /> : (
                <ul className="divide-y divide-line">
                  {quotes.map((q) => (
                    <li key={q.id}>
                      <Link to={`/quotes/${q.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:opacity-75">
                        <div className="min-w-0">
                          <div className="ltr text-start text-xs font-semibold text-accent">{q.number}{q.version > 1 ? ` v${q.version}` : ''}</div>
                          <div className="truncate text-sm">{q.title}</div>
                        </div>
                        <div className="text-end">
                          <div className="num text-sm font-semibold">{money(q.total)}</div>
                          <Badge tone={quoteTone[q.status]}>{t(`qstatus_${q.status}`)}</Badge>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <Section title={t('activity')} className="rise-2">
            <form onSubmit={logActivity} className="mb-5 rounded-lg border border-line bg-paper-2/40 p-3">
              <Textarea value={activity.body} onChange={(e) => setActivity({ ...activity, body: e.target.value })}
                placeholder={t('activityPlaceholder')} className="min-h-16 border-0 bg-transparent px-1 focus:ring-0" />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1">
                  {Object.keys(activityIcon).map((k) => {
                    const Icon = activityIcon[k];
                    return (
                      <button type="button" key={k} onClick={() => setActivity({ ...activity, type: k })}
                        className={cx('flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium',
                          activity.type === k ? 'bg-ink text-white' : 'text-muted hover:bg-paper-2')}>
                        <Icon className="size-3.5" />{t(`activity_${k}`)}
                      </button>
                    );
                  })}
                </div>
                <Button size="sm" type="submit">{t('logActivity')}</Button>
              </div>
            </form>
            {activities.length === 0 ? <Empty /> : (
              <ol className="relative space-y-4 border-s border-line ps-5">
                {activities.map((a) => {
                  const Icon = activityIcon[a.type] || StickyNote;
                  return (
                    <li key={a.id} className="group relative">
                      <span className="absolute -start-[30px] top-0 flex size-5 items-center justify-center rounded-full border border-line bg-card">
                        <Icon className="size-3 text-ink-2" />
                      </span>
                      <div className="text-xs text-muted">
                        <span className="font-medium text-ink-2">{a.user_name || t('none')}</span> · {dateTime(a.created_at)}
                        {a.deal_title && <> · {a.deal_title}</>}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm">{a.body}</p>
                      <button onClick={async () => { await api('activities.delete', { id: a.id }); reload(); }}
                        className="absolute end-0 top-0 hidden text-muted hover:text-danger group-hover:block" aria-label={t('delete')}>
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>
        </div>

        <div className="space-y-6">
          <Section title={t('contacts')} className="rise-1" action={<Button size="sm" variant="ghost" onClick={() => setModal({ type: 'contact', item: {} })} aria-label={t('newContact')}><Plus className="size-4" /></Button>}>
            {contacts.length === 0 ? <Empty /> : (
              <ul className="space-y-3">
                {contacts.map((c) => (
                  <li key={c.id} className="flex cursor-pointer items-start gap-3 hover:opacity-75" onClick={() => setModal({ type: 'contact', item: c })}>
                    <Avatar name={c.name} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{c.name}</div>
                      <div className="truncate text-xs text-muted">{c.title || t('none')}</div>
                      {c.phone && <div className="ltr truncate text-start text-xs text-ink-2">{c.phone}</div>}
                      {c.email && <div className="ltr truncate text-start text-xs text-ink-2">{c.email}</div>}
                    </div>
                    {c.email && !portalUsers.some((u) => u.email === c.email.toLowerCase()) && (
                      <button title={t('invitePortal')} aria-label={t('invitePortal')}
                        onClick={(e) => { e.stopPropagation(); setModal({ type: 'invite', item: c }); }}
                        className="rounded-md p-1 text-muted hover:bg-paper-2 hover:text-ink">
                        <UserPlus className="size-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t('portalAccess')} className="rise-2"
            action={<Button size="sm" variant="ghost" onClick={() => setModal({ type: 'invite', item: {} })} aria-label={t('invitePortal')}><UserPlus className="size-4" /></Button>}>
            {portalUsers.length === 0 ? <Empty>{t('noPortalUsers')}</Empty> : (
              <ul className="space-y-3">
                {portalUsers.map((u) => (
                  <li key={u.id} className="flex items-center gap-3">
                    <Avatar name={u.name} client />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{u.name}</div>
                      <div className="text-xs text-muted">
                        {u.last_login_at ? `${t('lastLogin')}: ${date(u.last_login_at)}` : t('pendingFirstLogin')}
                      </div>
                    </div>
                    <button title={t('resetPassword')} aria-label={t('resetPassword')} onClick={() => resetPassword(u)}
                      className="rounded-md p-1 text-muted hover:bg-paper-2 hover:text-ink">
                      <KeyRound className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {company.notes && (
            <Section title={t('notes')} className="rise-3">
              <p className="whitespace-pre-wrap text-sm text-ink-2">{company.notes}</p>
            </Section>
          )}
        </div>
      </div>

      <CompanyForm open={modal?.type === 'company'} company={company} onClose={() => setModal(null)} onSaved={reload} />
      <ContactForm open={modal?.type === 'contact'} contact={modal?.item} companyId={company.id} onClose={() => setModal(null)} onSaved={reload} />
      <DealForm open={modal?.type === 'deal'} deal={modal?.item} presetCompany={company.id} onClose={() => setModal(null)} onSaved={reload} />
      <InviteModal open={modal?.type === 'invite'} presetCompany={company.id} presetName={modal?.item?.name || ''}
        presetEmail={modal?.item?.email || ''} onClose={() => setModal(null)} onDone={reload} />
      <CredentialsModal creds={creds} onClose={() => setCreds(null)} />
    </>
  );
}

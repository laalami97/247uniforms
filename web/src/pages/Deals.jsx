import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, FileText, Package, CalendarDays, Building2, ClipboardList } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import {
  Badge, Button, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, ErrorText, useLoad, cx, quoteTone,
} from '../components/ui.jsx';

export const DEAL_STAGES = ['new', 'requirements', 'quoted', 'won', 'lost'];
const stageBar = {
  new: 'bg-muted/40', requirements: 'bg-peri', quoted: 'bg-lilac', won: 'bg-moss', lost: 'bg-ink/25',
};

export function DealForm({ deal, open, onClose, onSaved, presetCompany }) {
  const { t } = useI18n();
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const refs = useLoad(async () => {
    if (!open) return null;
    const [c, u] = await Promise.all([api('companies.options'), api('users.list')]);
    return { companies: c.companies, users: u.users.filter((x) => x.role === 'admin' || x.role === 'sales') };
  }, [open]);

  if (open && !form) {
    setForm({ stage: 'new', value: '', company_id: presetCompany || '', ...deal });
  }
  if (!open && form) setForm(null);
  if (!open || !form) return null;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api('deals.save', form);
      onSaved(); onClose();
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  async function remove() {
    if (!confirm(t('confirmDelete'))) return;
    await api('deals.delete', { id: deal.id });
    onSaved(); onClose();
  }

  return (
    <Modal open title={deal?.id ? deal.title : t('newDeal')} onClose={onClose} width="max-w-xl">
      <form onSubmit={save} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t('dealTitle')} className="sm:col-span-2"><Input required value={form.title || ''} onChange={set('title')} autoFocus /></Field>
        <Field label={t('company')}>
          <Select required value={form.company_id || ''} onChange={set('company_id')}>
            <option value="">{t('none')}</option>
            {refs.data?.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label={t('stage')}>
          <Select value={form.stage} onChange={set('stage')}>
            {DEAL_STAGES.map((s) => <option key={s} value={s}>{t(`stage_${s}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('requirements')} hint={t('requirementsHint')} className="sm:col-span-2">
          <Textarea value={form.requirements || ''} onChange={set('requirements')} className="min-h-28" />
        </Field>
        <Field label={t('value')}><Input type="number" min="0" step="any" value={form.value ?? ''} onChange={set('value')} className="num" /></Field>
        <Field label={t('expectedClose')}><Input type="date" value={form.expected_close || ''} onChange={set('expected_close')} /></Field>
        <Field label={t('owner')}>
          <Select value={form.owner_id || ''} onChange={set('owner_id')}>
            <option value="">{t('none')}</option>
            {refs.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
        <Field label={t('notes')} className="sm:col-span-2"><Textarea value={form.notes || ''} onChange={set('notes')} className="min-h-16" /></Field>
        <div className="sm:col-span-2"><ErrorText code={error} /></div>
        <div className="flex items-center justify-between sm:col-span-2">
          {deal?.id ? <Button type="button" variant="danger" onClick={remove}>{t('delete')}</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" loading={busy}>{t('save')}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

// Opens a new order-details request for a deal (the quote is uploaded later by finance).
export async function startOrder(navigate, deal) {
  const { project } = await api('projects.create', { deal_id: deal.id, company_id: deal.company_id, name: deal.title, contact_id: deal.contact_id });
  navigate(`/projects/${project.id}`);
}

export default function Deals() {
  const { t, money, date } = useI18n();
  const navigate = useNavigate();
  const { data, loading, reload } = useLoad(() => api('deals.list'));
  const [editing, setEditing] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [overStage, setOverStage] = useState(null);
  const [local, setLocal] = useState(null);

  const deals = local || data?.deals || [];
  if (loading && !data) return <Spinner />;

  async function drop(stage) {
    setOverStage(null);
    const deal = deals.find((d) => d.id === dragId);
    setDragId(null);
    if (!deal || deal.stage === stage) return;
    setLocal(deals.map((d) => (d.id === deal.id ? { ...d, stage } : d)));
    try { await api('deals.move', { id: deal.id, stage }); } finally { setLocal(null); reload(); }
  }

  return (
    <>
      <PageHeader eyebrow={t('dragHint')} title={t('deals')}
        actions={<Button variant="brand" onClick={() => setEditing({})}><Plus className="size-4" />{t('newDeal')}</Button>} />

      <div className="-mx-4 overflow-x-auto px-4 pb-4 md:-mx-8 md:px-8">
        <div className="grid min-w-[1000px] grid-cols-5 gap-3">
          {DEAL_STAGES.map((stage, i) => {
            const items = deals.filter((d) => d.stage === stage);
            const total = items.reduce((s, d) => s + Number(d.value || 0), 0);
            return (
              <section key={stage}
                onDragOver={(e) => { e.preventDefault(); setOverStage(stage); }}
                onDragLeave={() => setOverStage((s) => (s === stage ? null : s))}
                onDrop={() => drop(stage)}
                className={cx('rise flex min-h-[60vh] flex-col rounded-xl border bg-paper-2/60 p-2 transition-colors',
                  overStage === stage ? 'border-peri bg-paper-2' : 'border-transparent')}
                style={{ animationDelay: `${i * 40}ms` }}>
                <header className="px-2 pt-1 pb-3">
                  <div className={cx('mb-2 h-1 rounded-full', stageBar[stage])} />
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="text-sm font-semibold">{t(`stage_${stage}`)}</h2>
                    <span className="num text-xs text-muted">{items.length}</span>
                  </div>
                  <div className="num mt-0.5 font-display text-lg font-bold">{money(total, true)}</div>
                </header>
                <div className="flex-1 space-y-2">
                  {items.map((d) => (
                    <article key={d.id} draggable
                      onDragStart={() => setDragId(d.id)} onDragEnd={() => setDragId(null)}
                      onClick={() => setEditing(d)}
                      className={cx('cursor-grab rounded-lg border border-line bg-card p-3 shadow-[0_1px_0_rgba(31,39,71,.04)] transition hover:border-peri active:cursor-grabbing',
                        dragId === d.id && 'opacity-40')}>
                      <div className="text-sm font-medium leading-snug">{d.title}</div>
                      {d.company_name && (
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                          <Building2 className="size-3.5" />{d.company_name}
                        </div>
                      )}
                      {d.requirements && (
                        <div className="mt-2 line-clamp-2 flex gap-1.5 text-xs text-ink-2">
                          <ClipboardList className="mt-0.5 size-3.5 shrink-0 text-muted" />{d.requirements}
                        </div>
                      )}
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="num text-sm font-semibold">{money(d.value)}</span>
                        {d.expected_close && (
                          <span className="flex items-center gap-1 text-[11px] text-muted"><CalendarDays className="size-3" />{date(d.expected_close)}</span>
                        )}
                      </div>
                      {stage !== 'lost' && (
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2" onClick={(e) => e.stopPropagation()}>
                          {d.project_id ? (
                            <Link to={`/projects/${d.project_id}`} className="flex items-center gap-1.5 text-xs font-medium text-moss hover:underline">
                              <Package className="size-3.5" />{t('openProject')}
                            </Link>
                          ) : d.quote ? (
                            <Link to={`/quotes/${d.quote.id}`} className="ltr flex items-center gap-1.5 text-xs font-medium text-accent hover:underline">
                              <FileText className="size-3.5" />{d.quote.number}{d.quote.version > 1 ? ` v${d.quote.version}` : ''}
                            </Link>
                          ) : (
                            <button onClick={() => startOrder(navigate, d)} className="flex items-center gap-1.5 text-xs font-medium text-accent hover:underline">
                              <FileText className="size-3.5" />{t('createOrderDetails')}
                            </button>
                          )}
                          {d.quote && !d.project_id && <Badge tone={quoteTone[d.quote.status]}>{t(`qstatus_${d.quote.status}`)}</Badge>}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <DealForm open={!!editing} deal={editing} onClose={() => setEditing(null)} onSaved={reload} />
    </>
  );
}

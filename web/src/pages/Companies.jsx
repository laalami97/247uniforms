import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Phone, ChevronRight } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import {
  Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useLoad, cx, sourceTone,
} from '../components/ui.jsx';

export const SOURCES = ['website', 'walk_in', 'ads', 'referral'];

export function SourceBadge({ company }) {
  const { t } = useI18n();
  if (!company?.source) return null;
  const extra = company.source === 'ads' ? company.source_detail : company.source === 'referral' ? company.referred_by : null;
  return <Badge tone={sourceTone[company.source]}>{t(`source_${company.source}`)}{extra ? ` · ${extra}` : ''}</Badge>;
}

export function CompanyForm({ company, open, onClose, onSaved }) {
  const { t } = useI18n();
  const { isAdmin } = useAuth();
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (open && !form) setForm({ source: '', ...company });
  if (!open && form) setForm(null);
  if (!open || !form) return null;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api('companies.save', form);
      onSaved(r.company); onClose();
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <Modal open title={company?.id ? company.name : t('newCompany')} onClose={onClose} width="max-w-xl">
      <form onSubmit={save} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t('name')} className="sm:col-span-2"><Input required autoFocus value={form.name || ''} onChange={set('name')} /></Field>

        {/* how the customer found us — chosen by customer service at entry */}
        <fieldset className="rounded-lg border border-line bg-paper/60 p-3 sm:col-span-2">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-muted">{t('source')}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {SOURCES.map((s) => (
              <label key={s} className={cx('flex cursor-pointer items-center justify-center rounded-md border px-2 py-2 text-center text-sm font-medium transition',
                form.source === s ? 'border-peri bg-white text-ink shadow-sm ring-2 ring-peri/25' : 'border-line bg-card text-ink-2 hover:border-peri/60')}>
                <input type="radio" name="source" value={s} required checked={form.source === s} onChange={set('source')} className="sr-only" />
                {t(`source_${s}`)}
              </label>
            ))}
          </div>
          {form.source === 'ads' && (
            <Field label={t('adPlatform')} className="mt-3">
              <Input list="ad-platforms" value={form.source_detail || ''} onChange={set('source_detail')} placeholder={t('adPlatformHint')} />
              <datalist id="ad-platforms">
                {['Instagram', 'Facebook', 'Google', 'TikTok', 'Snapchat', 'LinkedIn', 'X'].map((p) => <option key={p} value={p} />)}
              </datalist>
            </Field>
          )}
          {form.source === 'referral' && (
            <Field label={t('referredBy')} className="mt-3"><Input required value={form.referred_by || ''} onChange={set('referred_by')} /></Field>
          )}
        </fieldset>

        <Field label={t('phone')}><Input value={form.phone || ''} onChange={set('phone')} className="ltr text-start" /></Field>
        <Field label={t('email')}><Input type="email" value={form.email || ''} onChange={set('email')} className="ltr text-start" /></Field>
        <Field label={t('industry')}><Input value={form.industry || ''} onChange={set('industry')} /></Field>
        <Field label={t('trn')}><Input value={form.trn || ''} onChange={set('trn')} className="ltr text-start" /></Field>
        <Field label={t('address')} className="sm:col-span-2"><Input value={form.address || ''} onChange={set('address')} /></Field>
        <Field label={t('notes')} className="sm:col-span-2"><Textarea value={form.notes || ''} onChange={set('notes')} className="min-h-16" /></Field>
        {isAdmin && (
          <label className="flex items-start gap-3 rounded-lg border border-amber/30 bg-amber-soft/50 p-3 sm:col-span-2">
            <input type="checkbox" className="mt-1 size-4 accent-[#2b408a]" checked={!!form.credit_allowed}
              onChange={(e) => setForm({ ...form, credit_allowed: e.target.checked })} />
            <span>
              <span className="block text-sm font-medium">{t('creditAllowed')}</span>
              <span className="block text-xs text-muted">{t('creditHint')}</span>
            </span>
          </label>
        )}
        <div className="sm:col-span-2"><ErrorText code={error} /></div>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" loading={busy}>{t('save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Companies() {
  const { t, money, date } = useI18n();
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const { data, loading, reload } = useLoad(() => api('companies.list', { search, source }), [search, source]);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader eyebrow={t('workspace')} title={t('companies')}
        actions={<Button variant="brand" onClick={() => setCreating(true)}><Plus className="size-4" />{t('newCompany')}</Button>} />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} className="ps-9" />
        </div>
        <Select value={source} onChange={(e) => setSource(e.target.value)} className="w-auto">
          <option value="">{t('source')}: {t('all')}</option>
          {SOURCES.map((s) => <option key={s} value={s}>{t(`source_${s}`)}</option>)}
        </Select>
      </div>

      {loading && !data ? <Spinner /> : data.companies.length === 0 ? <Empty /> : (
        <Card className="rise overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-paper-2/60 text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-5 py-3 text-start font-semibold">{t('company')}</th>
                <th className="hidden px-5 py-3 text-start font-semibold md:table-cell">{t('source')}</th>
                <th className="hidden px-5 py-3 text-end font-semibold sm:table-cell">{t('ordersCount')}</th>
                <th className="hidden px-5 py-3 text-end font-semibold lg:table-cell">{t('lastOrder')}</th>
                <th className="hidden px-5 py-3 text-end font-semibold sm:table-cell">{t('ordered')}</th>
                <th className="px-5 py-3 text-end font-semibold">{t('balance')}</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.companies.map((c) => (
                <tr key={c.id} className="group hover:bg-paper-2/40">
                  <td className="px-5 py-3.5">
                    <Link to={`/companies/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                    {c.phone && <div className="ltr mt-0.5 flex items-center gap-1 text-xs text-muted rtl:justify-end"><Phone className="size-3" />{c.phone}</div>}
                    <div className="mt-1 md:hidden"><SourceBadge company={c} /></div>
                  </td>
                  <td className="hidden px-5 py-3.5 md:table-cell"><SourceBadge company={c} /></td>
                  <td className="num hidden px-5 py-3.5 text-end sm:table-cell">{c.order_count}</td>
                  <td className="hidden px-5 py-3.5 text-end text-muted lg:table-cell">{c.last_order_at ? date(c.last_order_at) : t('none')}</td>
                  <td className="num hidden px-5 py-3.5 text-end sm:table-cell">{money(c.ordered_value)}</td>
                  <td className={cx('num px-5 py-3.5 text-end font-semibold', c.balance > 0.005 && 'text-danger')}>{money(c.balance)}</td>
                  <td className="pe-4"><Link to={`/companies/${c.id}`} aria-label={t('open')}><ChevronRight className="size-4 text-muted rtl:-scale-x-100" /></Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <CompanyForm open={creating} onClose={() => setCreating(false)} onSaved={reload} />
    </>
  );
}

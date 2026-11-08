import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Send, Check, X, Copy, Printer, Trash2, Package, Building2 } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import {
  Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Spinner, Textarea, quoteTone, useLoad, cx,
} from '../components/ui.jsx';
import { ItemsTable, TotalsBox, blankItem, calcTotals } from '../components/Items.jsx';

function DecisionModal({ open, mode, onClose, onDone, quoteId }) {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!open) return null;
  async function go() {
    setBusy(true); setError(null);
    try { onDone(await api(mode === 'accept' ? 'quotes.accept' : 'quotes.reject', { id: quoteId, note })); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }
  return (
    <Modal open title={mode === 'accept' ? t('acceptQuote') : t('rejectQuote')} onClose={onClose}>
      <div className="space-y-4">
        {mode === 'accept' && <p className="text-sm text-ink-2">{t('acceptConfirm')}</p>}
        <Field label={mode === 'accept' ? `${t('clientNote')} (${t('optional')})` : t('rejectReason')}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-20" />
        </Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button variant={mode === 'accept' ? 'brand' : 'primary'} loading={busy} onClick={go}>
            {mode === 'accept' ? <Check className="size-4" /> : <X className="size-4" />}
            {mode === 'accept' ? t('acceptQuote') : t('rejectQuote')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default function QuoteEditor({ portal }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, date } = useI18n();
  const { data, loading, error: loadError, reload } = useLoad(() => api('quotes.get', { id }), [id], { live: false });
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [decision, setDecision] = useState(null);

  useEffect(() => {
    if (!data) return;
    const q = data.quote;
    setForm({
      title: q.title, valid_until: q.valid_until?.slice(0, 10) || '', discount: q.discount, vat_rate: q.vat_rate,
      deposit_percent: q.deposit_percent, delivery_days: q.delivery_days ?? '', notes: q.notes || '', terms: q.terms || '',
      items: data.items.length ? data.items.map(({ item, fabric, color, branding, qty, unit_price }) => ({ item, fabric, color, branding, qty, unit_price })) : [blankItem()],
    });
    setDirty(false);
  }, [data]);

  if (loading && !data) return <Spinner />;
  if (loadError) return <Empty>{t(loadError.code === 'not_found' ? 'trackNotFound' : 'error')}</Empty>;
  if (!form) return <Spinner />;

  const { quote, versions } = data;
  const draft = quote.status === 'draft' && !portal;
  const totals = calcTotals(form.items, form.discount, form.vat_rate);
  const set = (k) => (e) => { setForm({ ...form, [k]: e.target.value }); setDirty(true); };
  const base = portal ? '/portal' : '';

  async function run(name, fn) {
    setBusy(name); setError(null);
    try { await fn(); } catch (err) { setError(err.code); } finally { setBusy(null); }
  }
  const save = () => run('save', async () => {
    await api('quotes.save', { id: quote.id, company_id: quote.company_id, deal_id: quote.deal_id, ...form });
    reload();
  });
  const send = () => run('send', async () => {
    if (dirty) await api('quotes.save', { id: quote.id, company_id: quote.company_id, deal_id: quote.deal_id, ...form });
    await api('quotes.send', { id: quote.id });
    reload();
  });
  const revise = () => run('revise', async () => {
    const r = await api('quotes.revise', { id: quote.id });
    navigate(`/quotes/${r.quote.id}`);
  });
  const remove = () => run('delete', async () => {
    if (!confirm(t('confirmDelete'))) return;
    await api('quotes.delete', { id: quote.id });
    navigate('/quotes');
  });

  const canDecide = quote.status === 'sent' && quote.version === quote.latest_version;

  return (
    <>
      <Link to={portal ? '/portal' : '/quotes'} className="no-print mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:-scale-x-100" />{portal ? t('myProjects') : t('quotes')}
      </Link>

      <PageHeader eyebrow={<span className="ltr inline-block">{quote.number}{quote.version > 1 ? ` · v${quote.version}` : ''}</span>}
        title={draft ? (form.title || t('newQuote')) : quote.title}
        actions={<>
          <Badge tone={quoteTone[quote.status]} className="text-sm">{t(`qstatus_${quote.status}`)}</Badge>
          <Button variant="outline" onClick={() => window.open(`/quotes/${quote.id}/print`, '_blank')}><Printer className="size-4" />{t('print')}</Button>
          {draft && <Button variant="danger" size="sm" onClick={remove} aria-label={t('delete')}><Trash2 className="size-4" /></Button>}
          {draft && <Button variant="outline" onClick={save} loading={busy === 'save'} disabled={!dirty}>{t('save')}</Button>}
          {draft && <Button variant="brand" onClick={send} loading={busy === 'send'}><Send className="size-4 rtl:-scale-x-100" />{t('sendQuote')}</Button>}
          {!portal && ['sent', 'rejected'].includes(quote.status) && quote.version === quote.latest_version && (
            <Button variant="outline" onClick={revise} loading={busy === 'revise'}><Copy className="size-4" />{t('reviseQuote')}</Button>
          )}
          {canDecide && <Button variant="ghost" onClick={() => setDecision('reject')}><X className="size-4" />{t('rejectQuote')}</Button>}
          {canDecide && <Button variant="brand" onClick={() => setDecision('accept')}><Check className="size-4" />{t('acceptQuote')}</Button>}
          {quote.project_id && (
            <Button variant="brand" onClick={() => navigate(`${base}/projects/${quote.project_id}`)}><Package className="size-4" />{t('openProject')}</Button>
          )}
        </>}>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
          {!portal
            ? <Link to={`/companies/${quote.company_id}`} className="flex items-center gap-1.5 hover:text-ink"><Building2 className="size-4" />{quote.company_name}</Link>
            : <span className="flex items-center gap-1.5"><Building2 className="size-4" />{quote.company_name}</span>}
          {quote.valid_until && <span>{t('validUntil')}: {date(quote.valid_until)}</span>}
          {quote.created_by_name && <span>{t('preparedBy')}: {quote.created_by_name}</span>}
        </div>
      </PageHeader>

      {portal && canDecide && (
        <div className="rise mb-6 rounded-xl border border-peri bg-white p-4 text-sm">
          <div className="font-semibold">{t('awaitingDecision')}</div>
          <p className="mt-1 text-muted">{t('portalQuoteHint')}</p>
        </div>
      )}
      {quote.client_note && (
        <div className="mb-6 rounded-xl border border-line bg-paper-2/60 p-4 text-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">{t('clientNote')}</div>
          <p className="mt-1 whitespace-pre-wrap">{quote.client_note}</p>
        </div>
      )}
      <div className="mb-4"><ErrorText code={error} /></div>

      {draft && (
        <Card className="rise mb-6 p-5">
          <Field label={t('quoteTitle')}><Input value={form.title} onChange={set('title')} /></Field>
        </Card>
      )}
      <Card className="rise mb-6 p-5">
        <h2 className="mb-3 font-display text-base font-bold">{t('items')}</h2>
        <ItemsTable items={form.items} onChange={draft ? (items) => { setForm({ ...form, items }); setDirty(true); } : null} />
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          <Card className="rise p-5">
            <h2 className="mb-3 font-display text-base font-bold">{t('terms')}</h2>
            {draft
              ? <Textarea value={form.terms} onChange={set('terms')} className="min-h-24" />
              : <p className="whitespace-pre-wrap text-sm text-ink-2">{quote.terms || t('none')}</p>}
            {(draft || quote.notes) && <h2 className="mt-5 mb-3 font-display text-base font-bold">{t('notes')}</h2>}
            {draft
              ? <Textarea value={form.notes} onChange={set('notes')} className="min-h-16" />
              : quote.notes && <p className="whitespace-pre-wrap text-sm text-ink-2">{quote.notes}</p>}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="rise p-5 lg:sticky lg:top-6">
            {draft && (
              <div className="mb-5 grid grid-cols-2 gap-3">
                <Field label={t('discount')}><Input type="number" min="0" step="0.01" value={form.discount} onChange={set('discount')} className="num" /></Field>
                <Field label={t('vatRate')}><Input type="number" min="0" step="0.01" value={form.vat_rate} onChange={set('vat_rate')} className="num" /></Field>
                <Field label={t('depositPercent')}><Input type="number" min="0" max="100" value={form.deposit_percent} onChange={set('deposit_percent')} className="num" /></Field>
                <Field label={t('deliveryDays')}><Input type="number" min="0" value={form.delivery_days} onChange={set('delivery_days')} className="num" /></Field>
                <Field label={t('validUntil')} className="col-span-2"><Input type="date" value={form.valid_until} onChange={set('valid_until')} /></Field>
              </div>
            )}
            <TotalsBox totals={draft ? totals : quote} discount={draft ? form.discount : quote.discount}
              vatRate={draft ? form.vat_rate : quote.vat_rate} deposit={draft ? form.deposit_percent : quote.deposit_percent} />
            {!draft && quote.delivery_days && (
              <div className="mt-4 border-t border-line pt-3 text-sm text-muted">{t('deliveryDays')}: <span className="num font-medium text-ink">{quote.delivery_days}</span></div>
            )}
          </Card>

          {!portal && versions.length > 1 && (
            <Card className="rise p-5">
              <h2 className="mb-3 font-display text-base font-bold">{t('version')}</h2>
              <ul className="space-y-1.5">
                {versions.map((v) => (
                  <li key={v.id}>
                    <Link to={`/quotes/${v.id}`} className={cx('flex items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-paper-2', v.id === quote.id && 'bg-paper-2 font-semibold')}>
                      <span className="num">v{v.version} · {date(v.created_at)}</span>
                      <Badge tone={quoteTone[v.status]}>{t(`qstatus_${v.status}`)}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <DecisionModal open={!!decision} mode={decision} quoteId={quote.id} onClose={() => setDecision(null)}
        onDone={(r) => {
          setDecision(null);
          if (r?.project) navigate(`${base}/projects/${r.project.id}`);
          else reload();
        }} />
    </>
  );
}

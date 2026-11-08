import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, ClipboardCheck, Download, FileText, ImagePlus, Loader2, MessageSquareWarning,
  PackageCheck, PenLine, Play, Plus, Ruler, Send, Shirt, Trash2, Truck, Undo2, UploadCloud, Wallet, X,
} from 'lucide-react';
import { api, fileUrl, uploadFile } from '../api.js';
import { FileActions, useFileViewer } from './FileViewer.jsx';

const staffFileUrl = (f, inline) => fileUrl(f.id, inline);
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, Select, Textarea, cx, useLoad } from './ui.jsx';
import { SignModal, SignatureView } from './SignaturePad.jsx';
import { SizeSummary, docTone, retTone } from './Flow.jsx';

export const EDITABLE_PHASES = ['brief', 'brief_sent', 'brief_signed', 'quoted'];
const OPEN = ['pending', 'discount_requested', 'changes_requested'];
const RETURN_REASONS = ['measurements', 'workmanship', 'damage', 'other'];
const RETURN_STATUSES = ['open', 'in_progress', 'resolved', 'rejected'];
const docIcon = { brief: ClipboardCheck, quote: Wallet, design: Shirt, measurements: Ruler, invoice: FileText, receipt: Truck };

const latest = (documents, kind) => [...documents].reverse().find((d) => d.kind === kind && d.status !== 'superseded');

async function run(setBusy, setError, fn) {
  setBusy(true); setError(null);
  try { await fn(); } catch (err) { setError(err.code || 'error'); } finally { setBusy(false); }
}

// ---------------------------------------------------------------- next step panel

export function NextAction({ order, documents, items, files, measurements, reload, goto }) {
  const { t, money } = useI18n();
  const { canCrm, canFinance, canPay, canProduce } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [upload, setUpload] = useState(null);
  const [signDoc, setSignDoc] = useState(null);
  const phase = order.phase;
  const brief = latest(documents, 'brief');
  const quote = latest(documents, 'quote');
  const design = latest(documents, 'design');
  const sheet = latest(documents, 'measurements');
  const depositLeft = order.total != null ? Math.max(0, (order.deposit_due || 0) - (order.paid || 0)) : 0;

  const act = (fn) => run(setBusy, setError, async () => { await fn(); reload(); });
  const sendBrief = () => act(() => api('documents.sendBrief', { project_id: order.id }));
  const start = () => act(() => api('projects.startProduction', { id: order.id }));

  let tone = 'sky';
  let title;
  let body;
  const buttons = [];
  const signBtn = (d) => d && OPEN.includes(d.status) && (d.status === 'pending' || (d.kind === 'quote' && d.status === 'discount_requested')) && (
    <Button key={`sign${d.id}`} variant="outline" onClick={() => setSignDoc(d)}><PenLine className="size-4" />{t('signOnDevice')}</Button>
  );

  if (phase === 'brief') {
    title = t('na_brief'); body = items.length ? t('na_brief_body') : t('na_brief_empty');
    if (canCrm && items.length) buttons.push(<Button key="s" variant="brand" loading={busy} onClick={sendBrief}><Send className="size-4 rtl:-scale-x-100" />{t('sendForSignature')}</Button>);
    if (canCrm && !items.length) buttons.push(<Button key="i" variant="brand" onClick={() => goto('items')}><Plus className="size-4" />{t('addItems')}</Button>);
    if (brief?.status === 'changes_requested') tone = 'danger';
  } else if (phase === 'brief_sent') {
    tone = 'amber'; title = t('na_brief_sent'); body = t('na_brief_sent_body');
    buttons.push(signBtn(brief));
    if (canCrm) buttons.push(<Button key="r" variant="ghost" loading={busy} onClick={sendBrief}><Send className="size-4 rtl:-scale-x-100" />{t('resend')}</Button>);
  } else if (phase === 'brief_signed') {
    title = t('na_brief_signed'); body = canFinance ? t('na_brief_signed_fin') : t('na_brief_signed_body');
    if (canFinance) buttons.push(<Button key="q" variant="brand" onClick={() => setUpload('quote')}><UploadCloud className="size-4" />{t('uploadQuote')}</Button>);
  } else if (phase === 'quoted') {
    if (quote?.status === 'discount_requested' || quote?.status === 'changes_requested') {
      tone = 'danger'; title = t(`na_quote_${quote.status}`); body = quote.client_note;
      if (canFinance) buttons.push(<Button key="q" variant="brand" onClick={() => setUpload('quote')}><UploadCloud className="size-4" />{t('uploadNewQuote')}</Button>);
    } else {
      tone = 'amber'; title = t('na_quoted'); body = t('na_quoted_body');
    }
    buttons.push(signBtn(quote));
  } else if (phase === 'deposit') {
    tone = 'amber'; title = t('na_deposit');
    body = order.total != null ? `${t('na_deposit_body')} ${money(depositLeft, false, 2)}` : t('na_deposit_body_prod');
    if (canPay) buttons.push(<Button key="p" variant="brand" onClick={() => goto('money')}><Wallet className="size-4" />{t('addPayment')}</Button>);
    if (canPay && (order.credit_allowed || depositLeft <= 0.005)) {
      buttons.push(<Button key="st" variant="outline" loading={busy} onClick={start}><Play className="size-4 rtl:-scale-x-100" />{t('startProduction')}</Button>);
    }
  } else if (phase === 'production') {
    title = t('na_production');
    const notes = [];
    if (!design) notes.push(t('na_design_send'));
    else if (design.status === 'pending') notes.push(t('na_design_wait'));
    else if (design.status === 'changes_requested') { tone = 'danger'; notes.push(`${t('na_design_changes')}: ${design.client_note}`); }
    if (measurements.length && sheet?.status !== 'signed') notes.push(t('na_measure_sign'));
    if (order.ready_qty > 0) notes.push(t('na_ready_wait'));
    body = notes.join(' · ') || t('na_production_body');
    if (canProduce && (!design || design.status === 'changes_requested')) {
      buttons.push(<Button key="d" variant="brand" onClick={() => setUpload('design')}><UploadCloud className="size-4" />{t('sendDesign')}</Button>);
    }
    buttons.push(signBtn(design));
  } else if (phase === 'completed') {
    tone = 'moss'; title = t('na_completed'); body = t('na_completed_body');
  }

  const toneCls = {
    sky: 'border-sky/30 bg-sky-soft/60', amber: 'border-amber/40 bg-amber-soft/70', danger: 'border-danger/30 bg-danger-soft/70', moss: 'border-moss/30 bg-moss-soft/60',
  }[tone];

  return (
    <div className={cx('rise mb-6 rounded-xl border p-4', toneCls)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t('nextStep')}</div>
          <div className="font-display text-lg font-bold">{title}</div>
          {body && <p className="text-sm whitespace-pre-wrap text-ink-2">{body}</p>}
        </div>
        <div className="flex flex-wrap gap-2">{buttons.filter(Boolean)}</div>
      </div>
      {error && <div className="mt-3"><ErrorText code={error} /></div>}
      <DocUploadModal kind={upload} order={order} files={files} onClose={() => setUpload(null)} onDone={() => { setUpload(null); reload(); }} />
      <DeviceSign doc={signDoc} order={order} onClose={() => setSignDoc(null)} onDone={reload} />
    </div>
  );
}

function DeviceSign({ doc, order, onClose, onDone }) {
  const { t } = useI18n();
  return (
    <SignModal open={!!doc} onClose={onClose} title={doc ? `${t('signOnDevice')} — ${t(`doc_${doc.kind}`)}` : ''}
      defaultName={order.contact_name || ''}
      agreement={doc?.kind === 'brief' ? t('signAgreeTerms') : doc ? t(`signAgree_${doc.kind}`) : ''}
      onSign={async ({ name, signature }) => { await api('documents.signOnDevice', { id: doc.id, name, signature }); onDone(); }}>
      <p className="rounded-lg bg-paper-2 px-3 py-2 text-sm">{t('deviceSignHint')}</p>
    </SignModal>
  );
}

// Upload a PDF/image and issue it as a document (quote, invoice, design).
function DocUploadModal({ kind, order, onClose, onDone }) {
  const { t, money } = useI18n();
  const [f, setF] = useState({});
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (kind) {
      setFile(null); setError(null);
      setF(kind === 'quote' ? { vat_rate: 5, deposit_percent: order.deposit_percent || 50 } : kind === 'invoice' ? { total: order.total || '' } : {});
    }
  }, [kind, order]);
  if (!kind) return null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const total = kind === 'quote' && f.subtotal ? Number(f.subtotal) * (1 + Number(f.vat_rate || 0) / 100) : null;

  async function submit(e) {
    e.preventDefault();
    if (!file) { setError('file_required'); return; }
    await run(setBusy, setError, async () => {
      const { file: up } = await uploadFile(order.id, file, kind);
      const action = { quote: 'documents.uploadQuote', invoice: 'documents.uploadInvoice', design: 'documents.sendDesign' }[kind];
      await api(action, { project_id: order.id, file_id: up.id, ...f });
      onDone();
    });
  }

  return (
    <Modal open title={t(`upload_${kind}`)} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className={cx('flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed px-4 py-5 text-sm',
          file ? 'border-moss bg-moss-soft/40' : 'border-line hover:border-peri')}>
          {file ? <CheckCircle2 className="size-5 text-moss" /> : <UploadCloud className="size-5 text-muted" />}
          <span className="min-w-0 truncate">{file ? file.name : t(kind === 'design' ? 'chooseDesignFile' : 'choosePdf')}</span>
          <input type="file" hidden accept={kind === 'design' ? 'image/*,application/pdf' : 'application/pdf,image/*'} onChange={(e) => setFile(e.target.files[0] || null)} />
        </label>
        {kind === 'quote' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('subtotalExVat')}><Input type="number" step="0.01" min="0.01" value={f.subtotal || ''} onChange={set('subtotal')} className="num" required /></Field>
            <Field label={t('vatRate')}><Input type="number" step="0.01" value={f.vat_rate} onChange={set('vat_rate')} className="num" /></Field>
            <Field label={t('depositPercent')}><Input type="number" min="0" max="100" value={f.deposit_percent} onChange={set('deposit_percent')} className="num" /></Field>
            <Field label={t('quoteReference')}><Input value={f.reference || ''} onChange={set('reference')} className="ltr" /></Field>
            {total != null && <p className="num col-span-2 text-sm">{t('total')}: <b>{money(total, false, 2)}</b></p>}
          </div>
        )}
        {kind === 'invoice' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('invoiceNumber')}><Input value={f.reference || ''} onChange={set('reference')} className="ltr" required /></Field>
            <Field label={t('totalInclVat')}><Input type="number" step="0.01" value={f.total ?? ''} onChange={set('total')} className="num" /></Field>
          </div>
        )}
        <Field label={t('noteToCustomer')}><Textarea value={f.note || ''} onChange={set('note')} className="min-h-16" /></Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" variant="brand" loading={busy}><Send className="size-4 rtl:-scale-x-100" />{t('sendToCustomer')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- documents tab

export function Documents({ order, documents, measurements, files, reload }) {
  const { t } = useI18n();
  const { canCrm, canFinance, canProduce } = useAuth();
  const [upload, setUpload] = useState(null);
  const [signDoc, setSignDoc] = useState(null);
  const [respond, setRespond] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showOld, setShowOld] = useState(false);
  const phase = order.phase;
  const act = (fn) => run(setBusy, setError, async () => { await fn(); reload(); });

  const issue = [
    canCrm && ['brief', 'brief_sent'].includes(phase) && <Button key="b" size="sm" variant="outline" loading={busy} onClick={() => act(() => api('documents.sendBrief', { project_id: order.id }))}><ClipboardCheck className="size-4" />{t('sendBrief')}</Button>,
    canFinance && ['brief_signed', 'quoted'].includes(phase) && <Button key="q" size="sm" variant="outline" onClick={() => setUpload('quote')}><Wallet className="size-4" />{t('uploadQuote')}</Button>,
    canProduce && phase === 'production' && <Button key="d" size="sm" variant="outline" onClick={() => setUpload('design')}><Shirt className="size-4" />{t('sendDesign')}</Button>,
    measurements.length > 0 && <Button key="m" size="sm" variant="outline" loading={busy} onClick={() => act(() => api('documents.sendMeasurements', { project_id: order.id }))}><Ruler className="size-4" />{t('sendMeasurements')}</Button>,
    canFinance && ['deposit', 'production', 'completed'].includes(phase) && <Button key="i" size="sm" variant="outline" onClick={() => setUpload('invoice')}><FileText className="size-4" />{t('uploadInvoice')}</Button>,
  ].filter(Boolean);

  const visible = documents.filter((d) => showOld || d.status !== 'superseded').slice().reverse();
  const old = documents.filter((d) => d.status === 'superseded').length;

  return (
    <div className="max-w-4xl space-y-4">
      {issue.length > 0 && <div className="flex flex-wrap gap-2">{issue}</div>}
      <ErrorText code={error} />
      {visible.length === 0 ? <Empty>{t('noDocuments')}</Empty> : visible.map((d) => (
        <StaffDoc key={d.id} doc={d} files={files} onSign={() => setSignDoc(d)} onRespond={() => setRespond(d)}
          onWithdraw={() => { if (confirm(t('confirmWithdraw'))) act(() => api('documents.withdraw', { id: d.id })); }}
          canWithdraw={d.kind !== 'receipt' && (!['quote', 'invoice'].includes(d.kind) || canFinance)} />
      ))}
      {old > 0 && (
        <button onClick={() => setShowOld(!showOld)} className="text-xs font-medium text-brand hover:underline">
          {showOld ? t('hideOld') : `${t('showOld')} (${old})`}
        </button>
      )}
      <DocUploadModal kind={upload} order={order} files={files} onClose={() => setUpload(null)} onDone={() => { setUpload(null); reload(); }} />
      <DeviceSign doc={signDoc} order={order} onClose={() => setSignDoc(null)} onDone={reload} />
      <RespondModal doc={respond} onClose={() => setRespond(null)} onDone={() => { setRespond(null); reload(); }} />
    </div>
  );
}

function StaffDoc({ doc, files, onSign, onRespond, onWithdraw, canWithdraw }) {
  const { t, dateTime, money, num } = useI18n();
  const Icon = docIcon[doc.kind] || FileText;
  const open = OPEN.includes(doc.status);
  const signable = doc.status === 'pending' || (doc.kind === 'quote' && doc.status === 'discount_requested');
  const image = doc.file_id && files.find((f) => f.id === doc.file_id && /^image\//.test(f.mime || ''));
  const s = doc.snapshot || {};
  return (
    <Card className={cx('p-4', doc.status === 'superseded' && 'opacity-60')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-paper-2 text-brand"><Icon className="size-5" /></span>
          <div>
            <div className="font-semibold">{t(`doc_${doc.kind}`)} <span className="num muted text-xs">v{doc.version}</span>{doc.reference && <span className="ltr muted ms-2 text-xs">{doc.reference}</span>}</div>
            <div className="muted text-xs">{dateTime(doc.created_at)}{doc.created_by_name && ` · ${doc.created_by_name}`}</div>
          </div>
        </div>
        <Badge tone={docTone[doc.status]}>{t(`docst_${doc.status}`)}</Badge>
      </div>

      <div className="mt-3 space-y-2 text-sm">
        {doc.total != null && (
          <div className="num flex flex-wrap gap-x-5 gap-y-1">
            {doc.subtotal != null && <span><span className="muted">{t('subtotal')}:</span> {money(doc.subtotal, false, 2)}</span>}
            <span><span className="muted">{t('total')}:</span> <b>{money(doc.total, false, 2)}</b></span>
            {doc.deposit_percent > 0 && <span><span className="muted">{t('deposit')}:</span> {num(doc.deposit_percent)}%</span>}
          </div>
        )}
        {doc.kind === 'brief' && s.items && <p className="muted">{s.items.map((i) => `${i.item} × ${num(i.qty)}`).join(' · ')}</p>}
        {doc.kind === 'receipt' && s.items && <p>{s.items.map((i) => `${i.item}${i.color ? ` (${i.color})` : ''} × ${num(i.qty)}`).join(' · ')}</p>}
        {doc.kind === 'measurements' && s.rows && <SizeSummary rows={s.rows} />}
        {image && <img src={image.url} alt="" className="max-h-60 rounded-lg border border-line" />}
        {doc.note && <p className="rounded-md bg-paper-2/70 px-3 py-2 whitespace-pre-wrap">{doc.note}</p>}
        {doc.client_note && (
          <p className="flex items-start gap-2 rounded-md border-s-2 border-danger bg-danger-soft/50 px-3 py-2 whitespace-pre-wrap">
            <MessageSquareWarning className="mt-0.5 size-4 shrink-0 text-danger" />
            <span>{doc.signer_name && <b>{doc.signer_name}: </b>}{doc.client_note}</span>
          </p>
        )}
        <SignatureView doc={doc} />
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {doc.file_id && <FileActions file={{ id: doc.file_id, name: doc.file_name, mime: doc.file_mime }} urlFor={staffFileUrl} label={doc.file_name || t('view')} />}
        {signable && <Button size="sm" variant="outline" onClick={onSign}><PenLine className="size-4" />{t('signOnDevice')}</Button>}
        {doc.status === 'pending' && !['receipt', 'invoice'].includes(doc.kind) && <Button size="sm" variant="ghost" onClick={onRespond}><MessageSquareWarning className="size-4" />{t('recordAnswer')}</Button>}
        {open && canWithdraw && <Button size="sm" variant="ghost" onClick={onWithdraw}><Undo2 className="size-4" />{t('withdraw')}</Button>}
      </div>
    </Card>
  );
}

function RespondModal({ doc, onClose, onDone }) {
  const { t } = useI18n();
  const [decision, setDecision] = useState('changes');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (doc) { setDecision(doc.kind === 'quote' ? 'discount' : 'changes'); setNote(''); setError(null); } }, [doc]);
  if (!doc) return null;
  return (
    <Modal open title={t('recordAnswer')} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(setBusy, setError, async () => { await api('documents.respond', { id: doc.id, decision, note }); onDone(); }); }}>
        {doc.kind === 'quote' && (
          <Field label={t('decision')}>
            <Select value={decision} onChange={(e) => setDecision(e.target.value)}>
              <option value="discount">{t('respond_discount')}</option>
              <option value="changes">{t('respond_discuss')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('customerSaid')}><Textarea value={note} onChange={(e) => setNote(e.target.value)} required autoFocus /></Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" variant="brand" loading={busy}>{t('save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- order details (items) editor

const blankLine = () => ({ item: '', catalog_fabric_id: null, fabric: '', fabric_code: '', color: '', branding: '', qty: 1, notes: '' });
const pick = ({ item, catalog_fabric_id, fabric, fabric_code, color, branding, qty, notes }) =>
  ({ item, catalog_fabric_id, fabric, fabric_code, color, branding, qty, notes });

export function FlowItems({ order, items, files, reload }) {
  const { t, num } = useI18n();
  const { canCrm } = useAuth();
  const catalog = useLoad(() => api('catalog.list'), []);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const editable = canCrm && EDITABLE_PHASES.includes(order.phase);
  const signed = ['brief_signed', 'quoted'].includes(order.phase);
  const fabrics = catalog.data?.fabrics || [];
  const catalogs = catalog.data?.catalogs || [];
  const list = draft || items;
  const totalQty = list.reduce((s, i) => s + Number(i.qty || 0), 0);

  const set = (i, patch) => setDraft(draft.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const chooseFabric = (i, value) => {
    if (value === '') return set(i, { catalog_fabric_id: null, fabric: '', fabric_code: '' });
    if (value === 'other') return set(i, { catalog_fabric_id: null, fabric: draft[i].fabric || ' ', fabric_code: '' });
    const f = fabrics.find((x) => x.id === Number(value));
    set(i, { catalog_fabric_id: f.id, fabric: f.name, fabric_code: f.code });
  };
  async function save() {
    if (signed && !confirm(t('confirmResetSignature'))) return;
    await run(setBusy, setError, async () => {
      await api('projects.save', {
        id: order.id, name: order.name, status: order.status, manager_id: order.manager_id, start_date: order.start_date?.slice(0, 10),
        due_date: order.due_date?.slice(0, 10), notes: order.notes, items: draft.map((r) => ({ ...r, fabric: r.fabric?.trim() })),
      });
      setDraft(null); reload();
    });
  }

  return (
    <div className="space-y-6">
      {signed && editable && !draft && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-soft px-4 py-3 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" />{t('itemsSignedWarn')}</div>
      )}
      {!EDITABLE_PHASES.includes(order.phase) && (
        <div className="rounded-lg bg-paper-2 px-4 py-3 text-sm text-muted">{t('itemsLockedHint')}</div>
      )}
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-paper-2/60 text-xs text-muted">
            <tr>
              <th className="w-8 px-3 py-2.5" />
              {['item', 'fabric', 'color', 'branding', 'qty', 'notes'].map((k) => <th key={k} className="px-3 py-2.5 text-start font-semibold">{t(k)}</th>)}
              {draft && <th className="w-8" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {list.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-muted">{t('noItemsYet')}</td></tr>}
            {list.map((it, i) => {
              const cat = fabrics.find((f) => f.id === it.catalog_fabric_id);
              const img = cat?.image_url || it.image_url;
              return (
                <tr key={it.id || `n${i}`} className="align-top">
                  <td className="px-3 py-2">
                    {img ? <img src={img} alt="" className="size-9 rounded-md border border-line object-cover" /> : <span className="block size-9 rounded-md bg-paper-2" />}
                  </td>
                  {draft ? (
                    <>
                      <td className="px-2 py-2"><Input value={it.item} onChange={(e) => set(i, { item: e.target.value })} placeholder={t('itemPlaceholder')} className="h-9 min-w-36" /></td>
                      <td className="space-y-1 px-2 py-2">
                        <Select value={it.catalog_fabric_id || (it.fabric ? 'other' : '')} onChange={(e) => chooseFabric(i, e.target.value)} className="h-9 min-w-48">
                          <option value="">{t('chooseFabric')}</option>
                          {catalogs.map((c) => (
                            <optgroup key={c.id} label={c.name}>
                              {fabrics.filter((f) => f.catalog_id === c.id).map((f) => <option key={f.id} value={f.id}>{f.code} — {f.name}</option>)}
                            </optgroup>
                          ))}
                          <option value="other">{t('otherFabric')}</option>
                        </Select>
                        {!it.catalog_fabric_id && it.fabric && (
                          <Input value={it.fabric.trimStart()} onChange={(e) => set(i, { fabric: e.target.value || ' ' })} placeholder={t('fabric')} className="h-9" />
                        )}
                        {cat?.colors && <div className="muted px-1 text-[11px]">{t('colors')}: {cat.colors}</div>}
                      </td>
                      <td className="px-2 py-2"><Input value={it.color || ''} onChange={(e) => set(i, { color: e.target.value })} className="h-9 min-w-24" /></td>
                      <td className="px-2 py-2"><Input value={it.branding || ''} onChange={(e) => set(i, { branding: e.target.value })} placeholder={t('brandingPlaceholder')} className="h-9 min-w-32" /></td>
                      <td className="px-2 py-2"><Input type="number" min="1" value={it.qty} onChange={(e) => set(i, { qty: e.target.value })} className="num h-9 w-20" /></td>
                      <td className="px-2 py-2"><Textarea value={it.notes || ''} onChange={(e) => set(i, { notes: e.target.value })} className="min-h-9 min-w-40 py-1.5" rows={1} /></td>
                      <td className="py-2"><button onClick={() => setDraft(draft.filter((_, j) => j !== i))} className="rounded p-1.5 text-muted hover:text-danger" aria-label={t('delete')}><Trash2 className="size-4" /></button></td>
                    </>
                  ) : (
                    <>
                      <td className="px-3 py-2.5 font-medium">{it.item}</td>
                      <td className="px-3 py-2.5">{it.fabric}{it.fabric_code && <span className="ltr muted ms-1.5 rounded bg-paper-2 px-1 text-xs">{it.fabric_code}</span>}{it.composition && <div className="muted text-xs">{it.composition}</div>}</td>
                      <td className="px-3 py-2.5">{it.color}</td>
                      <td className="px-3 py-2.5">{it.branding}</td>
                      <td className="num px-3 py-2.5 font-semibold">{num(it.qty)}</td>
                      <td className="muted px-3 py-2.5 text-xs whitespace-pre-wrap">{it.notes}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
          {list.length > 0 && (
            <tfoot className="border-t border-line bg-paper-2/40 text-sm font-semibold">
              <tr><td colSpan={5} className="px-3 py-2.5">{t('totalPieces')}</td><td className="num px-3 py-2.5">{num(totalQty)}</td><td colSpan={2} /></tr>
            </tfoot>
          )}
        </table>
      </Card>
      <ErrorText code={error} />
      {editable && (
        <div className="flex flex-wrap justify-end gap-2">
          {draft ? (
            <>
              <Button variant="outline" onClick={() => setDraft([...draft, blankLine()])} className="me-auto"><Plus className="size-4" />{t('addItem')}</Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>{t('cancel')}</Button>
              <Button variant="brand" loading={busy} onClick={save}>{t('save')}</Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setDraft(items.length ? items.map(pick) : [blankLine()])}><PenLine className="size-4" />{t('editItems')}</Button>
          )}
        </div>
      )}
      <BriefImages order={order} files={files} editable={editable} reload={reload} />
    </div>
  );
}

function BriefImages({ order, files, editable, reload }) {
  const { t } = useI18n();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const images = files.filter((f) => f.stage === 'brief');
  const { open: openFile, viewer } = useFileViewer(staffFileUrl);
  const add = (list) => run(setBusy, setError, async () => {
    for (const f of list) await uploadFile(order.id, f, 'brief');
    reload();
  });
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-display font-bold">{t('referenceImages')}</h3>
          <p className="muted text-xs">{t('referenceImagesHint')}</p>
        </div>
        {editable && (
          <Button size="sm" variant="outline" loading={busy} onClick={() => input.current?.click()}><ImagePlus className="size-4" />{t('addImages')}</Button>
        )}
        <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} />
      </div>
      <ErrorText code={error} />
      {images.length === 0 ? <p className="muted text-sm">{t('none')}</p> : (
        <div className="flex flex-wrap gap-3">
          {images.map((f) => (
            <div key={f.id} className="group relative">
              {f.url ? <button type="button" onClick={() => openFile(f)}><img src={f.url} alt={f.name} className="size-28 rounded-lg border border-line object-cover" /></button>
                : <button onClick={() => openFile(f)} className="flex size-28 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-paper-2 p-2 text-center text-xs"><FileText className="size-6 text-muted" /><span className="line-clamp-2">{f.name}</span></button>}
              {editable && (
                <button onClick={async () => { if (confirm(t('confirmDelete'))) { await api('files.delete', { id: f.id }); reload(); } }}
                  className="absolute end-1 top-1 hidden rounded-full bg-ink/80 p-1 text-white group-hover:block" aria-label={t('delete')}><X className="size-3.5" /></button>
              )}
            </div>
          ))}
        </div>
      )}
      {viewer}
    </section>
  );
}

// ---------------------------------------------------------------- deliveries (ready → receipt → signed)

export function FlowDeliveries({ order, deliveries, documents, remaining, reload }) {
  const { t, num, date, dateTime } = useI18n();
  const { canProduce, isAdmin } = useAuth();
  const [ready, setReady] = useState(false);
  const [signDoc, setSignDoc] = useState(null);
  const [error, setError] = useState(null);
  const left = remaining.reduce((s, r) => s + Math.max(0, r.remaining), 0);
  const unpaid = order.total != null && order.balance > 0.005 && !order.credit_allowed;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-display font-bold"><Truck className="size-4 rtl:-scale-x-100" />{t('deliveries')}</h3>
        {canProduce && order.phase === 'production' && left > 0 && (
          <Button size="sm" variant="brand" onClick={() => setReady(true)}><PackageCheck className="size-4" />{t('markReady')}</Button>
        )}
      </div>
      {unpaid && deliveries.some((d) => d.status === 'ready') && (
        <div className="flex items-start gap-2 rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{t('deliveryBlocked')}</div>
      )}
      <ErrorText code={error} />
      {deliveries.length === 0 ? <Empty>{t('noDeliveries')}</Empty> : (
        <ul className="space-y-3">
          {deliveries.map((d) => {
            const receipt = documents.find((x) => x.id === d.receipt_id);
            return (
              <Card key={d.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 font-semibold">
                      <span className="num">{num(d.qty)} {t('pcs')}</span>
                      <Badge tone={d.status === 'delivered' ? 'moss' : 'amber'}>{t(`dlv_${d.status}`)}</Badge>
                      {d.all_ready && <Badge tone="sky">{t('fullDelivery')}</Badge>}
                    </div>
                    <div className="muted mt-0.5 text-xs">
                      {d.status === 'delivered' ? `${t('deliveredOn')} ${date(d.delivered_on)}` : `${t('readySince')} ${dateTime(d.created_at)}`}
                      {d.qc_by_name && ` · ${t('qcBy')} ${d.qc_by_name}`}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {receipt?.status === 'pending' && (
                      <Button size="sm" variant="outline" disabled={unpaid} onClick={() => setSignDoc(receipt)}><PenLine className="size-4" />{t('signReceipt')}</Button>
                    )}
                    {(d.status === 'ready' || isAdmin) && (
                      <Button size="icon" variant="ghost" aria-label={t('delete')}
                        onClick={() => { if (confirm(t('confirmCancelDelivery'))) run(() => {}, setError, async () => { await api('deliveries.delete', { id: d.id }); reload(); }); }}>
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                </div>
                {d.items?.length > 0 && <p className="mt-2 text-sm">{d.items.map((i) => `${i.item} × ${num(i.qty)}`).join(' · ')}</p>}
                {d.notes && <p className="muted mt-1 text-xs">{d.notes}</p>}
                {receipt && <SignatureView doc={receipt} className="mt-3" />}
              </Card>
            );
          })}
        </ul>
      )}
      <ReadyModal open={ready} order={order} remaining={remaining} onClose={() => setReady(false)} onDone={() => { setReady(false); reload(); }} />
      <DeviceSign doc={signDoc} order={order} onClose={() => setSignDoc(null)} onDone={reload} />
    </section>
  );
}

function ReadyModal({ open, order, remaining, onClose, onDone }) {
  const { t, num } = useI18n();
  const [all, setAll] = useState(true);
  const [qty, setQty] = useState({});
  const [qc, setQc] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (open) { setAll(true); setQty({}); setQc(false); setNotes(''); setError(null); } }, [open]);
  if (!open) return null;
  const rows = remaining.filter((r) => r.remaining > 0);
  const picked = all ? rows.reduce((s, r) => s + r.remaining, 0) : Object.values(qty).reduce((s, v) => s + Number(v || 0), 0);

  return (
    <Modal open title={t('markReady')} onClose={onClose} width="max-w-xl">
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        run(setBusy, setError, async () => {
          await api('deliveries.ready', {
            project_id: order.id, all_ready: all, qc_confirmed: qc, notes,
            items: all ? [] : Object.entries(qty).map(([id, n]) => ({ order_item_id: Number(id), qty: Number(n || 0) })),
          });
          onDone();
        });
      }}>
        <div className="grid grid-cols-2 gap-2">
          {[[true, t('readyAll')], [false, t('readyPartial')]].map(([v, label]) => (
            <button type="button" key={label} onClick={() => setAll(v)}
              className={cx('rounded-lg border px-3 py-2.5 text-sm font-medium', all === v ? 'border-brand bg-brand text-white' : 'border-line hover:bg-paper-2')}>{label}</button>
          ))}
        </div>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>{r.item}{r.color && <span className="muted"> · {r.color}</span>}<span className="muted num block text-xs">{t('remaining')}: {num(r.remaining)}</span></span>
              {all ? <span className="num font-semibold">{num(r.remaining)}</span>
                : <Input type="number" min="0" max={r.remaining} value={qty[r.id] ?? ''} onChange={(e) => setQty({ ...qty, [r.id]: e.target.value })} className="num h-9 w-24" />}
            </li>
          ))}
        </ul>
        <Field label={t('notes')}><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-14" /></Field>
        <label className="flex items-start gap-2 rounded-lg bg-paper-2 px-3 py-2.5 text-sm">
          <input type="checkbox" checked={qc} onChange={(e) => setQc(e.target.checked)} className="mt-0.5 size-4 accent-brand" />
          <span><b>{t('qcConfirm')}</b><span className="muted block text-xs">{t('qcConfirmHint')}</span></span>
        </label>
        <ErrorText code={error} />
        <div className="flex items-center justify-between gap-2">
          <span className="num text-sm">{num(picked)} {t('pcs')}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" variant="brand" loading={busy} disabled={!qc || picked <= 0}><Check className="size-4" />{t('confirmReady')}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- payment proof

export function ProofPicker({ order, value, onChange }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [name, setName] = useState(value?.name || null);
  return (
    <div>
      <label className={cx('flex cursor-pointer items-center gap-3 rounded-lg border-2 border-dashed px-3 py-3 text-sm',
        value ? 'border-moss bg-moss-soft/40' : 'border-line hover:border-peri')}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : value ? <CheckCircle2 className="size-4 text-moss" /> : <UploadCloud className="size-4 text-muted" />}
        <span className="min-w-0 truncate">{name || t('attachProof')}</span>
        <input type="file" hidden accept="image/*,application/pdf" onChange={(e) => {
          const f = e.target.files[0]; e.target.value = '';
          if (!f) return;
          run(setBusy, setError, async () => { const { file } = await uploadFile(order.id, f, 'payment'); setName(file.name); onChange(file.id); });
        }} />
      </label>
      <ErrorText code={error} />
    </div>
  );
}

// ---------------------------------------------------------------- returns

export function Returns({ order, returns, items, team, reload }) {
  const { t, date, num } = useI18n();
  const [edit, setEdit] = useState(null);
  const [status, setStatus] = useState(null);
  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="muted text-sm">{t('returnsHint')}</p>
        <Button size="sm" variant="brand" onClick={() => setEdit({ reason: 'measurements', items: [{ item: '', qty: 1 }] })}><Plus className="size-4" />{t('newReturn')}</Button>
      </div>
      {returns.length === 0 ? <Empty>{t('noReturns')}</Empty> : returns.map((r) => (
        <Card key={r.id} className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{t(`ret_${r.reason}`)}</span>
                <Badge tone={retTone[r.status]}>{t(`retst_${r.status}`)}</Badge>
              </div>
              <div className="muted mt-0.5 text-xs">
                {date(r.created_at)}{r.created_by_name && ` · ${r.created_by_name}`}
                {r.assigned_name && ` · ${t('assignedTo')}: ${r.assigned_name}`}
                {r.due_date && ` · ${t('dueDate')}: ${date(r.due_date)}`}
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEdit({ ...r, due_date: r.due_date?.slice(0, 10) })}><PenLine className="size-4" />{t('edit')}</Button>
              <Button size="sm" variant="outline" onClick={() => setStatus(r)}>{t('updateStatus')}</Button>
            </div>
          </div>
          <p className="mt-2 text-sm whitespace-pre-wrap">{r.description}</p>
          {r.items?.length > 0 && <p className="mt-1 text-sm">{r.items.map((i) => `${i.item} × ${num(i.qty)}${i.note ? ` (${i.note})` : ''}`).join(' · ')}</p>}
          {r.files?.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {r.files.map((f) => <FileActions key={f.id} file={f} urlFor={staffFileUrl} />)}
            </div>
          )}
          {r.action_taken && <p className="mt-2 rounded-md bg-moss-soft/50 px-3 py-2 text-sm"><b>{t('actionTaken')}:</b> {r.action_taken}</p>}
        </Card>
      ))}
      <ReturnModal value={edit} order={order} items={items} team={team} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />
      <ReturnStatusModal value={status} onClose={() => setStatus(null)} onDone={() => { setStatus(null); reload(); }} />
    </div>
  );
}

function ReturnModal({ value, order, items, team, onClose, onDone }) {
  const { t } = useI18n();
  const [f, setF] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (value) { setF({ ...value, items: value.items?.length ? value.items : [{ item: '', qty: 1 }] }); setPhotos([]); setError(null); } }, [value]);
  if (!value || !f) return null;
  const setLine = (i, patch) => setF({ ...f, items: f.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const itemNames = [...new Set(items.map((i) => (i.color ? `${i.item} — ${i.color}` : i.item)))];

  return (
    <Modal open title={f.id ? t('editReturn') : t('newReturn')} onClose={onClose} width="max-w-2xl">
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        run(setBusy, setError, async () => {
          const { return: r } = await api('returns.save', { ...f, project_id: order.id });
          for (const p of photos) await uploadFile(order.id, p, 'return', { return_id: r.id });
          onDone();
        });
      }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('reason')}>
            <Select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>
              {RETURN_REASONS.map((r) => <option key={r} value={r}>{t(`ret_${r}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('assignedTo')}>
            <Select value={f.assigned_to || ''} onChange={(e) => setF({ ...f, assigned_to: e.target.value || null })}>
              <option value="">{t('productionTeam')}</option>
              {team.map((u) => <option key={u.id} value={u.id}>{u.name} · {t(`role_${u.role}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('dueDate')}><Input type="date" value={f.due_date || ''} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        </div>
        <Field label={t('returnDescription')}><Textarea value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} required /></Field>
        <div className="space-y-2">
          <span className="block text-xs font-semibold uppercase tracking-wider text-muted">{t('returnedPieces')}</span>
          <datalist id="ret-items">{itemNames.map((n) => <option key={n} value={n} />)}</datalist>
          {f.items.map((l, i) => (
            <div key={i} className="flex gap-2">
              <Input list="ret-items" value={l.item} onChange={(e) => setLine(i, { item: e.target.value })} placeholder={t('item')} className="h-9 flex-1" />
              <Input type="number" min="1" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className="num h-9 w-20" />
              <Input value={l.note || ''} onChange={(e) => setLine(i, { note: e.target.value })} placeholder={t('employeeOrNote')} className="h-9 flex-1" />
              <button type="button" onClick={() => setF({ ...f, items: f.items.filter((_, j) => j !== i) })} className="px-1 text-muted hover:text-danger" aria-label={t('delete')}><Trash2 className="size-4" /></button>
            </div>
          ))}
          <Button type="button" size="sm" variant="ghost" onClick={() => setF({ ...f, items: [...f.items, { item: '', qty: 1 }] })}><Plus className="size-4" />{t('addLine')}</Button>
        </div>
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2.5 text-sm hover:border-peri">
          <ImagePlus className="size-4 text-muted" />{photos.length ? photos.map((p) => p.name).join(', ') : t('attachPhotos')}
          <input type="file" multiple hidden accept="image/*,application/pdf" onChange={(e) => setPhotos([...e.target.files])} />
        </label>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" variant="brand" loading={busy}>{t('save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ReturnStatusModal({ value, onClose, onDone }) {
  const { t } = useI18n();
  const [status, setStatus] = useState('in_progress');
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (value) { setStatus(value.status === 'open' ? 'in_progress' : value.status); setAction(value.action_taken || ''); setError(null); } }, [value]);
  if (!value) return null;
  return (
    <Modal open title={t('updateStatus')} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(setBusy, setError, async () => { await api('returns.update', { id: value.id, status, action_taken: action }); onDone(); }); }}>
        <Field label={t('status')}>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            {RETURN_STATUSES.map((s) => <option key={s} value={s}>{t(`retst_${s}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('actionTaken')} hint={['resolved', 'rejected'].includes(status) ? t('required') : undefined}>
          <Textarea value={action} onChange={(e) => setAction(e.target.value)} required={['resolved', 'rejected'].includes(status)} />
        </Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" variant="brand" loading={busy}>{t('save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

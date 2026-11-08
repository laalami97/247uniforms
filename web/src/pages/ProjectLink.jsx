import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertTriangle, Check, CheckCircle2, Clock, Download, FileText, MessageSquare, PenLine, Plus, Ruler, Send, Shirt,
  Truck, Upload, Package, Paperclip, Wallet,
} from 'lucide-react';
import { api, ApiError } from '../api.js';
import { useI18n } from '../i18n.jsx';
import {
  Badge, Button, Card, ErrorText, Field, Input, Modal, Progress, Spinner, Textarea, cx, stepTone, useLoad,
} from '../components/ui.jsx';
import { LangToggle, Logo } from '../components/Shell.jsx';
import { FileActions, useFileViewer } from '../components/FileViewer.jsx';
import { CustomerMeetings } from '../components/Booking.jsx';
import { Toaster, announce, useLive, useLiveEvent } from '../components/Live.jsx';
import { SignModal, SignatureView } from '../components/SignaturePad.jsx';
import { MEASURE_FIELDS, MeasureGrid, PhaseStepper, SizeSummary, docTone, fmtSize, isSystem, parsePaste, systemText } from '../components/Flow.jsx';

const SIGNER_KEY = 'u247_signer';
const OPEN = ['pending', 'discount_requested', 'changes_requested'];
const docIcon = { brief: FileText, quote: Wallet, design: Shirt, measurements: Ruler, invoice: FileText, receipt: Truck };

// The one link a customer gets for an order: sign documents, follow progress, talk to the team.
export default function ProjectLink() {
  const { token } = useParams();
  const { t } = useI18n();
  const { data, loading, error, reload } = useLoad(() => api('link.get', { token }), [token]);
  const [tab, setTab] = useState('overview');
  const [signer, setSignerState] = useState(() => localStorage.getItem(SIGNER_KEY) || '');
  const setSigner = (n) => { if (n) { localStorage.setItem(SIGNER_KEY, n); setSignerState(n); } };
  useLive(() => api('link.realtime', { token }), token);
  useLiveEvent((e) => {
    if (e.name === 'changed' && !e.mine && e.channel) announce({ title: t('liveUpdatedTitle'), body: t('liveUpdatedBody') });
  }, [t]);

  const header = (
    <div className="mx-auto flex max-w-4xl items-center justify-between px-5 py-4">
      <Logo light />
      <LangToggle className="text-white/90 hover:bg-white/10" />
    </div>
  );

  if (loading && !data) return <div className="min-h-dvh bg-paper"><header className="brand-gradient">{header}</header><Spinner /></div>;
  if (error || !data) {
    return (
      <div className="min-h-dvh bg-paper">
        <header className="brand-gradient">{header}</header>
        <div className="mx-auto max-w-md px-5 py-20 text-center">
          <h1 className="font-display text-2xl font-bold">{t('trackNotFound')}</h1>
          <p className="muted mt-2 text-sm">{t('trackNotFoundHint')}</p>
        </div>
      </div>
    );
  }

  const { project: p } = data;
  const ctx = { token, data, reload, signer, setSigner };
  const actionDocs = data.documents.filter((d) => OPEN.includes(d.status));
  const tabs = [
    ['overview', t('overview'), actionDocs.length],
    ['items', t('items')],
    ['measurements', t('measurements')],
    ['discussion', t('discussion')],
    ['meetings', t('meetings')],
    ['files', t('files')],
  ];

  return (
    <div className="min-h-dvh bg-paper pb-16">
      <header className="brand-gradient text-white">
        {header}
        <div className="mx-auto max-w-4xl px-5 pt-4 pb-7">
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/65">{p.company_name}</div>
          <h1 className="font-display mt-1 text-2xl font-bold sm:text-3xl">{p.name}</h1>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/80">
            <span className="num ltr">{p.number}</span>
            {p.contact_name && <span>{t('contact')}: {p.contact_name}</span>}
            {p.manager_name && <span>{t('accountManager')}: {p.manager_name}</span>}
          </div>
          <PhaseStepper phase={p.phase} light className="mt-7" />
        </div>
      </header>

      <nav className="sticky top-0 z-20 border-b border-line bg-paper/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-3">
          {tabs.map(([k, label, n]) => (
            <button key={k} onClick={() => setTab(k)}
              className={cx('relative shrink-0 px-3 py-3 text-sm font-medium', tab === k ? 'text-ink' : 'text-muted hover:text-ink')}>
              {label}
              {n > 0 && <span className="num ms-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">{n}</span>}
              {tab === k && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-brand" />}
            </button>
          ))}
        </div>
      </nav>

      <main className="mx-auto max-w-4xl space-y-6 px-4 pt-6 sm:px-5">
        {tab === 'overview' && <Overview {...ctx} actionDocs={actionDocs} goto={setTab} />}
        {tab === 'items' && <ItemsView items={data.items} />}
        {tab === 'measurements' && <MeasurementsView {...ctx} />}
        {tab === 'discussion' && <Discussion {...ctx} />}
        {tab === 'meetings' && <LinkMeetings token={token} contact={p.contact_name} />}
        {tab === 'files' && <FilesView {...ctx} />}
      </main>
      <Toaster />
    </div>
  );
}

// ---------------------------------------------------------------- meetings

function LinkMeetings({ token, contact }) {
  const { data, loading, error, reload } = useLoad(() => api('link.meetings', { token }), [token]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorText code={error.code} />;
  return (
    <CustomerMeetings data={data} reload={reload} defaults={{ contact_name: contact || '' }}
      loadSlots={(kind) => api('link.slots', { token, kind })}
      onBook={(f) => api('link.book', { token, ...f })}
      onCancel={(id, reason) => api('link.cancelMeeting', { token, id, reason })} />
  );
}

// ---------------------------------------------------------------- overview

function Overview({ data, actionDocs, goto, ...ctx }) {
  const { t } = useI18n();
  const signed = data.documents.filter((d) => d.status === 'signed').reverse();
  const { project: p } = data;
  return (
    <>
      {actionDocs.length > 0 ? (
        <section className="rise space-y-4">
          <h2 className="font-display flex items-center gap-2 text-lg font-bold"><PenLine className="size-5 text-accent" />{t('needsYou')}</h2>
          {actionDocs.map((d) => <DocCard key={d.id} doc={d} data={data} goto={goto} {...ctx} />)}
        </section>
      ) : (
        <Card className="rise flex items-center gap-3 p-5">
          <CheckCircle2 className="size-6 shrink-0 text-moss" />
          <div>
            <div className="font-semibold">{t(p.phase === 'completed' ? 'linkAllDone' : 'linkNothingToSign')}</div>
            <div className="muted text-sm">{t('linkNothingHint')}</div>
          </div>
        </Card>
      )}

      {data.money && <MoneyCard money={data.money} phase={p.phase} />}
      {(p.phase === 'production' || p.phase === 'completed') && <StagesCard stages={data.stages} />}
      {data.deliveries.length > 0 && <DeliveriesCard deliveries={data.deliveries} />}

      {signed.length > 0 && (
        <section className="rise-2 space-y-3">
          <h2 className="font-display text-lg font-bold">{t('signedDocuments')}</h2>
          {signed.map((d) => <SignedDoc key={d.id} doc={d} data={data} token={ctx.token} />)}
        </section>
      )}
    </>
  );
}

function DocHead({ doc, children }) {
  const { t, date } = useI18n();
  const Icon = docIcon[doc.kind] || FileText;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-paper-2 text-brand"><Icon className="size-5" /></span>
        <div>
          <div className="font-semibold">{t(`doc_${doc.kind}`)}{doc.version > 1 && <span className="num muted ms-1.5 text-xs">v{doc.version}</span>}</div>
          <div className="muted text-xs">{date(doc.created_at)}{doc.reference && <span className="ltr"> · {doc.reference}</span>}</div>
        </div>
      </div>
      <div className="flex items-center gap-2">{children}<Badge tone={docTone[doc.status]}>{t(`docst_${doc.status}`)}</Badge></div>
    </div>
  );
}

function DocCard({ doc, data, token, reload, signer, setSigner, goto }) {
  const { t, lang } = useI18n();
  const [signing, setSigning] = useState(false);
  const [respond, setRespond] = useState(null);
  const money = data.money;
  const unpaid = doc.kind === 'receipt' && money && !money.credit_allowed && money.balance > 0.009;
  const canSign = doc.status === 'pending' || (doc.kind === 'quote' && doc.status === 'discount_requested');
  const canRespond = doc.status === 'pending' && doc.kind !== 'receipt' && doc.kind !== 'invoice';
  const respondOptions = doc.kind === 'quote' ? ['discount', 'discuss'] : ['changes'];

  async function sign({ name, signature }) {
    await api('link.sign', { token, document_id: doc.id, name, signature });
    setSigner(name);
    reload();
  }

  return (
    <Card className="overflow-hidden">
      <div className={cx('h-1', doc.status === 'pending' ? 'brand-gradient' : doc.status === 'changes_requested' ? 'bg-danger' : 'bg-accent')} />
      <div className="space-y-4 p-5">
        <DocHead doc={doc} />
        {doc.note && <p className="rounded-lg bg-paper-2/70 px-3 py-2 text-sm whitespace-pre-wrap">{doc.note}</p>}
        <DocBody doc={doc} data={data} token={token} goto={goto} />

        {doc.status !== 'pending' && doc.client_note && (
          <div className="rounded-lg border border-line px-3 py-2 text-sm">
            <div className="muted mb-0.5 flex items-center gap-1.5 text-xs"><Clock className="size-3.5" />{t('awaitingTeam')}</div>
            <p className="whitespace-pre-wrap">{doc.client_note}</p>
          </div>
        )}
        {unpaid && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-soft px-3 py-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" />{t('receiptNeedsPayment')}
          </div>
        )}

        {(canSign || canRespond) && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            {canSign && (
              <Button variant="brand" onClick={() => setSigning(true)} disabled={unpaid}>
                <PenLine className="size-4" />{t(`signAction_${doc.kind}`)}
              </Button>
            )}
            {canRespond && respondOptions.map((o) => (
              <Button key={o} variant="outline" onClick={() => setRespond(o)}>{t(`respond_${o}`)}</Button>
            ))}
          </div>
        )}
      </div>

      <SignModal open={signing} onClose={() => setSigning(false)} onSign={sign} defaultName={signer}
        title={t(`signAction_${doc.kind}`)}
        agreement={doc.kind === 'brief' ? t('signAgreeTerms') : t(`signAgree_${doc.kind}`)}>
        <p className="muted text-sm">{t(`doc_${doc.kind}`)} — <span className="num ltr">{data.project.number}</span></p>
      </SignModal>
      <RespondModal open={!!respond} decision={respond} doc={doc} token={token} signer={signer}
        onClose={() => setRespond(null)} onDone={(n) => { setSigner(n); setRespond(null); reload(); }} />
    </Card>
  );
}

function DocBody({ doc, data, token, goto }) {
  const { t, lang, money, num } = useI18n();
  const fileOf = (id) => data.files.find((f) => f.id === id);
  const file = doc.file_id ? (fileOf(doc.file_id) || { id: doc.file_id, name: doc.file_name, mime: doc.file_mime }) : null;

  if (doc.kind === 'brief') {
    const s = doc.snapshot || {};
    const terms = doc.terms?.[lang] || doc.terms?.en || data.terms?.[lang];
    const images = (s.files || []).map((f) => fileOf(f.id) || f);
    return (
      <div className="space-y-4">
        <BriefItems items={s.items || []} />
        {images.length > 0 && <Gallery files={images} token={token} />}
        {terms && (
          <details className="group rounded-lg border border-line" open>
            <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">{t('termsTitle')}</summary>
            <div className="max-h-72 overflow-y-auto border-t border-line px-3 py-3 text-sm leading-relaxed whitespace-pre-wrap">{terms}</div>
          </details>
        )}
      </div>
    );
  }
  if (doc.kind === 'quote' || doc.kind === 'invoice') {
    const vat = doc.subtotal != null && doc.total != null ? doc.total - doc.subtotal : null;
    return (
      <div className="space-y-3">
        <dl className="grid gap-2 rounded-lg bg-paper-2/60 p-4 text-sm sm:grid-cols-2">
          {doc.subtotal != null && <Row k={t('subtotal')} v={money(doc.subtotal)} />}
          {vat != null && <Row k={`${t('vat')} ${num(doc.vat_rate ?? 5)}%`} v={money(vat)} />}
          {doc.total != null && <Row k={t('total')} v={money(doc.total)} strong />}
          {doc.kind === 'quote' && doc.deposit_percent > 0 && (
            <Row k={`${t('deposit')} ${num(doc.deposit_percent)}%`} v={money((doc.total * doc.deposit_percent) / 100)} />
          )}
        </dl>
        {file && <FileButton file={file} token={token} label={t(doc.kind === 'quote' ? 'openQuotePdf' : 'openInvoicePdf')} />}
      </div>
    );
  }
  if (doc.kind === 'design') {
    return file ? (
      <div className="space-y-3">
        {file.url && <img src={file.url} alt={file.name} className="max-h-[28rem] w-full rounded-lg border border-line bg-white object-contain" />}
        <FileButton file={file} token={token} />
      </div>
    ) : null;
  }
  if (doc.kind === 'measurements') {
    const rows = doc.snapshot?.rows || [];
    return (
      <div className="space-y-3">
        <p className="text-sm">{t('measurementsSignHint')} <span className="num font-semibold">({num(rows.length)} {t('people')})</span></p>
        <SizeSummary rows={rows} />
        <Button variant="ghost" size="sm" onClick={() => goto('measurements')}><Ruler className="size-4" />{t('reviewTable')}</Button>
      </div>
    );
  }
  if (doc.kind === 'receipt') {
    const s = doc.snapshot || {};
    return (
      <div className="space-y-2">
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {(s.items || []).map((it, i) => (
            <li key={i} className="flex justify-between gap-3 px-3 py-2">
              <span>{it.item}{it.color && <span className="muted"> · {it.color}</span>}</span>
              <span className="num font-semibold">{num(it.qty)}</span>
            </li>
          ))}
        </ul>
        <p className="text-sm font-medium">{t('totalPieces')}: <span className="num">{num(s.qty || 0)}</span>{s.all_ready && <Badge tone="moss" className="ms-2">{t('fullDelivery')}</Badge>}</p>
      </div>
    );
  }
  return null;
}

const Row = ({ k, v, strong }) => (
  <div className="flex justify-between gap-3"><dt className="muted">{k}</dt><dd className={cx('num', strong && 'font-bold')}>{v}</dd></div>
);

function BriefItems({ items }) {
  const { t, num } = useI18n();
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-sm">
        <thead className="bg-paper-2/60 text-xs text-muted">
          <tr>{['item', 'fabric', 'color', 'branding', 'qty'].map((k) => <th key={k} className="px-3 py-2 text-start font-semibold">{t(k)}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {items.map((it, i) => (
            <tr key={it.id || i} className="align-top">
              <td className="px-3 py-2 font-medium">{it.item}{it.notes && <div className="muted text-xs font-normal whitespace-pre-wrap">{it.notes}</div>}</td>
              <td className="px-3 py-2">{it.fabric}{it.fabric_code && <div className="muted ltr text-xs">{it.fabric_code}</div>}</td>
              <td className="px-3 py-2">{it.color}</td>
              <td className="px-3 py-2">{it.branding}</td>
              <td className="num px-3 py-2 font-semibold">{num(it.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Gallery({ files, token }) {
  const { open, viewer } = useFileViewer(linkFileUrl(token));
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f) => f.url
        ? <button key={f.id} type="button" onClick={() => open(f)}><img src={f.url} alt={f.name} className="size-24 rounded-lg border border-line object-cover" /></button>
        : <FileButton key={f.id} file={f} token={token} />)}
      {viewer}
    </div>
  );
}

const linkFileUrl = (token) => (f, inline) => api('link.fileUrl', { token, file_id: f.id, inline }).then((r) => r.url);

// View in the page (PDF/images) with a separate download button.
function FileButton({ file, token, label }) {
  return <FileActions file={file} urlFor={linkFileUrl(token)} label={label} />;
}

function RespondModal({ open, decision, doc, token, signer, onClose, onDone }) {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  const [name, setName] = useState(signer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (open) { setNote(''); setName(signer); setError(null); } }, [open, signer]);
  if (!open) return null;
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api('link.respond', { token, document_id: doc.id, decision: decision === 'discount' ? 'discount' : 'changes', note, name });
      onDone(name.trim());
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }
  return (
    <Modal open title={t(`respond_${decision}`)} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t(`respondNote_${decision}`)}><Textarea value={note} onChange={(e) => setNote(e.target.value)} required autoFocus /></Field>
        <Field label={t('yourName')}><Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" loading={busy}><Send className="size-4" />{t('send')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function SignedDoc({ doc, data, token }) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  return (
    <Card className="p-4">
      <button className="block w-full text-start" onClick={() => setOpen(!open)}><DocHead doc={doc} /></button>
      {open && <div className="mt-4 space-y-4"><DocBody doc={doc} data={data} token={token} goto={() => {}} /></div>}
      <SignatureView doc={doc} className="mt-3" />
      {!open && <button onClick={() => setOpen(true)} className="mt-2 text-xs font-medium text-brand hover:underline">{t('showDetails')}</button>}
    </Card>
  );
}

// ---------------------------------------------------------------- progress & money

function MoneyCard({ money: m, phase }) {
  const { t, money } = useI18n();
  const paidPct = m.total > 0 ? Math.min(1, m.paid / m.total) : 0;
  return (
    <Card className="rise-1 p-5">
      <h2 className="font-display mb-4 flex items-center gap-2 text-lg font-bold"><Wallet className="size-5 text-brand" />{t('payments')}</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat k={t('total')} v={money(m.total)} />
        <Stat k={t('paid')} v={money(m.paid)} tone="text-moss" />
        <Stat k={t('balance')} v={money(m.balance)} tone={m.balance > 0.009 ? 'text-accent' : 'text-moss'} />
      </div>
      <div className="mt-4"><Progress value={paidPct} /></div>
      {phase === 'deposit' && m.deposit_due - m.paid > 0.009 && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-soft px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" />{t('depositDueNote')} <span className="num font-semibold">{money(m.deposit_due - m.paid)}</span>
        </p>
      )}
    </Card>
  );
}

const Stat = ({ k, v, tone }) => (
  <div><div className="muted text-xs">{k}</div><div className={cx('num font-display text-xl font-bold', tone)}>{v}</div></div>
);

function StagesCard({ stages }) {
  const { t, date } = useI18n();
  const done = stages.filter((s) => s.status === 'done').length;
  return (
    <Card className="rise-2 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display flex items-center gap-2 text-lg font-bold"><Package className="size-5 text-brand" />{t('productionProgress')}</h2>
        <span className="num muted text-sm">{done}/{stages.length}</span>
      </div>
      <Progress value={stages.length ? done / stages.length : 0} />
      <ol className="mt-5 space-y-3">
        {stages.map((s) => (
          <li key={s.stage} className="flex items-center gap-3">
            <span className={cx('flex size-7 shrink-0 items-center justify-center rounded-full',
              s.status === 'done' ? 'bg-moss text-white' : s.status === 'in_progress' ? 'brand-gradient text-white' : 'border border-line bg-card text-muted')}>
              {s.status === 'done' ? <Check className="size-3.5" /> : <span className="size-1.5 rounded-full bg-current" />}
            </span>
            <span className={cx('flex-1 text-sm', s.status === 'pending' && 'text-muted')}>{t(`st_${s.stage}`)}</span>
            <span className="muted text-xs">{s.completed_at ? date(s.completed_at) : s.due_date ? `${t('due')} ${date(s.due_date)}` : ''}</span>
            <Badge tone={stepTone[s.status]}>{t(`ss_${s.status}`)}</Badge>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function DeliveriesCard({ deliveries }) {
  const { t, date, num } = useI18n();
  return (
    <Card className="rise-2 p-5">
      <h2 className="font-display mb-3 flex items-center gap-2 text-lg font-bold"><Truck className="size-5 text-brand" />{t('deliveries')}</h2>
      <ul className="divide-y divide-line">
        {deliveries.map((d, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
            <span>
              <span className="num font-semibold">{num(d.qty)}</span> {t('pcs')}
              {d.all_ready && <Badge tone="moss" className="ms-2">{t('fullDelivery')}</Badge>}
              {d.items?.length > 0 && <span className="muted block text-xs">{d.items.map((it) => `${it.item} × ${num(it.qty)}`).join(' · ')}</span>}
            </span>
            <span className="flex items-center gap-2">
              {d.delivered_on && <span className="muted text-xs">{date(d.delivered_on)}</span>}
              <Badge tone={d.status === 'delivered' ? 'moss' : 'amber'}>{t(`dlv_${d.status}`)}</Badge>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ItemsView({ items }) {
  const { t } = useI18n();
  return (
    <Card className="rise p-5">
      <h2 className="font-display mb-3 text-lg font-bold">{t('items')}</h2>
      <BriefItems items={items} />
    </Card>
  );
}

// ---------------------------------------------------------------- measurements

function MeasurementsView({ token, data, reload }) {
  const { t } = useI18n();
  const locked = data.measurementsLocked;
  const [rows, setRows] = useState(data.measurements);
  const [dirty, setDirty] = useState(false);
  const [paste, setPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (!dirty) setRows(data.measurements); }, [data.measurements, dirty]);

  const change = (r) => { setRows(r); setDirty(true); setSaved(false); };
  async function save() {
    setBusy(true); setError(null);
    try {
      await api('link.measurements', { token, rows: rows.map(({ id, ...r }) => r), replace: true });
      setDirty(false); setSaved(true); reload();
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <section className="rise space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">{t('measurements')}</h2>
          <p className="muted text-sm">{locked ? t('measurementsLockedHint') : t('measurementsEditHint')}</p>
        </div>
        {!locked && (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPaste(true)}><Upload className="size-4" />{t('pasteFromExcel')}</Button>
            <Button variant="outline" size="sm" onClick={() => change([...rows, { qty: 1 }])}><Plus className="size-4" />{t('addPerson')}</Button>
          </div>
        )}
      </div>
      <SizeSummary rows={rows} />
      <MeasureGrid rows={rows} edit={!locked} onChange={change} />
      <ErrorText code={error} />
      {!locked && (dirty || saved) && (
        <div className="sticky bottom-3 flex items-center justify-between gap-3 rounded-xl border border-line bg-card px-4 py-3 shadow-lg">
          <span className="text-sm">{saved ? <span className="text-moss">{t('measurementsSaved')}</span> : t('unsavedChanges')}</span>
          {dirty && <Button variant="brand" loading={busy} onClick={save}><Check className="size-4" />{t('saveMeasurements')}</Button>}
        </div>
      )}
      <PasteModal open={paste} onClose={() => setPaste(false)} onRows={(r) => { change([...rows, ...r]); setPaste(false); }} />
    </section>
  );
}

function PasteModal({ open, onClose, onRows }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const rows = parsePaste(text);
  return (
    <Modal open={open} onClose={onClose} title={t('pasteFromExcel')} width="max-w-2xl">
      <div className="space-y-3">
        <p className="muted text-sm">{t('pasteHint')}</p>
        <p className="ltr rounded-md bg-paper-2 px-3 py-2 text-start text-xs text-ink-2">{MEASURE_FIELDS.map((k) => t(k)).join(' ⇥ ')}</p>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} className="ltr min-h-48 font-mono text-xs" />
        <div className="flex items-center justify-between">
          <span className="num muted text-sm">{rows.length} {t('people')}</span>
          <Button disabled={!rows.length} onClick={() => { onRows(rows); setText(''); }}>{t('addRows')}</Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- discussion & files

function Discussion({ token, data, reload, signer, setSigner }) {
  const { t, dateTime } = useI18n();
  const [body, setBody] = useState('');
  const [name, setName] = useState(signer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function send(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api('link.comment', { token, name, body });
      setSigner(name.trim()); setBody(''); reload();
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }
  return (
    <section className="rise space-y-4">
      <h2 className="font-display flex items-center gap-2 text-lg font-bold"><MessageSquare className="size-5 text-brand" />{t('discussion')}</h2>
      <Card className="divide-y divide-line">
        {data.comments.length === 0 && <p className="muted p-5 text-center text-sm">{t('noComments')}</p>}
        {data.comments.map((c) => isSystem(c.body) ? (
          <div key={c.id} className="flex items-center gap-2 px-5 py-2 text-xs text-muted">
            <span className="size-1.5 shrink-0 rounded-full bg-peri" />
            <span className="flex-1">{systemText(c.body, t)}</span>
            <span className="shrink-0">{dateTime(c.created_at)}</span>
          </div>
        ) : (
          <div key={c.id} className={cx('px-5 py-3', c.user_role === 'guest' && 'bg-paper-2/40')}>
            <div className="mb-1 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold">{c.user_name}{c.user_role !== 'guest' && <Badge tone="sky" className="ms-2">{t('team247')}</Badge>}</span>
              <span className="muted">{dateTime(c.created_at)}</span>
            </div>
            <p className="text-sm whitespace-pre-wrap">{c.body}</p>
          </div>
        ))}
      </Card>
      <Card className="p-4">
        <form onSubmit={send} className="space-y-3">
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('writeMessage')} required />
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t('yourName')} className="min-w-48 flex-1"><Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></Field>
            <Button type="submit" loading={busy}><Send className="size-4" />{t('send')}</Button>
          </div>
          <ErrorText code={error} />
        </form>
      </Card>
    </section>
  );
}

function FilesView({ token, data, reload }) {
  const { t, date } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function upload(e) {
    const list = [...e.target.files];
    e.target.value = '';
    setBusy(true); setError(null);
    try {
      for (const file of list) {
        const mime = file.type || 'application/octet-stream';
        const { uploadUrl, key } = await api('link.uploadUrl', { token, name: file.name, mime, size: file.size });
        const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': mime }, body: file });
        if (!put.ok) throw new ApiError('upload_failed', put.status);
        await api('link.registerFile', { token, name: file.name, key, size: file.size, mime });
      }
      reload();
    } catch (err) { setError(err.code || 'upload_failed'); } finally { setBusy(false); }
  }
  return (
    <section className="rise space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display flex items-center gap-2 text-lg font-bold"><Paperclip className="size-5 text-brand" />{t('files')}</h2>
        <label className={cx('inline-flex cursor-pointer items-center gap-2 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2', busy && 'pointer-events-none opacity-60')}>
          {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Upload className="size-4" />}
          {t('uploadFiles')}
          <input type="file" multiple className="hidden" onChange={upload} />
        </label>
      </div>
      <ErrorText code={error} />
      <Card className="divide-y divide-line">
        {data.files.length === 0 && <p className="muted p-5 text-center text-sm">{t('noFiles')}</p>}
        {data.files.map((f) => (
          <div key={f.id} className="flex items-center gap-3 px-4 py-3">
            {f.url ? <img src={f.url} alt="" className="size-11 rounded-md border border-line object-cover" />
              : <span className="flex size-11 items-center justify-center rounded-md bg-paper-2"><FileText className="size-5 text-muted" /></span>}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{f.name}</div>
              <div className="muted text-xs">{t(`fst_${f.stage}`)} · {date(f.created_at)} · <span className="ltr">{fmtSize(f.size)}</span></div>
            </div>
            <FileButton file={f} token={token} label={t('view')} />
          </div>
        ))}
      </Card>
    </section>
  );
}

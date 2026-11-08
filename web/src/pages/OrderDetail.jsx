import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Pencil, Plus, CalendarDays, Building2, Check, RotateCcw, Send, FileText, Download, Trash2, Play,
  UploadCloud, Lock, Loader2, UserRound, Link2, Repeat, ClipboardPaste, ThumbsUp, MessageSquareWarning, Truck,
  Wallet, AlertTriangle, Info, Briefcase, Eye,
} from 'lucide-react';
import { api, fileUrl, uploadFile } from '../api.js';
import { canPreview, useFileViewer } from '../components/FileViewer.jsx';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import {
  Avatar, Badge, Button, Card, CopyButton, Empty, ErrorText, Field, Input, Modal, Progress, Select, Spinner, Textarea,
  approvalTone, fabricTone, projectTone, stepTone, useLoad, cx, STAGES,
} from '../components/ui.jsx';
import { RecordMeetings } from './Meetings.jsx';
import { ItemsTable, TotalsBox, blankItem, calcTotals } from '../components/Items.jsx';
import { MEASURE_FIELDS, MEASURE_NUM, PhaseStepper, fmtSize, isSystem, parsePaste, phaseTone, systemText } from '../components/Flow.jsx';
import { Documents, FlowDeliveries, FlowItems, NextAction, ProofPicker, Returns } from '../components/OrderFlow.jsx';
import { ORDER_STATUSES } from './Projects.jsx';

const PAY_METHODS = ['transfer', 'cash', 'card', 'cheque'];
const FILE_STAGES = ['brief', 'quote', 'design', 'fabric', 'cutting', 'stitching', 'branding', 'qc', 'delivery', 'invoice', 'payment', 'return', 'client'];
const MONEY_STAGES = ['quote', 'invoice', 'payment'];

const today = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- order edit

function OrderForm({ open, order, team, contacts = [], companyContacts = [], onClose, onSaved }) {
  const { t } = useI18n();
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (open) setF({
      name: order.name, status: order.status, manager_id: order.manager_id || '', notes: order.notes || '',
      start_date: order.start_date?.slice(0, 10) || '', due_date: order.due_date?.slice(0, 10) || '',
      contact_id: order.contact_id || '', contact_ids: contacts.map((c) => c.id),
    });
  }, [open, order, contacts]);
  if (!open) return null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api('projects.save', { id: order.id, ...f }); onSaved(); onClose(); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }
  return (
    <Modal open title={t('editOrder')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('orderName')}><Input value={f.name || ''} onChange={set('name')} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('status')}>
            <Select value={f.status} onChange={set('status')}>
              {ORDER_STATUSES.map((s) => <option key={s} value={s}>{t(`status_${s}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('manager')}>
            <Select value={f.manager_id} onChange={set('manager_id')}>
              <option value="">{t('none')}</option>
              {team.filter((u) => u.role !== 'production').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
          <Field label={t('startDate')}><Input type="date" value={f.start_date} onChange={set('start_date')} /></Field>
          <Field label={t('dueDate')}><Input type="date" value={f.due_date} onChange={set('due_date')} /></Field>
        </div>
        {companyContacts.length > 0 && (
          <>
            <Field label={t('mainContact')}>
              <Select value={f.contact_id} onChange={set('contact_id')}>
                <option value="">{t('none')}</option>
                {companyContacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.title ? ` · ${c.title}` : ''}</option>)}
              </Select>
            </Field>
            <Field label={t('projectContacts')} hint={t('projectContactsHint')}>
              <div className="flex flex-wrap gap-2">
                {companyContacts.map((c) => {
                  const on = f.contact_ids?.includes(c.id) || String(c.id) === String(f.contact_id);
                  return (
                    <button type="button" key={c.id}
                      onClick={() => setF({ ...f, contact_ids: on ? f.contact_ids.filter((x) => x !== c.id) : [...(f.contact_ids || []), c.id] })}
                      className={cx('rounded-full border px-3 py-1 text-xs', on ? 'border-brand bg-brand text-white' : 'border-line hover:bg-paper-2')}>
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </Field>
          </>
        )}
        <Field label={t('notes')}><Textarea value={f.notes} onChange={set('notes')} /></Field>
        <ErrorText code={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" variant="brand" loading={busy}>{t('save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- stages

function DesignReview({ stage, staff, reload }) {
  const { t, dateTime } = useI18n();
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const review = async (decision) => {
    setBusy(decision); setError(null);
    try { await api('stages.review', { id: stage.id, decision, feedback }); setFeedback(''); reload(); }
    catch (err) { setError(err.code); } finally { setBusy(null); }
  };
  const submit = async () => {
    setBusy('submit'); setError(null);
    try { await api('stages.submitDesign', { id: stage.id }); reload(); }
    catch (err) { setError(err.code); } finally { setBusy(null); }
  };
  const inReview = stage.approval === 'in_review';

  return (
    <div className="mt-3 rounded-lg border border-line bg-paper-2/50 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted">{t('designApproval')}:</span>
        <Badge tone={approvalTone[stage.approval || 'none']}>{t(`ap_${stage.approval || 'none'}`)}</Badge>
        {stage.reviewed_at && <span className="text-xs text-muted">{dateTime(stage.reviewed_at)}</span>}
      </div>
      {stage.client_feedback && (
        <p className="mt-2 whitespace-pre-wrap rounded-md border-s-2 border-danger bg-white px-3 py-2">{stage.client_feedback}</p>
      )}
      {staff && stage.approval !== 'approved' && (
        <div className="mt-3 flex flex-wrap gap-2">
          {!inReview && <Button size="sm" variant="brand" loading={busy === 'submit'} onClick={submit}><Send className="size-3.5 rtl:-scale-x-100" />{t('sendDesign')}</Button>}
          <Button size="sm" variant="outline" loading={busy === 'approved'} onClick={() => review('approved')}><Check className="size-3.5" />{t('approveOnBehalf')}</Button>
        </div>
      )}
      {!staff && inReview && (
        <div className="mt-3 space-y-2">
          <Textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={t('feedbackPlaceholder')} className="min-h-16 bg-white" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="brand" loading={busy === 'approved'} onClick={() => review('approved')}><ThumbsUp className="size-3.5" />{t('approve')}</Button>
            <Button size="sm" variant="outline" loading={busy === 'changes_requested'} onClick={() => review('changes_requested')}><MessageSquareWarning className="size-3.5" />{t('requestChanges')}</Button>
          </div>
        </div>
      )}
      <div className="mt-2"><ErrorText code={error} /></div>
    </div>
  );
}

function StageRow({ stage, index, staff, canEdit = staff, flow2, team, reload, last }) {
  const { t, date } = useI18n();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const set = async (patch, key) => {
    setBusy(key); setError(null);
    try { await api('stages.update', { id: stage.id, ...patch }); reload(); }
    catch (err) { setError(err.code); } finally { setBusy(null); }
  };
  const done = stage.status === 'done';
  const active = stage.status === 'in_progress';
  const design = stage.stage === 'design';

  return (
    <li className="relative flex gap-4 pb-6">
      {!last && <span className={cx('absolute start-[15px] top-9 bottom-0 w-0.5', done ? 'bg-moss' : 'bg-line')} />}
      <span className={cx('relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ring-4 ring-paper',
        done ? 'bg-moss text-white' : active ? 'brand-gradient text-white' : 'bg-card text-muted border border-line')}>
        {done ? <Check className="size-4" /> : <span className="num">{index + 1}</span>}
      </span>
      <Card className={cx('min-w-0 flex-1 p-4', active && 'border-peri')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="font-display font-bold">{t(`st_${stage.stage}`)}</h3>
            <Badge tone={stepTone[stage.status]}>{t(`ss_${stage.status}`)}</Badge>
          </div>
          {canEdit && !(design && !done) && (
            <div className="flex gap-1.5">
              {stage.status === 'pending' && <Button size="sm" variant="outline" loading={busy === 'start'} onClick={() => set({ status: 'in_progress' }, 'start')}><Play className="size-3.5 rtl:-scale-x-100" />{t('start')}</Button>}
              {active && <Button size="sm" variant="brand" loading={busy === 'done'} onClick={() => set({ status: 'done' }, 'done')}><Check className="size-3.5" />{t('markDone')}</Button>}
              {done && <Button size="sm" variant="ghost" loading={busy === 'reopen'} onClick={() => set({ status: 'in_progress' }, 'reopen')}><RotateCcw className="size-3.5" />{t('reopen')}</Button>}
            </div>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {stage.started_at && <span>{t('started')}: {date(stage.started_at)}</span>}
          {stage.completed_at && <span>{t('completed')}: {date(stage.completed_at)}</span>}
          {!staff && stage.due_date && <span>{t('dueDate')}: {date(stage.due_date)}</span>}
        </div>
        {canEdit && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Select value={stage.assignee_id || ''} onChange={(e) => set({ assignee_id: e.target.value || null }, 'assign')} className="h-9">
              <option value="">{t('assignee')}: {t('none')}</option>
              {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
            <Input type="date" value={stage.due_date?.slice(0, 10) || ''} onChange={(e) => set({ due_date: e.target.value }, 'due')} className="h-9" aria-label={t('dueDate')} />
          </div>
        )}
        {design && !flow2 && <DesignReview stage={stage} staff={staff} reload={reload} />}
        {design && flow2 && stage.approval && stage.approval !== 'none' && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">{t('designApproval')}:</span>
            <Badge tone={approvalTone[stage.approval]}>{t(`ap_${stage.approval}`)}</Badge>
            {stage.client_feedback && <span className="text-ink-2">{stage.client_feedback}</span>}
          </div>
        )}
        {error && <div className="mt-2"><ErrorText code={error} /></div>}
      </Card>
    </li>
  );
}

// ---------------------------------------------------------------- measurements

function Measurements({ projectId, rows, locked, canEdit, reload }) {
  const { t, num } = useI18n();
  const [draft, setDraft] = useState(rows);
  const [dirty, setDirty] = useState(false);
  const [paste, setPaste] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { setDraft(rows); setDirty(false); }, [rows]);
  const edit = canEdit && !locked;

  const set = (i, k, v) => { setDraft(draft.map((r, j) => (j === i ? { ...r, [k]: v } : r))); setDirty(true); };
  async function save(list = draft, replace = false) {
    setBusy(true); setError(null);
    try {
      const valid = list.filter((r) => String(r.employee || '').trim());
      const removed = rows.filter((r) => !list.some((x) => x.id === r.id));
      for (const r of removed) await api('measurements.delete', { id: r.id });
      if (valid.length) await api('measurements.save', { project_id: projectId, rows: valid, replace });
      setPaste(null); reload();
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  const summary = {};
  for (const r of draft) {
    const k = [r.item, r.size].filter(Boolean).join(' · ') || t('none');
    summary[k] = (summary[k] || 0) + Number(r.qty || 1);
  }
  const cell = 'w-full min-w-14 rounded border border-transparent bg-transparent px-1.5 py-1 text-sm hover:border-line focus:border-peri focus:bg-white focus:outline-none';

  return (
    <div className="space-y-4">
      {locked
        ? <div className="flex items-center gap-2 rounded-lg bg-amber-soft px-4 py-3 text-sm text-amber"><Lock className="size-4" />{t('measurementsLocked')}</div>
        : <div className="flex items-center gap-2 rounded-lg bg-sky-soft px-4 py-3 text-sm text-sky"><Info className="size-4" />{t('measurementsHint')}</div>}

      {Object.keys(summary).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(summary).map(([k, n]) => (
            <span key={k} className="rounded-full border border-line bg-card px-3 py-1 text-xs"><span className="font-medium">{k}</span> <span className="num text-muted">× {num(n)}</span></span>
          ))}
        </div>
      )}

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-paper-2/60 text-xs text-muted">
            <tr>
              {MEASURE_FIELDS.map((k) => <th key={k} className="px-2 py-2.5 text-start font-semibold whitespace-nowrap">{t(k)}</th>)}
              {edit && <th className="w-8" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {draft.length === 0 && <tr><td colSpan={MEASURE_FIELDS.length + 1} className="px-4 py-8 text-center text-muted">{t('noMeasurements')}</td></tr>}
            {draft.map((r, i) => (
              <tr key={r.id || `n${i}`}>
                {MEASURE_FIELDS.map((k) => (
                  <td key={k} className="px-1 py-0.5">
                    {edit
                      ? <input className={cx(cell, MEASURE_NUM.includes(k) && 'num w-16', k === 'employee' && 'min-w-32 font-medium')}
                          type={MEASURE_NUM.includes(k) ? 'number' : 'text'} step="0.5" value={r[k] ?? ''} onChange={(e) => set(i, k, e.target.value)} />
                      : <div className={cx('px-1.5 py-1 whitespace-nowrap', MEASURE_NUM.includes(k) && 'num', k === 'employee' && 'font-medium')}>{r[k] ?? ''}</div>}
                  </td>
                ))}
                {edit && (
                  <td>
                    <button onClick={() => { setDraft(draft.filter((_, j) => j !== i)); setDirty(true); }} className="rounded p-1 text-muted hover:text-danger" aria-label={t('delete')}>
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ErrorText code={error} />
      {edit && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => { setDraft([...draft, { qty: 1 }]); setDirty(true); }}><Plus className="size-4" />{t('addRow')}</Button>
          <Button variant="outline" size="sm" onClick={() => setPaste({ text: '', replace: false })}><ClipboardPaste className="size-4" />{t('pasteExcel')}</Button>
          <Button variant="brand" size="sm" className="ms-auto" disabled={!dirty} loading={busy && !paste} onClick={() => save()}>{t('save')}</Button>
        </div>
      )}

      {paste && (
        <Modal open title={t('pasteExcel')} width="max-w-2xl" onClose={() => setPaste(null)}>
          <div className="space-y-3">
            <p className="text-sm text-muted">{t('pasteHint')}</p>
            <p className="ltr rounded-md bg-paper-2 px-3 py-2 text-start text-xs text-ink-2">{MEASURE_FIELDS.map((k) => t(k)).join(' ⇥ ')}</p>
            <Textarea value={paste.text} onChange={(e) => setPaste({ ...paste, text: e.target.value })} className="ltr min-h-48 font-mono text-xs" />
            <div className="flex items-center justify-between gap-3 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={paste.replace} onChange={(e) => setPaste({ ...paste, replace: e.target.checked })} className="size-4 accent-brand" />
                {t('pasteReplace')}
              </label>
              <span className="num text-muted">{parsePaste(paste.text).length} {t('rowsDetected')}</span>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPaste(null)}>{t('cancel')}</Button>
              <Button variant="brand" loading={busy} disabled={!parsePaste(paste.text).length}
                onClick={async () => {
                  setBusy(true); setError(null);
                  try { await api('measurements.save', { project_id: projectId, rows: parsePaste(paste.text), replace: paste.replace }); setPaste(null); reload(); }
                  catch (err) { setError(err.code); setPaste(null); } finally { setBusy(false); }
                }}>{t('import')}</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- fabric

function Fabrics({ projectId, fabrics, admin, reload }) {
  const { t, num, money } = useI18n();
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api('fabrics.save', { ...form, project_id: projectId }); setForm(null); reload(); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }
  const totalCost = fabrics.reduce((s, f) => s + Number(f.meters || 0) * Number(f.cost_per_meter || 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button size="sm" variant="brand" onClick={() => setForm({ status: 'needed' })}><Plus className="size-4" />{t('addFabric')}</Button></div>
      {fabrics.length === 0 ? <Empty>{t('noFabrics')}</Empty> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-paper-2/60 text-xs text-muted">
              <tr>
                <th className="px-4 py-2.5 text-start font-semibold">{t('fabric')}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t('color')}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t('supplier')}</th>
                <th className="px-4 py-2.5 text-end font-semibold">{t('meters')}</th>
                {admin && <th className="px-4 py-2.5 text-end font-semibold">{t('costPerMeter')}</th>}
                <th className="px-4 py-2.5 text-end font-semibold">{t('status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {fabrics.map((f) => (
                <tr key={f.id} className="cursor-pointer hover:bg-paper-2/40" onClick={() => setForm({ ...f })}>
                  <td className="px-4 py-3"><div className="font-medium">{f.fabric}</div>{f.code && <div className="ltr text-start text-xs text-muted">{f.code}</div>}</td>
                  <td className="px-4 py-3">{f.color}</td>
                  <td className="px-4 py-3">{f.supplier}</td>
                  <td className="num px-4 py-3 text-end">{f.meters != null ? num(f.meters) : ''}</td>
                  {admin && <td className="num px-4 py-3 text-end">{f.cost_per_meter != null ? money(f.cost_per_meter, false, 2) : ''}</td>}
                  <td className="px-4 py-3 text-end"><Badge tone={fabricTone[f.status]}>{t(`fs_${f.status}`)}</Badge></td>
                </tr>
              ))}
            </tbody>
            {admin && totalCost > 0 && (
              <tfoot className="border-t border-line bg-paper-2/40 font-semibold">
                <tr><td colSpan={4} className="px-4 py-2.5">{t('fabricCost')}</td><td className="num px-4 py-2.5 text-end">{money(totalCost, false, 2)}</td><td /></tr>
              </tfoot>
            )}
          </table>
        </Card>
      )}
      {form && (
        <Modal open title={form.id ? t('edit') : t('addFabric')} onClose={() => setForm(null)}>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('fabric')} className="col-span-2"><Input value={form.fabric || ''} onChange={set('fabric')} required /></Field>
              <Field label={t('fabricCode')}><Input value={form.code || ''} onChange={set('code')} /></Field>
              <Field label={t('color')}><Input value={form.color || ''} onChange={set('color')} /></Field>
              <Field label={t('supplier')}><Input value={form.supplier || ''} onChange={set('supplier')} /></Field>
              <Field label={t('meters')}><Input type="number" step="0.1" value={form.meters ?? ''} onChange={set('meters')} className="num" /></Field>
              {admin && <Field label={t('costPerMeter')}><Input type="number" step="0.01" value={form.cost_per_meter ?? ''} onChange={set('cost_per_meter')} className="num" /></Field>}
              <Field label={t('status')}>
                <Select value={form.status} onChange={set('status')}>
                  {['needed', 'ordered', 'received'].map((s) => <option key={s} value={s}>{t(`fs_${s}`)}</option>)}
                </Select>
              </Field>
            </div>
            <Field label={t('notes')}><Textarea value={form.notes || ''} onChange={set('notes')} className="min-h-16" /></Field>
            <ErrorText code={error} />
            <div className="flex justify-between gap-2">
              {form.id ? <Button type="button" variant="danger" size="sm" onClick={async () => { if (confirm(t('confirmDelete'))) { await api('fabrics.delete', { id: form.id }); setForm(null); reload(); } }}><Trash2 className="size-4" /></Button> : <span />}
              <div className="flex gap-2">
                <Button type="button" variant="ghost" onClick={() => setForm(null)}>{t('cancel')}</Button>
                <Button type="submit" variant="brand" loading={busy}>{t('save')}</Button>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- payments & deliveries

function Money({ order, payments, deliveries, documents = [], remainingItems = [], canSell, staff, reload }) {
  const { open: openFile, viewer } = useFileViewer((f, inline) => fileUrl(f.id, inline));
  const { t, money, num, date } = useI18n();
  const [pay, setPay] = useState(null);
  const [deliv, setDeliv] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const showMoney = order.total != null;
  const blocked = showMoney && order.balance > 0.005 && !order.credit_allowed;
  const remaining = Math.max(0, (order.total_qty || 0) - (order.delivered_qty || 0));
  const depositDue = showMoney ? Math.max(0, order.total * (order.deposit_percent || 0) / 100 - order.paid) : 0;
  const flow2 = order.flow2;

  async function submit(e, action, body, close) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api(action, { ...body, project_id: order.id }); close(); reload(); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <>
    {viewer}
    <div className="grid gap-6 lg:grid-cols-2">
      {showMoney && (
        <section className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            {[[t('total'), order.total, ''], [t('paid'), order.paid, 'text-moss'], [t('balance'), order.balance, order.balance > 0.005 ? 'text-danger' : 'text-moss']].map(([l, v, c]) => (
              <Card key={l} className="p-4">
                <div className="text-xs text-muted">{l}</div>
                <div className={cx('num mt-1 font-display text-lg font-bold', c)}>{money(v, false, 2)}</div>
              </Card>
            ))}
          </div>
          {depositDue > 0.005 && (
            <div className="flex items-center justify-between rounded-lg bg-accent-soft px-4 py-3 text-sm text-accent">
              <span>{t('depositDue')} ({num(order.deposit_percent)}%)</span><span className="num font-semibold">{money(depositDue, false, 2)}</span>
            </div>
          )}
          <Card>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h3 className="flex items-center gap-2 font-display font-bold"><Wallet className="size-4" />{t('payments')}</h3>
              {canSell && <Button size="sm" variant="outline" onClick={() => setPay({ method: 'transfer', paid_on: today(), amount: order.balance > 0 ? order.balance.toFixed(2) : '' })}><Plus className="size-4" />{t('addPayment')}</Button>}
            </div>
            {payments.length === 0 ? <div className="px-4 py-6 text-center text-sm text-muted">{t('noPayments')}</div> : (
              <ul className="divide-y divide-line">
                {payments.map((p) => (
                  <li key={p.id} className={cx('flex items-center gap-3 px-4 py-3 text-sm', canSell && 'cursor-pointer hover:bg-paper-2/40')}
                    onClick={() => canSell && setPay({ ...p, paid_on: p.paid_on?.slice(0, 10) })}>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{t(`pm_${p.method}`)}{p.reference && <span className="ltr ms-2 inline-block text-xs text-muted">{p.reference}</span>}</div>
                      <div className="text-xs text-muted">{date(p.paid_on)}{p.created_by_name && ` · ${p.created_by_name}`}</div>
                    </div>
                    {p.file_id && (
                      <button onClick={(e) => { e.stopPropagation(); openFile({ id: p.file_id, name: p.file_name }); }} className="flex items-center gap-1 text-xs text-brand hover:underline">
                        <FileText className="size-3.5" />{t('proof')}
                      </button>
                    )}
                    <span className="num font-semibold text-moss">{money(p.amount, false, 2)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      )}

      <section className="space-y-4">
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium">{t('delivered')}</span>
            <span className="num text-muted">{num(order.delivered_qty)}/{num(order.total_qty)} {t('pcs')}</span>
          </div>
          <Progress value={order.total_qty ? order.delivered_qty / order.total_qty : 0} />
        </Card>
        {blocked && staff && !flow2 && (
          <div className="flex items-start gap-2 rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />{t('deliveryBlocked')}
          </div>
        )}
        {showMoney && order.credit_allowed && order.balance > 0.005 && staff && (
          <div className="flex items-center gap-2 rounded-lg bg-sky-soft px-4 py-3 text-sm text-sky"><Info className="size-4" />{t('creditCustomer')}</div>
        )}
        {flow2 ? <FlowDeliveries order={order} deliveries={deliveries} documents={documents} remaining={remainingItems} reload={reload} /> : (
        <Card>
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h3 className="flex items-center gap-2 font-display font-bold"><Truck className="size-4 rtl:-scale-x-100" />{t('deliveries')}</h3>
            {staff && remaining > 0 && <Button size="sm" variant="outline" disabled={blocked} onClick={() => setDeliv({ qty: remaining, delivered_on: today() })}><Plus className="size-4" />{t('addDelivery')}</Button>}
          </div>
          {deliveries.length === 0 ? <div className="px-4 py-6 text-center text-sm text-muted">{t('noDeliveries')}</div> : (
            <ul className="divide-y divide-line">
              {deliveries.map((d) => (
                <li key={d.id} className="group flex items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{date(d.delivered_on)}</div>
                    {(d.notes || d.created_by_name) && <div className="text-xs text-muted">{[d.notes, d.created_by_name].filter(Boolean).join(' · ')}</div>}
                  </div>
                  <span className="num font-semibold">{num(d.qty)} {t('pcs')}</span>
                  {staff && (
                    <button onClick={async () => { if (confirm(t('confirmDelete'))) { await api('deliveries.delete', { id: d.id }); reload(); } }}
                      className="text-muted opacity-0 hover:text-danger group-hover:opacity-100" aria-label={t('delete')}><Trash2 className="size-3.5" /></button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        )}
      </section>

      {pay && (
        <Modal open title={pay.id ? t('edit') : t('addPayment')} onClose={() => { setPay(null); setError(null); }}>
          <form onSubmit={(e) => submit(e, 'payments.save', pay, () => setPay(null))} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('amount')}><Input type="number" step="0.01" min="0.01" value={pay.amount ?? ''} onChange={(e) => setPay({ ...pay, amount: e.target.value })} className="num" required /></Field>
              <Field label={t('date')}><Input type="date" value={pay.paid_on || ''} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></Field>
              <Field label={t('method')}>
                <Select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                  {PAY_METHODS.map((m) => <option key={m} value={m}>{t(`pm_${m}`)}</option>)}
                </Select>
              </Field>
              <Field label={t('reference')}><Input value={pay.reference || ''} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
            </div>
            <Field label={t('notes')}><Textarea value={pay.notes || ''} onChange={(e) => setPay({ ...pay, notes: e.target.value })} className="min-h-16" /></Field>
            {flow2 && !pay.id && (
              <Field label={t('paymentProof')} hint={t('paymentProofHint')}>
                <ProofPicker order={order} value={pay.file_id ? { name: pay.file_name } : null} onChange={(file_id) => setPay({ ...pay, file_id })} />
              </Field>
            )}
            <ErrorText code={error} />
            <div className="flex justify-between gap-2">
              {pay.id ? <Button type="button" variant="danger" size="sm" onClick={async () => { if (confirm(t('confirmDelete'))) { await api('payments.delete', { id: pay.id }); setPay(null); reload(); } }}><Trash2 className="size-4" /></Button> : <span />}
              <div className="flex gap-2">
                <Button type="button" variant="ghost" onClick={() => setPay(null)}>{t('cancel')}</Button>
                <Button type="submit" variant="brand" loading={busy}>{t('save')}</Button>
              </div>
            </div>
          </form>
        </Modal>
      )}
      {deliv && (
        <Modal open title={t('addDelivery')} onClose={() => { setDeliv(null); setError(null); }}>
          <form onSubmit={(e) => submit(e, 'deliveries.add', deliv, () => setDeliv(null))} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label={`${t('qty')} (${t('remaining')}: ${num(remaining)})`}><Input type="number" min="1" max={remaining} value={deliv.qty} onChange={(e) => setDeliv({ ...deliv, qty: e.target.value })} className="num" required /></Field>
              <Field label={t('date')}><Input type="date" value={deliv.delivered_on} onChange={(e) => setDeliv({ ...deliv, delivered_on: e.target.value })} /></Field>
            </div>
            <Field label={t('notes')}><Textarea value={deliv.notes || ''} onChange={(e) => setDeliv({ ...deliv, notes: e.target.value })} className="min-h-16" /></Field>
            <ErrorText code={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDeliv(null)}>{t('cancel')}</Button>
              <Button type="submit" variant="brand" loading={busy}>{t('save')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
    </>
  );
}

// ---------------------------------------------------------------- discussion & files

function Discussion({ projectId, comments, staff, reload }) {
  const { t, dateTime } = useI18n();
  const { user } = useAuth();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send(e) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    try {
      await api('comments.add', { project_id: projectId, body, internal });
      setBody(''); setInternal(false); reload();
    } finally { setBusy(false); }
  }

  return (
    <div>
      {comments.length === 0 ? <Empty>{t('noMessages')}</Empty> : (
        <ol className="space-y-4">
          {comments.map((c) => {
            if (isSystem(c.body)) {
              return (
                <li key={c.id} className="flex items-center justify-center gap-2 text-center text-xs text-muted">
                  <span className="h-px flex-1 bg-line" />
                  <span className="rounded-full bg-paper-2 px-3 py-1"><span className="font-medium text-ink-2">{systemText(c.body, t)}</span> · {c.user_name} · {dateTime(c.created_at)}</span>
                  <span className="h-px flex-1 bg-line" />
                </li>
              );
            }
            const mine = c.user_id === user.id;
            const client = c.user_role === 'client';
            return (
              <li key={c.id} className={cx('group flex gap-3', mine && 'flex-row-reverse')}>
                <Avatar name={c.user_name || '?'} client={client} />
                <div className={cx('max-w-[78%]', mine && 'items-end text-end')}>
                  <div className={cx('mb-1 flex items-center gap-2 text-xs text-muted', mine && 'flex-row-reverse')}>
                    <span className="font-medium text-ink-2">{c.user_name}</span>
                    <span>{dateTime(c.created_at)}</span>
                    {c.internal && <span className="flex items-center gap-1 text-amber"><Lock className="size-3" />{t('internal')}</span>}
                    {(staff || mine) && (
                      <button onClick={async () => { if (confirm(t('confirmDelete'))) { await api('comments.delete', { id: c.id }); reload(); } }}
                        className="hidden text-muted hover:text-danger group-hover:inline" aria-label={t('delete')}>
                        <Trash2 className="size-3" />
                      </button>
                    )}
                  </div>
                  <div className={cx('inline-block whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-start text-sm',
                    c.internal ? 'border border-dashed border-amber bg-amber-soft/60'
                      : mine ? 'bg-brand text-white' : client ? 'bg-accent-soft' : 'border border-line bg-card')}>
                    {c.body}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <form onSubmit={send} className="mt-6 rounded-xl border border-line bg-card p-3 focus-within:border-peri">
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('writeMessage')}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(e); }}
          className="min-h-16 border-0 bg-transparent px-1 focus:ring-0" />
        <div className="mt-2 flex items-center justify-between gap-2">
          {staff ? (
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} className="size-4 accent-amber" />
              <Lock className="size-3.5" />{t('internalNote')}
            </label>
          ) : <span />}
          <Button size="sm" variant="brand" type="submit" loading={busy} disabled={!body.trim()}>
            <Send className="size-3.5 rtl:-scale-x-100" />{t('send')}
          </Button>
        </div>
      </form>
    </div>
  );
}

function Files({ projectId, files, staff, reload }) {
  const { open: openFile, viewer } = useFileViewer((f, inline) => fileUrl(f.id, inline));
  const { t, date } = useI18n();
  const { user, canPay } = useAuth();
  const input = useRef(null);
  const [stage, setStage] = useState('');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState(null);

  async function handle(list) {
    if (!list?.length) return;
    setBusy(true); setError(null);
    try {
      for (const f of list) await uploadFile(projectId, f, stage || null);
      reload();
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <>
    {viewer}
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <span className="text-muted">{t('fileStage')}:</span>
        <Select value={stage} onChange={(e) => setStage(e.target.value)} className="h-9 w-auto">
          <option value="">{t('general')}</option>
          {FILE_STAGES.filter((s) => staff && (canPay || !MONEY_STAGES.includes(s))).map((s) => <option key={s} value={s}>{t(`fst_${s}`)}</option>)}
        </Select>
      </div>
      <button type="button" onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); handle([...e.dataTransfer.files]); }}
        className={cx('flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-sm transition',
          drag ? 'border-peri bg-paper-2' : 'border-line text-muted hover:border-peri hover:bg-paper-2/50')}>
        {busy ? <Loader2 className="size-6 animate-spin" /> : <UploadCloud className="size-6" />}
        {busy ? t('uploading') : t('dropFiles')}
      </button>
      <input ref={input} type="file" multiple hidden onChange={(e) => { handle([...e.target.files]); e.target.value = ''; }} />
      <ErrorText code={error} />
      {files.length === 0 ? <Empty>{t('noFiles')}</Empty> : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-card">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-4 py-3">
              <span className={cx('flex size-9 shrink-0 items-center justify-center rounded-lg',
                f.uploader_role === 'client' ? 'bg-accent-soft text-accent' : 'bg-paper-2 text-ink-2')}>
                <FileText className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{f.name}</span>
                  {f.stage && <Badge tone={MONEY_STAGES.includes(f.stage) ? 'accent' : 'sky'}>{t(`fst_${f.stage}`)}</Badge>}
                </div>
                <div className="text-xs text-muted">{f.uploader_name} · {date(f.created_at)} · <span className="num">{fmtSize(f.size)}</span></div>
              </div>
              {canPreview(f) && <Button size="icon" variant="ghost" onClick={() => openFile(f)} aria-label={t('view')} title={t('view')}><Eye className="size-4" /></Button>}
              <Button size="icon" variant="ghost" onClick={async () => { window.location.href = await fileUrl(f.id); }} aria-label={t('download')} title={t('download')}><Download className="size-4" /></Button>
              {(staff || f.uploaded_by === user.id) && (
                <Button size="icon" variant="danger" aria-label={t('delete')}
                  onClick={async () => { if (confirm(t('confirmDelete'))) { await api('files.delete', { id: f.id }); reload(); } }}>
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
    </>
  );
}

// ---------------------------------------------------------------- items

function OrderItems({ order, items, canSell, reload }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const prices = order.total != null;
  const list = draft || items;

  async function save() {
    setBusy(true); setError(null);
    try { await api('projects.save', { id: order.id, name: order.name, status: order.status, manager_id: order.manager_id, start_date: order.start_date?.slice(0, 10), due_date: order.due_date?.slice(0, 10), notes: order.notes, items: draft }); setDraft(null); reload(); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <div className="grid gap-6 2xl:grid-cols-[1fr_300px]">
      <Card className="min-w-0 p-5">
        <ItemsTable items={list.length ? list : (draft ? [blankItem()] : [])} prices={prices} onChange={draft ? setDraft : null} />
        {list.length === 0 && !draft && <div className="py-6 text-center text-sm text-muted">{t('none')}</div>}
        <ErrorText code={error} />
        {canSell && (
          <div className="mt-4 flex justify-end gap-2">
            {draft
              ? <><Button variant="ghost" onClick={() => setDraft(null)}>{t('cancel')}</Button><Button variant="brand" loading={busy} onClick={save}>{t('save')}</Button></>
              : <Button variant="outline" onClick={() => setDraft(items.map(({ item, fabric, color, branding, qty, unit_price }) => ({ item, fabric, color, branding, qty, unit_price })))}><Pencil className="size-4" />{t('editItems')}</Button>}
          </div>
        )}
      </Card>
      {prices && (
        <Card className="h-fit w-full max-w-sm justify-self-end p-5">
          <TotalsBox totals={draft ? calcTotals(draft, order.discount, order.vat_rate) : order} discount={order.discount} vatRate={order.vat_rate} deposit={order.deposit_percent} />
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- page

export default function OrderDetail({ portal }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, date, num } = useI18n();
  const { isStaff, canSell, canCrm, canPay, canProduce, isAdmin } = useAuth();
  const staff = isStaff && !portal;
  const { data, loading, reload } = useLoad(() => api('projects.get', { id }), [id]);
  const team = useLoad(() => (staff ? api('users.list').then((r) => r.users.filter((u) => u.role !== 'client')) : Promise.resolve([])), [staff]);
  const [tab, setTab] = useState(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null);

  if (loading && !data) return <Spinner />;
  if (!data) return <Empty>{t('error')}</Empty>;

  const {
    project: order, items, stages, measurements, fabrics, payments, deliveries, comments, files, measurementsLocked,
    documents = [], returns = [], contacts = [], companyContacts = [], remaining = [],
  } = data;
  const flow2 = !!order.flow2;
  // Customers of the new flow use their single signed link instead of the portal page.
  if (portal && flow2 && order.share_token) return <Navigate to={`/p/${order.share_token}`} replace />;

  const done = stages.filter((s) => s.status === 'done').length;
  const design = stages.find((s) => s.stage === 'design');
  const shareUrl = order.share_token ? `${window.location.origin}/p/${order.share_token}` : null;
  const inProduction = !flow2 || ['production', 'completed'].includes(order.phase);
  const openDocs = documents.filter((d) => ['pending', 'discount_requested', 'changes_requested'].includes(d.status)).length;
  const openReturns = returns.filter((r) => ['open', 'in_progress'].includes(r.status)).length;
  const current = tab || (flow2 && !inProduction ? 'items' : 'stages');

  const tabs = flow2 ? [
    { key: 'items', label: t('orderDetails'), count: items.length },
    staff && { key: 'documents', label: t('documents'), count: openDocs },
    { key: 'stages', label: t('stages') },
    { key: 'measurements', label: t('measurements'), count: measurements.length },
    staff && { key: 'fabric', label: t('fabric'), count: fabrics.length },
    { key: 'money', label: order.total != null ? t('moneyAndDelivery') : t('deliveries') },
    staff && { key: 'returns', label: t('returns'), count: openReturns },
    { key: 'discussion', label: t('discussion'), count: comments.filter((c) => !isSystem(c.body)).length },
    { key: 'files', label: t('files'), count: files.length },
  ] : [
    { key: 'stages', label: t('stages') },
    { key: 'items', label: t('items'), count: items.length },
    { key: 'measurements', label: t('measurements'), count: measurements.length },
    staff && { key: 'fabric', label: t('fabric'), count: fabrics.length },
    { key: 'money', label: order.total != null ? t('money') : t('deliveries') },
    staff && returns.length > 0 && { key: 'returns', label: t('returns'), count: openReturns },
    { key: 'discussion', label: t('discussion'), count: comments.filter((c) => !isSystem(c.body)).length },
    { key: 'files', label: t('files'), count: files.length },
  ];

  async function regenerate() {
    if (order.share_token && !confirm(t('confirmRegenerateLink'))) return;
    setBusy('share');
    try { await api('projects.share', { id: order.id }); reload(); } finally { setBusy(null); }
  }
  async function reorder() {
    setBusy('reorder');
    try { const r = await api('projects.reorder', { id: order.id }); navigate(`/projects/${r.project.id}`); } finally { setBusy(null); }
  }
  const canEdit = flow2 ? canCrm : canSell;

  return (
    <>
      <Link to={portal ? '/portal' : '/projects'} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:-scale-x-100" />{portal ? t('myProjects') : t('projects')}
      </Link>

      <header className="rise mb-6 border-b border-line pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="ltr text-sm font-semibold text-accent">{order.number}</span>
              {flow2 && <Badge tone={phaseTone[order.phase]}>{t(`phase_${order.phase}`)}</Badge>}
              {!(flow2 && order.status === 'active') && <Badge tone={projectTone[order.status]}>{t(`status_${order.status}`)}</Badge>}
              {design?.approval && design.approval !== 'none' && design.approval !== 'approved' && (
                <Badge tone={approvalTone[design.approval]}>{t(`ap_${design.approval}`)}</Badge>
              )}
              {order.credit_allowed && staff && <Badge tone="sky">{t('creditCustomerBadge')}</Badge>}
            </div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">{order.name}</h1>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
              {staff && canCrm
                ? <Link to={`/companies/${order.company_id}`} className="flex items-center gap-1.5 hover:text-ink"><Building2 className="size-4" />{order.company_name}</Link>
                : <span className="flex items-center gap-1.5"><Building2 className="size-4" />{order.company_name}</span>}
              {(contacts.length > 0 || order.contact_name) && (
                <span className="flex items-center gap-1.5"><UserRound className="size-4" />
                  {contacts.length ? contacts.map((c) => c.name).join('، ') : order.contact_name}
                </span>
              )}
              {order.due_date && <span className="flex items-center gap-1.5"><CalendarDays className="size-4" />{t('dueDate')}: {date(order.due_date)}</span>}
              {order.manager_name && <span className="flex items-center gap-1.5"><Briefcase className="size-4" />{order.manager_name}</span>}
              <span className="num">{num(order.total_qty)} {t('pcs')}</span>
            </div>
          </div>
          {staff && (
            <div className="flex flex-wrap gap-2">
              {canCrm && <Button variant="outline" loading={busy === 'reorder'} onClick={reorder}><Repeat className="size-4" />{t('reorder')}</Button>}
              {canEdit && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="size-4" />{t('edit')}</Button>}
              {isAdmin && (
                <Button variant="danger" size="sm" aria-label={t('delete')}
                  onClick={async () => { if (confirm(t('confirmDelete'))) { await api('projects.delete', { id: order.id }); navigate('/projects'); } }}>
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          )}
        </div>

        {flow2 && <PhaseStepper phase={order.phase} className="mt-6 max-w-3xl" />}

        <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,28rem)_1fr] md:items-end">
          {inProduction ? (
            <div>
              <div className="mb-1.5 flex justify-between text-xs font-semibold text-muted">
                <span>{t('progress')}</span><span className="num">{num(done)}/{STAGES.length}</span>
              </div>
              <Progress value={done / STAGES.length} />
            </div>
          ) : <span />}
          {staff && (
            <div className="flex flex-wrap items-center gap-2 md:justify-end">
              <Link2 className="size-4 text-muted" />
              <span className="text-sm text-muted">{t('customerLink')}:</span>
              {shareUrl ? (
                <>
                  <code className="ltr max-w-56 truncate rounded bg-paper-2 px-2 py-1 text-xs">{shareUrl}</code>
                  <CopyButton text={shareUrl} />
                  <a href={shareUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-brand hover:underline">{t('open')}</a>
                  {canCrm && <Button size="sm" variant="ghost" loading={busy === 'share'} onClick={regenerate}><RotateCcw className="size-3.5" />{t('regenerate')}</Button>}
                </>
              ) : canCrm && <Button size="sm" variant="outline" loading={busy === 'share'} onClick={regenerate}>{t('createLink')}</Button>}
            </div>
          )}
        </div>
      </header>

      {staff && flow2 && (
        <NextAction order={order} documents={documents} items={items} files={files} measurements={measurements} reload={reload} goto={setTab} />
      )}

      {portal && design?.approval === 'in_review' && (
        <button onClick={() => setTab('stages')} className="rise mb-6 flex w-full items-start gap-3 rounded-xl border border-amber bg-amber-soft p-4 text-start text-sm">
          <MessageSquareWarning className="mt-0.5 size-5 shrink-0 text-amber" />
          <div><div className="font-semibold">{t('designReviewTitle')}</div><div className="text-ink-2">{t('designReviewBody')}</div></div>
        </button>
      )}

      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
        {tabs.filter(Boolean).map((x) => (
          <button key={x.key} onClick={() => setTab(x.key)}
            className={cx('-mb-px flex items-center gap-2 border-b-2 px-2.5 py-2.5 text-sm font-medium whitespace-nowrap transition sm:px-4',
              current === x.key ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink')}>
            {x.label}
            {x.count > 0 && <span className="num rounded-full bg-paper-2 px-1.5 text-xs">{x.count}</span>}
          </button>
        ))}
      </nav>

      {current === 'stages' && (
        <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
          <div className="max-w-3xl">
            {!inProduction && (
              <div className="mb-4 flex items-center gap-2 rounded-lg bg-paper-2 px-4 py-3 text-sm text-muted"><Lock className="size-4" />{t('stagesLockedHint')}</div>
            )}
            <ol>
              {stages.map((s, i) => (
                <StageRow key={s.id} stage={s} index={i} staff={staff} flow2={flow2}
                  canEdit={staff && inProduction && (flow2 ? canProduce : true)}
                  team={team.data || []} reload={reload} last={i === stages.length - 1} />
              ))}
            </ol>
          </div>
          <div className="space-y-6">
            {order.notes && (
              <Card className="h-fit p-5">
                <h3 className="mb-2 text-xs font-semibold text-muted">{t('notes')}</h3>
                <p className="whitespace-pre-wrap text-sm">{order.notes}</p>
              </Card>
            )}
            {staff && <RecordMeetings companyId={order.company_id} projectId={order.id} />}
          </div>
        </div>
      )}
      {current === 'items' && (flow2
        ? <FlowItems order={order} items={items} files={files} reload={reload} />
        : <OrderItems order={order} items={items} canSell={staff && canSell} reload={reload} />)}
      {current === 'documents' && staff && <Documents order={order} documents={documents} measurements={measurements} files={files} reload={reload} />}
      {current === 'measurements' && (
        <Measurements projectId={order.id} rows={measurements} locked={measurementsLocked} canEdit reload={reload} />
      )}
      {current === 'fabric' && staff && <Fabrics projectId={order.id} fabrics={fabrics} admin={isAdmin} reload={reload} />}
      {current === 'money' && (
        <Money order={order} payments={payments} deliveries={deliveries} documents={documents} remainingItems={remaining}
          canSell={staff && (flow2 ? canPay : canSell)} staff={staff} reload={reload} />
      )}
      {current === 'returns' && staff && <Returns order={order} returns={returns} items={items} team={team.data || []} reload={reload} />}
      {current === 'discussion' && <div className="max-w-3xl"><Discussion projectId={order.id} comments={comments} staff={staff} reload={reload} /></div>}
      {current === 'files' && <div className="max-w-3xl"><Files projectId={order.id} files={files} staff={staff} reload={reload} /></div>}

      {staff && canEdit && (
        <OrderForm open={editing} order={order} team={team.data || []} contacts={contacts} companyContacts={companyContacts}
          onClose={() => setEditing(false)} onSaved={reload} />
      )}
    </>
  );
}

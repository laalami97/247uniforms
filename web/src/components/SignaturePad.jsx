import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Eraser, PenLine, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n.jsx';
import { Button, ErrorText, Field, Input, Modal, cx } from './ui.jsx';

// Drawn signature on a canvas (mouse, pen or finger). `ref.current.toDataURL()` returns a PNG or null when empty.
export const SignaturePad = forwardRef(function SignaturePad({ className, onChange }, ref) {
  const canvas = useRef(null);
  const drawing = useRef(false);
  const last = useRef(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = canvas.current;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const { width, height } = c.getBoundingClientRect();
    c.width = Math.round(width * ratio);
    c.height = Math.round(height * ratio);
    const ctx = c.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#17181c';
  }, []);

  const point = (e) => {
    const r = canvas.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e) => {
    e.preventDefault();
    canvas.current.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
    const ctx = canvas.current.getContext('2d');
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = '#17181c';
    ctx.fill();
  };
  const move = (e) => {
    if (!drawing.current) return;
    const p = point(e);
    const ctx = canvas.current.getContext('2d');
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (empty) { setEmpty(false); onChange?.(false); }
  };
  const up = () => { drawing.current = false; };
  const clear = () => {
    const c = canvas.current;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    setEmpty(true); onChange?.(true);
  };

  useImperativeHandle(ref, () => ({ toDataURL: () => (empty ? null : canvas.current.toDataURL('image/png')), clear }));

  const { t } = useI18n();
  return (
    <div className={cx('relative', className)}>
      <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        className="h-44 w-full touch-none rounded-lg border-2 border-dashed border-line bg-white" style={{ touchAction: 'none' }} />
      {empty && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted">
          <PenLine className="size-4" />{t('signHere')}
        </span>
      )}
      <span className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-line" />
      <button type="button" onClick={clear} className="absolute end-2 top-2 inline-flex items-center gap-1 rounded-md bg-paper-2 px-2 py-1 text-xs text-ink-2 hover:bg-line">
        <Eraser className="size-3.5" />{t('clear')}
      </button>
    </div>
  );
});

// Name + drawn signature + agreement. `onSign({ name, signature })` performs the request.
export function SignModal({ open, title, onClose, onSign, defaultName = '', agreement, children }) {
  const { t } = useI18n();
  const pad = useRef(null);
  const [name, setName] = useState(defaultName);
  const [agree, setAgree] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (open) { setName(defaultName); setAgree(false); setHasInk(false); setError(null); }
  }, [open, defaultName]);
  if (!open) return null;

  async function submit(e) {
    e.preventDefault();
    const signature = pad.current?.toDataURL();
    if (!signature) { setError('signature_required'); return; }
    setBusy(true); setError(null);
    try { await onSign({ name: name.trim(), signature }); onClose(); }
    catch (err) { setError(err.code || 'error'); } finally { setBusy(false); }
  }

  return (
    <Modal open title={title} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4">
        {children}
        <Field label={t('signerName')}><Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoComplete="name" /></Field>
        <div>
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">{t('signature')}</span>
          <SignaturePad ref={pad} onChange={(isEmpty) => setHasInk(!isEmpty)} />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand" />
          <span>{agreement || t('signAgreement')}</span>
        </label>
        <ErrorText code={error} />
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted"><ShieldCheck className="size-3.5" />{t('signLegal')}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" variant="brand" loading={busy} disabled={!agree || !hasInk || name.trim().length < 2}>
              <PenLine className="size-4" />{t('signNow')}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

// Read-only proof of a signature on a document.
export function SignatureView({ doc, className }) {
  const { t, dateTime } = useI18n();
  if (doc.status !== 'signed') return null;
  return (
    <div className={cx('flex flex-wrap items-center gap-4 rounded-lg border border-moss/30 bg-moss-soft/50 px-4 py-3', className)}>
      {doc.signature && <img src={doc.signature} alt={t('signature')} className="h-14 max-w-48 rounded bg-white object-contain px-2" />}
      <div className="text-sm">
        <div className="flex items-center gap-1.5 font-semibold text-moss"><ShieldCheck className="size-4" />{t('signedBy')} {doc.signer_name}</div>
        <div className="text-xs text-muted">
          {dateTime(doc.signed_at)}{doc.signed_via && ` · ${t(`via_${doc.signed_via}`)}`}{doc.signer_ip && <span className="ltr"> · {doc.signer_ip}</span>}
        </div>
      </div>
    </div>
  );
}

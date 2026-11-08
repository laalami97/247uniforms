import { Check, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n.jsx';
import { cx } from './ui.jsx';

// Commercial lifecycle of an order (new flow). Old orders are always "production".
export const PHASES = ['brief', 'brief_sent', 'brief_signed', 'quoted', 'deposit', 'production', 'completed'];
// Steps shown to people: sending and signing the details are one step.
const STEPS = [
  ['brief', ['brief', 'brief_sent']],
  ['brief_signed', ['brief_signed']],
  ['quoted', ['quoted']],
  ['deposit', ['deposit']],
  ['production', ['production']],
  ['completed', ['completed']],
];

export const phaseTone = {
  brief: 'neutral', brief_sent: 'amber', brief_signed: 'sky', quoted: 'accent', deposit: 'amber', production: 'sky', completed: 'moss',
};
export const docTone = { pending: 'amber', discount_requested: 'accent', changes_requested: 'danger', signed: 'moss', superseded: 'neutral' };
export const DOC_KINDS = ['brief', 'quote', 'design', 'measurements', 'invoice', 'receipt'];
export const retTone = { open: 'danger', in_progress: 'amber', resolved: 'moss', rejected: 'neutral' };

export function PhaseStepper({ phase, light, className }) {
  const { t } = useI18n();
  const at = STEPS.findIndex(([, ps]) => ps.includes(phase));
  return (
    <ol className={cx('flex w-full items-start', className)}>
      {STEPS.map(([key], i) => {
        const done = i < at || phase === 'completed';
        const current = i === at && phase !== 'completed';
        return (
          <li key={key} className="relative flex flex-1 flex-col items-center text-center">
            {i > 0 && (
              <span className={cx('absolute end-1/2 top-3.5 h-0.5 w-full -translate-y-1/2',
                i <= at ? (light ? 'bg-white' : 'bg-moss') : (light ? 'bg-white/25' : 'bg-line'))} />
            )}
            <span className={cx('relative z-10 flex size-7 items-center justify-center rounded-full text-xs font-bold',
              done ? (light ? 'bg-white text-brand' : 'bg-moss text-white')
                : current ? (light ? 'bg-white text-brand ring-4 ring-white/30' : 'brand-gradient text-white ring-4 ring-peri/20')
                  : (light ? 'border border-white/40 text-white/70' : 'border border-line bg-card text-muted'))}>
              {done ? <Check className="size-3.5" /> : <span className="num">{i + 1}</span>}
            </span>
            <span className={cx('mt-1.5 px-0.5 text-[11px] leading-tight sm:text-xs',
              light ? (current ? 'font-semibold text-white' : 'text-white/75') : (current ? 'font-semibold text-ink' : 'text-muted'))}>
              {t(`step_${key}`)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// Human text for automatic timeline entries ("phase:production", "doc:quote:signed:Name" …).
export function systemText(body, t) {
  const [kind, a, b, ...rest] = body.split(':');
  const tail = rest.join(':');
  switch (kind) {
    case 'created': return `${t('ev_created')} ${a}`;
    case 'stage': return `${t(`st_${a}`)} — ${t(`ss_${b}`)}`;
    case 'design': return `${t(`ev_design_${a}`)}${b ? `: ${[b, tail].filter(Boolean).join(':')}` : ''}`;
    case 'delivery': return `${t('ev_delivery')} ${a} ${t('pcs')}`;
    case 'ready': return `${t('ev_ready')} ${a} ${t('pcs')}`;
    case 'phase': return `${t('ev_phase')}: ${t(`phase_${a}`)}`;
    case 'doc': {
      const extra = [tail].filter(Boolean).join(':');
      if (b === 'signed') return `${t(`doc_${a}`)} — ${t('ev_signed')} ${extra}`;
      if (b === 'sent') return `${t(`doc_${a}`)} — ${t('ev_sent')}${extra ? ` v${extra}` : ''}`;
      return `${t(`doc_${a}`)} — ${t(`docst_${b}`)}${extra ? `: ${extra}` : ''}`;
    }
    case 'return': return a === 'open' ? `${t('ev_return')}: ${t(`ret_${b}`)}` : `${t('ev_return')} — ${t(`retst_${a}`)}`;
    default: return body;
  }
}
export const isSystem = (b) => /^(created|stage|design|delivery|ready|phase|doc|return):/.test(b || '');

export function fmtSize(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ---------------------------------------------------------------- measurement grid (staff page and customer link)

export const MEASURE_FIELDS = ['employee', 'department', 'gender', 'item', 'size', 'qty', 'chest', 'waist', 'hip', 'shoulder', 'sleeve', 'length', 'notes'];
export const MEASURE_NUM = ['qty', 'chest', 'waist', 'hip', 'shoulder', 'sleeve', 'length'];

export function parsePaste(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const rows = lines.map((l) => l.split('\t'));
  // Skip a header row if its qty column isn't numeric.
  if (rows.length && isNaN(Number(rows[0][5])) && rows[0][5]?.trim()) rows.shift();
  return rows.map((cols) => Object.fromEntries(MEASURE_FIELDS.map((k, i) => [k, (cols[i] || '').trim()])))
    .filter((r) => r.employee);
}

export function SizeSummary({ rows }) {
  const { t, num } = useI18n();
  const summary = {};
  for (const r of rows) {
    const k = [r.item, r.size].filter(Boolean).join(' · ') || t('none');
    summary[k] = (summary[k] || 0) + Number(r.qty || 1);
  }
  if (!Object.keys(summary).length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {Object.entries(summary).map(([k, n]) => (
        <span key={k} className="rounded-full border border-line bg-card px-3 py-1 text-xs"><span className="font-medium">{k}</span> <span className="num text-muted">× {num(n)}</span></span>
      ))}
    </div>
  );
}

export function MeasureGrid({ rows, edit, onChange }) {
  const { t } = useI18n();
  const set = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const cell = 'w-full min-w-14 rounded border border-transparent bg-transparent px-1.5 py-1 text-sm hover:border-line focus:border-peri focus:bg-white focus:outline-none';
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-card">
      <table className="w-full text-sm">
        <thead className="bg-paper-2/60 text-xs text-muted">
          <tr>
            {MEASURE_FIELDS.map((k) => <th key={k} className="px-2 py-2.5 text-start font-semibold whitespace-nowrap">{t(k)}</th>)}
            {edit && <th className="w-8" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {rows.length === 0 && <tr><td colSpan={MEASURE_FIELDS.length + 1} className="px-4 py-8 text-center text-muted">{t('noMeasurements')}</td></tr>}
          {rows.map((r, i) => (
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
                  <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="rounded p-1 text-muted hover:text-danger" aria-label={t('delete')}>
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

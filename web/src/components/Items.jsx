import { Plus, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n.jsx';
import { Button, cx } from './ui.jsx';

export const blankItem = () => ({ item: '', fabric: '', color: '', branding: '', qty: 1, unit_price: 0 });

export function calcTotals(items, discount = 0, vatRate = 5) {
  const subtotal = items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
  const taxable = Math.max(0, subtotal - Number(discount || 0));
  const vat = Math.round(taxable * Number(vatRate || 0)) / 100;
  return { subtotal, vat, total: taxable + vat };
}

const cell = 'w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 text-sm hover:border-line focus:border-peri focus:bg-white focus:outline-none focus:ring-2 focus:ring-peri/20';

// Line items for quotes and orders. `onChange` null = read-only; `prices` false hides money columns.
export function ItemsTable({ items, onChange, prices = true }) {
  const { t, money, num } = useI18n();
  const edit = !!onChange;
  const set = (i, k, v) => onChange(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  const cols = [
    ['item', t('item'), 'min-w-40'], ['fabric', t('fabric'), 'min-w-28'], ['color', t('color'), 'min-w-24'],
    ['branding', t('branding'), 'min-w-32'],
  ];

  return (
    <div className="overflow-x-auto">
      <table className={cx('w-full text-sm', edit && 'min-w-[760px]')}>
        <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
          <tr>
            {cols.map(([k, label]) => <th key={k} className="px-2 py-2 text-start font-semibold">{label}</th>)}
            <th className="w-20 px-2 py-2 text-end font-semibold">{t('qty')}</th>
            {prices && <th className="w-28 px-2 py-2 text-end font-semibold">{t('unitPrice')}</th>}
            {prices && <th className="w-32 px-2 py-2 text-end font-semibold">{t('lineTotal')}</th>}
            {edit && <th className="w-8" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {items.map((it, i) => (
            <tr key={i} className="align-top">
              {cols.map(([k, , w]) => (
                <td key={k} className={cx('px-1 py-1', edit && w)}>
                  {edit
                    ? <input className={cx(cell, k === 'item' && 'font-medium')} value={it[k] || ''} onChange={(e) => set(i, k, e.target.value)} required={k === 'item'} />
                    : <div className={cx('px-2 py-1.5', k === 'item' && 'font-medium', !it[k] && 'text-muted')}>{it[k] || t('none')}</div>}
                </td>
              ))}
              <td className="px-1 py-1">
                {edit
                  ? <input type="number" min="1" className={cx(cell, 'num text-end')} value={it.qty} onChange={(e) => set(i, 'qty', e.target.value)} />
                  : <div className="num px-2 py-1.5 text-end">{num(it.qty)}</div>}
              </td>
              {prices && (
                <td className="px-1 py-1">
                  {edit
                    ? <input type="number" min="0" step="0.01" className={cx(cell, 'num text-end')} value={it.unit_price} onChange={(e) => set(i, 'unit_price', e.target.value)} />
                    : <div className="num px-2 py-1.5 text-end">{money(it.unit_price, false, 2)}</div>}
                </td>
              )}
              {prices && <td className="num px-2 py-1.5 text-end font-medium">{money(Number(it.qty || 0) * Number(it.unit_price || 0), false, 2)}</td>}
              {edit && (
                <td className="py-1">
                  <button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))}
                    className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger" aria-label={t('delete')}>
                    <Trash2 className="size-4" />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => onChange([...items, blankItem()])}>
          <Plus className="size-4" />{t('addItem')}
        </Button>
      )}
    </div>
  );
}

export function TotalsBox({ totals, discount, vatRate, deposit, className }) {
  const { t, money } = useI18n();
  const row = (label, v, strong) => (
    <div className={cx('flex items-center justify-between gap-6 py-1.5', strong && 'border-t border-line pt-3 text-base font-bold')}>
      <span className={strong ? '' : 'text-muted'}>{label}</span>
      <span className="num">{money(v, false, 2)}</span>
    </div>
  );
  return (
    <div className={cx('text-sm', className)}>
      {row(t('subtotal'), totals.subtotal)}
      {Number(discount) > 0 && row(t('discount'), -Number(discount))}
      {row(`${t('vat')} ${Number(vatRate)}%`, totals.vat)}
      {row(t('total'), totals.total, true)}
      {deposit > 0 && (
        <div className="mt-2 flex items-center justify-between rounded-md bg-accent-soft px-3 py-2 text-accent">
          <span>{t('deposit')} {Number(deposit)}%</span>
          <span className="num font-semibold">{money(totals.total * deposit / 100, false, 2)}</span>
        </div>
      )}
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarClock, MessageSquareWarning } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Card, Empty, PageHeader, Spinner, approvalTone, Badge, useLoad, cx } from '../components/ui.jsx';

function Stat({ label, value, sub, className, tone }) {
  return (
    <div className={cx('rise bg-card p-5', className)}>
      <div className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className={cx('num mt-3 font-display text-2xl font-extrabold tracking-tight md:text-3xl', tone)}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

function ChartCard({ title, rows, columns, children, className }) {
  const { t } = useI18n();
  const [table, setTable] = useState(false);
  return (
    <Card className={cx('rise p-5', className)}>
      <div className="mb-5 flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold">{title}</h2>
        <button onClick={() => setTable(!table)} className="text-xs font-medium text-muted underline-offset-4 hover:text-ink hover:underline">
          {table ? t('showChart') : t('showTable')}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line text-xs text-muted">
            {columns.map((c, j) => <th key={c} className={cx('py-2 font-medium', j > 0 ? 'text-end' : 'text-start')}>{c}</th>)}
          </tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i} className="border-b border-line/60 last:border-0">
              {r.map((v, j) => <td key={j} className={cx('num py-2', j > 0 && 'text-end')}>{v}</td>)}
            </tr>
          ))}</tbody>
        </table>
      ) : children}
    </Card>
  );
}

// Horizontal single-series bars. One hue (brand); the label carries identity.
function HBars({ data, color = 'bg-brand' }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="space-y-3">
      {data.map((d) => (
        <div key={d.key} className="relative grid grid-cols-[7.5rem_1fr] items-center gap-3"
          onMouseEnter={() => setHover(d.key)} onMouseLeave={() => setHover(null)}>
          <div className="truncate text-sm text-ink-2">{d.label}</div>
          <div className="relative flex h-7 items-center">
            <div className="absolute inset-y-0 start-0 w-px bg-line" />
            <div className={cx('h-5 rounded-e-[4px] transition-[width] duration-500', color)}
              style={{ width: `max(${d.value > 0 ? 3 : 0}px, ${(d.value / max) * 78}%)`, opacity: hover && hover !== d.key ? 0.45 : 1 }} />
            <span className="num ms-2 whitespace-nowrap text-xs font-medium text-ink-2">{d.display}</span>
            {hover === d.key && d.tip && (
              <div className="absolute -top-9 start-0 z-10 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs text-white shadow-lg">{d.tip}</div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

// Vertical single-series bars: collections by month.
function MonthBars({ data }) {
  const { money, monthName } = useI18n();
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...data.map((d) => d.amount));
  return (
    <div className="relative h-56">
      <div className="absolute inset-x-0 top-0 bottom-7">
        {[0.5, 1].map((g) => (
          <div key={g} className="absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${g * 100}%` }}>
            <span className="num absolute -top-4 end-0 whitespace-nowrap text-[10px] text-muted">{money(max * g, true)}</span>
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 border-t border-ink/60" />
        <div className="absolute inset-0 flex items-end gap-[2px] px-1">
          {data.map((d) => (
            <div key={d.month} className="relative flex h-full flex-1 items-end justify-center"
              onMouseEnter={() => setHover(d.month)} onMouseLeave={() => setHover(null)}>
              <div className="w-full max-w-12 rounded-t-[4px] bg-moss transition-[height] duration-500"
                style={{ height: `${(d.amount / max) * 100}%`, minHeight: d.amount > 0 ? 3 : 0, opacity: hover && hover !== d.month ? 0.45 : 1 }} />
              {hover === d.month && (
                <div className="absolute z-10 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs text-white shadow-lg"
                  style={{ bottom: `calc(${(d.amount / max) * 100}% + 4px)` }}>
                  <span className="font-semibold">{monthName(d.month)}</span> · {money(d.amount)}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex gap-[2px] px-1">
        {data.map((d) => <div key={d.month} className="flex-1 text-center text-xs text-muted">{monthName(d.month)}</div>)}
      </div>
    </div>
  );
}

function ListCard({ title, link, children, className }) {
  const { t } = useI18n();
  return (
    <Card className={cx('rise p-5', className)}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-base font-bold">{title}</h2>
        {link && <Link to={link} className="text-xs font-medium text-muted hover:text-ink">{t('viewAll')}</Link>}
      </div>
      {children}
    </Card>
  );
}

export default function Dashboard() {
  const { t, money, date, num } = useI18n();
  const { data, loading } = useLoad(() => api('dashboard'));

  if (loading && !data) return <Spinner />;
  if (!data) return <Empty>{t('error')}</Empty>;
  const { kpis, bySource, byStage, collections, dueSoon, reviews, unpaid } = data;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <PageHeader eyebrow={t('workspace')} title={t('dashboard')} />

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-5">
        <Stat label={t('openPipeline')} value={money(kpis.pipeline_value, true)} sub={`${num(kpis.pipeline_count)} ${t('deals')}`} />
        <Stat label={t('quotesSent')} value={num(kpis.quotes_sent)} className="rise-1" />
        <Stat label={t('ordersActive')} value={num(kpis.orders_active)} className="rise-2" />
        <Stat label={t('outstanding')} value={money(kpis.outstanding, true)} tone={kpis.outstanding > 0 ? 'text-danger' : ''} className="rise-3" />
        <Stat label={t('collectedMonth')} value={money(kpis.collected_month, true)} tone="text-moss" className="col-span-2 rise-4 lg:col-span-1" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <ChartCard title={t('valueBySource')} columns={[t('source'), t('customersN'), t('value')]}
          rows={bySource.map((d) => [t(`source_${d.source}`), d.customers, money(d.value)])}>
          <HBars color="bg-accent" data={bySource.map((d) => ({
            key: d.source, label: t(`source_${d.source}`), value: d.value, display: money(d.value, true),
            tip: `${t(`source_${d.source}`)} · ${money(d.value)} · ${d.customers} ${t('customersN')}`,
          }))} />
        </ChartCard>
        <ChartCard title={t('ordersByStage')} className="rise-1" columns={[t('stage'), t('count')]}
          rows={byStage.map((d) => [t(`st_${d.stage}`), d.count])}>
          <HBars data={byStage.map((d) => ({ key: d.stage, label: t(`st_${d.stage}`), value: d.count, display: num(d.count) }))} />
        </ChartCard>
        <ChartCard title={t('collectionsByMonth')} className="rise-2" columns={[t('month'), t('amount')]}
          rows={collections.map((d) => [d.month, money(d.amount)])}>
          <MonthBars data={collections} />
        </ChartCard>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <ListCard title={t('dueSoon')} link="/projects" className="rise-2">
          {dueSoon.length === 0 ? <Empty /> : (
            <ul className="divide-y divide-line">
              {dueSoon.map((o) => (
                <li key={o.id}>
                  <Link to={`/projects/${o.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:opacity-75">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{o.company_name}</div>
                      <div className="truncate text-xs text-muted"><span className="ltr inline-block">{o.number}</span> · {o.current_stage ? t(`st_${o.current_stage}`) : t('none')}</div>
                    </div>
                    <span className={cx('shrink-0 text-xs font-medium', o.due_date < today ? 'text-danger' : 'text-muted')}>
                      {o.due_date < today && `${t('overdue')} · `}{date(o.due_date)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </ListCard>

        <ListCard title={t('designReviews')} className="rise-3">
          {reviews.length === 0 ? <Empty>{t('noReviews')}</Empty> : (
            <ul className="divide-y divide-line">
              {reviews.map((r) => {
                const Icon = r.approval === 'changes_requested' ? MessageSquareWarning : CalendarClock;
                return (
                  <li key={r.id}>
                    <Link to={`/projects/${r.project_id}`} className="flex items-center gap-3 py-2.5 hover:opacity-75">
                      <Icon className={cx('size-4 shrink-0', r.approval === 'changes_requested' ? 'text-danger' : 'text-amber')} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{r.company_name}</div>
                        <div className="mt-0.5"><Badge tone={approvalTone[r.approval]}>{t(`ap_${r.approval}`)}</Badge></div>
                        {r.client_feedback && <div className="mt-1 line-clamp-1 text-xs text-muted">“{r.client_feedback}”</div>}
                      </div>
                      <ArrowUpRight className="size-4 shrink-0 text-muted rtl:-scale-x-100" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </ListCard>

        <ListCard title={t('topBalances')} className="rise-4">
          {unpaid.length === 0 ? <Empty /> : (
            <ul className="divide-y divide-line">
              {unpaid.map((o) => (
                <li key={o.id}>
                  <Link to={`/projects/${o.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:opacity-75">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{o.company_name}</div>
                      <div className="ltr text-start text-xs text-muted">{o.number}</div>
                    </div>
                    <div className="text-end">
                      <div className="num text-sm font-semibold text-danger">{money(o.balance)}</div>
                      <div className="num text-[11px] text-muted">{t('total')} {money(o.total)}</div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </ListCard>
      </div>
    </>
  );
}

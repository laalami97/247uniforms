import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, MessageSquareWarning, Search, Shirt } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { phaseTone } from '../components/Flow.jsx';
import {
  Badge, Card, Empty, Input, PageHeader, Progress, Spinner, projectTone, useLoad, cx, STAGES,
} from '../components/ui.jsx';

export const ORDER_STATUSES = ['active', 'on_hold', 'completed', 'cancelled'];

export function OrderCard({ p, to, index = 0, portal }) {
  const { t, date, money, num } = useI18n();
  const { canPay } = useAuth();
  const pre = p.flow2 && !['production', 'completed'].includes(p.phase);
  const review = p.design_approval === 'in_review';
  const changes = p.design_approval === 'changes_requested';
  return (
    <Link to={to} className="rise group block" style={{ animationDelay: `${Math.min(index, 12) * 35}ms` }}>
      <Card className="flex h-full flex-col p-5 transition group-hover:-translate-y-0.5 group-hover:border-peri group-hover:shadow-[0_12px_30px_-18px_rgba(31,39,71,.35)]">
        <div className="flex items-start justify-between gap-3">
          <span className="ltr text-xs font-semibold tracking-wide text-accent">{p.number}</span>
          {p.flow2 && p.status === 'active'
            ? <Badge tone={phaseTone[p.phase]}>{t(`phase_${p.phase}`)}</Badge>
            : <Badge tone={projectTone[p.status]}>{t(`status_${p.status}`)}</Badge>}
        </div>
        <h3 className="mt-3 font-display text-lg font-bold leading-tight">{portal ? p.name : p.company_name}</h3>
        {!portal && <div className="mt-1 flex items-center gap-1.5 text-sm text-muted"><Shirt className="size-3.5" />{p.name}</div>}
        {(review || changes) && (
          <div className="mt-3">
            <Badge tone={review ? 'amber' : 'danger'}><MessageSquareWarning className="size-3" />{t(`ap_${p.design_approval}`)}</Badge>
          </div>
        )}
        <div className="mt-auto pt-5">
          {pre ? (
            <div className="text-xs font-medium text-ink-2">{t(`phaseHint_${p.phase}`)}</div>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-ink-2">{p.current_stage ? t(`st_${p.current_stage}`) : t('status_completed')}</span>
                <span className="num text-muted">{num(p.done_count)}/{STAGES.length}</span>
              </div>
              <Progress value={p.done_count / STAGES.length} />
            </>
          )}
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted">
            <span className="num">{num(p.total_qty)} {t('pcs')}</span>
            {p.due_date && <span className="flex items-center gap-1"><CalendarDays className="size-3.5" />{date(p.due_date)}</span>}
          </div>
          {(canPay || portal) && p.total != null && (
            <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-xs">
              <span className="num font-semibold text-ink">{money(p.total)}</span>
              {p.balance > 0.005
                ? <span className="num font-medium text-danger">{t('balance')} {money(p.balance)}</span>
                : <span className="font-medium text-moss">{t('paidInFull')}</span>}
            </div>
          )}
        </div>
      </Card>
    </Link>
  );
}

export default function Projects() {
  const { t } = useI18n();
  const { data, loading } = useLoad(() => api('projects.list'));
  const [filter, setFilter] = useState('active');
  const [search, setSearch] = useState('');

  if (loading && !data) return <Spinner />;
  const s = search.trim().toLowerCase();
  const projects = data.projects
    .filter((p) => filter === 'all' || p.status === filter)
    .filter((p) => !s || [p.number, p.name, p.company_name].some((x) => x?.toLowerCase().includes(s)));

  return (
    <>
      <PageHeader eyebrow={t('workspace')} title={t('projects')} />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5">
          {['all', ...ORDER_STATUSES].map((st) => {
            const n = st === 'all' ? data.projects.length : data.projects.filter((p) => p.status === st).length;
            return (
              <button key={st} onClick={() => setFilter(st)}
                className={cx('rounded-full border px-3 py-1 text-sm font-medium transition',
                  filter === st ? 'border-ink bg-ink text-white' : 'border-line bg-card text-ink-2 hover:border-peri')}>
                {st === 'all' ? t('all') : t(`status_${st}`)} <span className="num ms-1 opacity-60">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="relative ms-auto w-full max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} className="ps-9" />
        </div>
      </div>

      {projects.length === 0 ? <Empty>{t('noOrders')}</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((p, i) => <OrderCard key={p.id} p={p} index={i} to={`/projects/${p.id}`} />)}
        </div>
      )}
    </>
  );
}


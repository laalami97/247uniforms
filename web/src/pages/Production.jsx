import { Link } from 'react-router-dom';
import { CalendarDays, MessageSquareWarning } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Badge, Empty, PageHeader, Spinner, useLoad, cx, STAGES } from '../components/ui.jsx';

// Shop-floor board: every active order sits in the column of its current stage.
export default function Production() {
  const { t, date, num } = useI18n();
  const { data, loading } = useLoad(() => api('projects.list', { status: 'active' }));

  if (loading && !data) return <Spinner />;
  const orders = data.projects.filter((p) => p.status === 'active' && (!p.flow2 || p.phase === 'production'));
  const now = new Date().toISOString().slice(0, 10);

  return (
    <>
      <PageHeader eyebrow={t('workspace')} title={t('production')}>
        <p className="mt-2 text-sm text-muted">{t('boardHint')}</p>
      </PageHeader>
      {orders.length === 0 ? <Empty>{t('noActive')}</Empty> : (
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4">
          {STAGES.map((s) => {
            const list = orders.filter((p) => (p.current_stage || 'delivery') === s);
            return (
              <section key={s} className="flex w-64 shrink-0 flex-col rounded-xl bg-paper-2/70 p-2">
                <header className="flex items-center justify-between px-2 py-2">
                  <h2 className="font-display text-sm font-bold">{t(`st_${s}`)}</h2>
                  <span className="num rounded-full bg-card px-2 text-xs text-muted">{list.length}</span>
                </header>
                <div className="space-y-2">
                  {list.map((p) => {
                    const late = p.due_date && p.due_date.slice(0, 10) < now;
                    return (
                      <Link key={p.id} to={`/projects/${p.id}`}
                        className="block rounded-lg border border-line bg-card p-3 text-sm shadow-sm transition hover:border-peri">
                        <div className="ltr text-start text-xs font-semibold text-accent">{p.number}</div>
                        <div className="mt-1 font-medium leading-snug">{p.company_name}</div>
                        <div className="truncate text-xs text-muted">{p.name}</div>
                        {s === 'design' && p.design_approval && p.design_approval !== 'none' && (
                          <Badge tone={p.design_approval === 'changes_requested' ? 'danger' : p.design_approval === 'approved' ? 'moss' : 'amber'} className="mt-2">
                            <MessageSquareWarning className="size-3" />{t(`ap_${p.design_approval}`)}
                          </Badge>
                        )}
                        <div className="mt-2 flex items-center justify-between text-xs text-muted">
                          <span className="num">{num(p.total_qty)} {t('pcs')}</span>
                          {p.due_date && (
                            <span className={cx('flex items-center gap-1', late && 'font-medium text-danger')}>
                              <CalendarDays className="size-3" />{date(p.due_date)}
                            </span>
                          )}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

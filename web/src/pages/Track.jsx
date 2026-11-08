import { useParams } from 'react-router-dom';
import { Check, Truck } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Badge, Card, Progress, Spinner, projectTone, stepTone, useLoad, cx } from '../components/ui.jsx';
import { LangToggle, Logo } from '../components/Shell.jsx';

// Public order tracking via share link — progress only, no prices.
export default function Track() {
  const { token } = useParams();
  const { t, date, num } = useI18n();
  const { data, loading, error } = useLoad(() => api('track', { token }), [token]);

  const header = (
    <header className="brand-gradient">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
        <Logo light />
        <LangToggle className="text-white/90 hover:bg-white/10" />
      </div>
    </header>
  );

  if (loading && !data) return <>{header}<Spinner /></>;
  if (error || !data) {
    return (
      <div className="min-h-screen bg-paper">
        {header}
        <div className="mx-auto max-w-md px-5 py-20 text-center">
          <h1 className="font-display text-2xl font-bold">{t('trackNotFound')}</h1>
          <p className="mt-2 text-muted">{t('trackNotFoundHint')}</p>
        </div>
      </div>
    );
  }

  const { order, stages, deliveries } = data;
  const done = stages.filter((s) => s.status === 'done').length;

  return (
    <div className="min-h-screen bg-paper">
      {header}
      <main className="mx-auto max-w-3xl px-5 py-8">
        <div className="rise mb-6">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="ltr text-sm font-semibold text-accent">{order.number}</span>
            <Badge tone={projectTone[order.status]}>{t(`status_${order.status}`)}</Badge>
          </div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{order.name}</h1>
          <p className="mt-1 text-muted">{order.company_name}</p>
        </div>

        <Card className="rise rise-1 mb-6 grid gap-5 p-5 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <div className="mb-1.5 flex justify-between text-xs font-semibold text-muted">
              <span>{t('progress')}</span><span className="num">{num(done)}/{stages.length}</span>
            </div>
            <Progress value={stages.length ? done / stages.length : 0} />
          </div>
          <div className="text-sm">
            {order.due_date && <div><span className="text-muted">{t('dueDate')}: </span>{date(order.due_date)}</div>}
            <div><span className="text-muted">{t('delivered')}: </span><span className="num">{num(order.delivered_qty)}/{num(order.total_qty)}</span> {t('pcs')}</div>
          </div>
        </Card>

        <ol className="rise rise-2">
          {stages.map((s, i) => {
            const isDone = s.status === 'done';
            const active = s.status === 'in_progress';
            return (
              <li key={s.stage} className="relative flex gap-4 pb-5">
                {i < stages.length - 1 && <span className={cx('absolute start-[15px] top-9 bottom-0 w-0.5', isDone ? 'bg-moss' : 'bg-line')} />}
                <span className={cx('relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                  isDone ? 'bg-moss text-white' : active ? 'brand-gradient text-white' : 'border border-line bg-card text-muted')}>
                  {isDone ? <Check className="size-4" /> : <span className="num">{i + 1}</span>}
                </span>
                <div className="flex-1 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cx('font-display font-bold', !isDone && !active && 'text-muted')}>{t(`st_${s.stage}`)}</span>
                    <Badge tone={stepTone[s.status]}>{t(`ss_${s.status}`)}</Badge>
                    {s.stage === 'design' && s.approval && s.approval !== 'none' && <span className="text-xs text-muted">· {t(`ap_${s.approval}`)}</span>}
                  </div>
                  <div className="mt-0.5 text-xs text-muted">
                    {s.completed_at ? `${t('completed')}: ${date(s.completed_at)}` : s.started_at ? `${t('started')}: ${date(s.started_at)}` : s.due_date ? `${t('dueDate')}: ${date(s.due_date)}` : ''}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        {deliveries.length > 0 && (
          <Card className="rise rise-3 mt-4 p-5">
            <h2 className="mb-3 flex items-center gap-2 font-display font-bold"><Truck className="size-4 rtl:-scale-x-100" />{t('deliveries')}</h2>
            <ul className="divide-y divide-line text-sm">
              {deliveries.map((d, i) => (
                <li key={i} className="flex justify-between py-2"><span>{date(d.delivered_on)}</span><span className="num font-medium">{num(d.qty)} {t('pcs')}</span></li>
              ))}
            </ul>
          </Card>
        )}
        <p className="mt-10 text-center text-xs text-muted">{t('app')}</p>
      </main>
    </div>
  );
}

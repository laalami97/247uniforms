import { Link } from 'react-router-dom';
import { FileText, ArrowUpRight } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { Badge, Card, Empty, Spinner, quoteTone, useLoad } from '../components/ui.jsx';
import { OrderCard } from './Projects.jsx';

export default function PortalHome() {
  const { t, money, date } = useI18n();
  const { user } = useAuth();
  const { data, loading } = useLoad(async () => {
    const [p, q] = await Promise.all([api('projects.list'), api('quotes.list')]);
    return { projects: p.projects, quotes: q.quotes };
  });

  const open = data?.quotes.filter((q) => q.status === 'sent') || [];

  return (
    <>
      <header className="rise mb-8 border-b border-line pb-6">
        <div className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-accent">{user.company_name || t('clientPortal')}</div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">
          {t('portalHello')}، {user.name.split(' ')[0]}
        </h1>
        <p className="mt-2 text-muted">{t('portalSub')}</p>
      </header>

      {loading && !data ? <Spinner /> : (
        <>
          {open.length > 0 && (
            <section className="mb-10">
              <h2 className="mb-3 font-display text-lg font-bold">{t('awaitingDecision')}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {open.map((q) => (
                  <Link key={q.id} to={`/portal/quotes/${q.id}`} className="rise group">
                    <Card className="flex items-center gap-4 border-peri/60 p-4 transition group-hover:border-peri group-hover:shadow-md">
                      <span className="brand-gradient flex size-11 shrink-0 items-center justify-center rounded-lg text-white"><FileText className="size-5" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{q.title}</div>
                        <div className="text-xs text-muted"><span className="ltr inline-block">{q.number}</span>{q.valid_until && <> · {t('validUntil')} {date(q.valid_until)}</>}</div>
                      </div>
                      <div className="text-end">
                        <div className="num font-semibold">{money(q.total)}</div>
                        <ArrowUpRight className="ms-auto mt-1 size-4 text-muted rtl:-scale-x-100" />
                      </div>
                    </Card>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <h2 className="mb-3 font-display text-lg font-bold">{t('myProjects')}</h2>
          {data.projects.length === 0 ? <Empty>{t('noProjects')}</Empty> : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.projects.map((p, i) => <OrderCard key={p.id} p={p} index={i} portal to={p.flow2 && p.share_token ? `/p/${p.share_token}` : `/portal/projects/${p.id}`} />)}
            </div>
          )}

          {data.quotes.some((q) => q.status !== 'sent') && (
            <section className="mt-10">
              <h2 className="mb-3 font-display text-lg font-bold">{t('yourQuotes')}</h2>
              <Card className="divide-y divide-line">
                {data.quotes.filter((q) => q.status !== 'sent').map((q) => (
                  <Link key={q.id} to={`/portal/quotes/${q.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-paper-2/40">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{q.title}</div>
                      <div className="ltr text-start text-xs text-muted">{q.number}{q.version > 1 ? ` v${q.version}` : ''}</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="num text-sm">{money(q.total)}</span>
                      <Badge tone={quoteTone[q.status]}>{t(`qstatus_${q.status}`)}</Badge>
                    </div>
                  </Link>
                ))}
              </Card>
            </section>
          )}
        </>
      )}
    </>
  );
}

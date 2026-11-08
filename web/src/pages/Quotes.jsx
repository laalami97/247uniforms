import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Badge, Card, Empty, Input, PageHeader, Spinner, quoteTone, useLoad, cx } from '../components/ui.jsx';

const FILTERS = ['', 'draft', 'sent', 'accepted', 'rejected'];

export default function Quotes() {
  const { t, money, date, num } = useI18n();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const { data, loading } = useLoad(() => api('quotes.list', { status }), [status]);

  const s = search.trim().toLowerCase();
  const quotes = (data?.quotes || []).filter((q) => !s || [q.number, q.title, q.company_name].some((x) => x?.toLowerCase().includes(s)));

  return (
    <>
      <PageHeader eyebrow={t('workspace')} title={t('quotes')} />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setStatus(f)}
              className={cx('rounded-full border px-3 py-1 text-sm font-medium transition',
                status === f ? 'border-ink bg-ink text-white' : 'border-line bg-card text-ink-2 hover:border-peri')}>
              {f ? t(`qstatus_${f}`) : t('all')}
            </button>
          ))}
        </div>
        <div className="relative ms-auto w-full max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} className="ps-9" />
        </div>
      </div>

      {loading && !data ? <Spinner /> : quotes.length === 0 ? <Empty /> : (
        <Card className="rise overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-paper-2/60 text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-5 py-3 text-start font-semibold">{t('quoteNo')}</th>
                <th className="px-5 py-3 text-start font-semibold">{t('company')}</th>
                <th className="hidden px-5 py-3 text-end font-semibold md:table-cell">{t('qty')}</th>
                <th className="hidden px-5 py-3 text-end font-semibold sm:table-cell">{t('created')}</th>
                <th className="px-5 py-3 text-end font-semibold">{t('total')}</th>
                <th className="px-5 py-3 text-end font-semibold">{t('status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {quotes.map((q) => (
                <tr key={q.id} className="hover:bg-paper-2/40">
                  <td className="px-5 py-3">
                    <Link to={`/quotes/${q.id}`} className="ltr inline-block font-semibold text-accent hover:underline">
                      {q.number}{q.version > 1 ? ` v${q.version}` : ''}
                    </Link>
                    <div className="truncate text-xs text-muted">{q.title}</div>
                  </td>
                  <td className="px-5 py-3">{q.company_name}</td>
                  <td className="num hidden px-5 py-3 text-end md:table-cell">{num(q.total_qty)}</td>
                  <td className="hidden px-5 py-3 text-end text-muted sm:table-cell">{date(q.created_at)}</td>
                  <td className="num px-5 py-3 text-end font-semibold">{money(q.total)}</td>
                  <td className="px-5 py-3 text-end">
                    {q.project_id
                      ? <Link to={`/projects/${q.project_id}`}><Badge tone="moss">{t('openProject')}</Badge></Link>
                      : <Badge tone={quoteTone[q.status]}>{t(`qstatus_${q.status}`)}</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

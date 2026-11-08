import { useParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Button, Empty, Spinner, useLoad } from '../components/ui.jsx';
import { ItemsTable, TotalsBox } from '../components/Items.jsx';

// Clean A4 quotation for printing / saving as PDF.
export default function QuotePrint() {
  const { id } = useParams();
  const { t, date } = useI18n();
  const { data, loading } = useLoad(() => api('quotes.get', { id }), [id]);

  if (loading && !data) return <Spinner />;
  if (!data) return <Empty>{t('error')}</Empty>;
  const { quote, items } = data;

  return (
    <div className="min-h-screen bg-paper-2 py-8 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] justify-end px-4">
        <Button variant="brand" onClick={() => window.print()}><Printer className="size-4" />{t('print')}</Button>
      </div>
      <article className="mx-auto max-w-[210mm] bg-white p-10 shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b-2 border-brand pb-6">
          <span className="ltr inline-flex items-center gap-2.5">
          <img src="/mark-dark.png" alt="" className="h-12 w-auto" />
          <span className="text-[13px] font-light tracking-[0.28em] text-ink"><b className="font-semibold">24·7</b> UNIFORMS</span>
        </span>
          <div className="text-end">
            <h1 className="font-display text-2xl font-extrabold text-brand">{t('quotation')}</h1>
            <div className="ltr mt-1 text-sm font-semibold">{quote.number}{quote.version > 1 ? ` · v${quote.version}` : ''}</div>
            <div className="mt-1 text-xs text-muted">{t('date')}: {date(quote.sent_at || quote.created_at)}</div>
            {quote.valid_until && <div className="text-xs text-muted">{t('validUntil')}: {date(quote.valid_until)}</div>}
          </div>
        </header>

        <section className="mt-6 grid grid-cols-2 gap-6 text-sm">
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{t('billTo')}</div>
            <div className="font-semibold">{quote.company_name}</div>
            {quote.company_address && <div className="whitespace-pre-line text-ink-2">{quote.company_address}</div>}
            {quote.company_phone && <div className="ltr text-start text-ink-2">{quote.company_phone}</div>}
            {quote.company_email && <div className="ltr text-start text-ink-2">{quote.company_email}</div>}
            {quote.company_trn && <div className="text-ink-2">{t('trn')}: <span className="ltr inline-block">{quote.company_trn}</span></div>}
          </div>
          <div className="text-end">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{t('subject')}</div>
            <div className="font-semibold">{quote.title}</div>
            {quote.delivery_days && <div className="text-ink-2">{t('deliveryDays')}: <span className="num">{quote.delivery_days}</span></div>}
            {quote.created_by_name && <div className="text-ink-2">{t('preparedBy')}: {quote.created_by_name}</div>}
          </div>
        </section>

        <section className="mt-8"><ItemsTable items={items} /></section>

        <section className="mt-6 flex justify-end">
          <TotalsBox className="w-full max-w-xs" totals={quote} discount={quote.discount} vatRate={quote.vat_rate} deposit={quote.deposit_percent} />
        </section>

        {(quote.terms || quote.notes) && (
          <section className="mt-8 grid gap-6 border-t border-line pt-6 text-xs text-ink-2 sm:grid-cols-2">
            {quote.terms && <div><div className="mb-1 font-semibold text-ink">{t('terms')}</div><p className="whitespace-pre-wrap">{quote.terms}</p></div>}
            {quote.notes && <div><div className="mb-1 font-semibold text-ink">{t('notes')}</div><p className="whitespace-pre-wrap">{quote.notes}</p></div>}
          </section>
        )}

        <footer className="mt-12 grid grid-cols-2 gap-10 text-xs text-muted">
          <div className="border-t border-line pt-2">{t('signatureCompany')}</div>
          <div className="border-t border-line pt-2">{t('signatureClient')}</div>
        </footer>
      </article>
    </div>
  );
}

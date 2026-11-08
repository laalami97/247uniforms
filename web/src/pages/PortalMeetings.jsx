import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { ErrorText, PageHeader, Spinner, useLoad } from '../components/ui.jsx';
import { CustomerMeetings } from '../components/Booking.jsx';

// Portal: the company's meetings and measurement visits, with booking.
export default function PortalMeetings() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { data, loading, error, reload } = useLoad(() => api('meetings.list'));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={user.company_name || t('clientPortal')} title={t('meetings')} />
      {loading && !data ? <Spinner /> : error ? <ErrorText code={error.code} /> : (
        <CustomerMeetings data={data} reload={reload} defaults={{ contact_name: user.name || '' }}
          loadSlots={(kind) => api('meetings.slots', { kind })}
          onBook={(f) => api('meetings.create', f)}
          onCancel={(id, reason) => api('meetings.cancel', { id, reason })} />
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { MailX } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Card, ErrorText, Spinner } from '../components/ui.jsx';
import { LangToggle, Logo } from '../components/Shell.jsx';

// One-click stop for customer order emails (link at the bottom of every email).
export default function Unsubscribe() {
  const { token } = useParams();
  const { t } = useI18n();
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    api('email.unsubscribe', { token })
      .then((r) => setState({ done: true, name: r.name }))
      .catch((err) => setState({ error: err.code }));
  }, [token]);

  return (
    <div className="min-h-screen px-4 py-10">
      <div className="mx-auto max-w-md space-y-6">
        <div className="flex items-center justify-between"><Logo /><LangToggle /></div>
        <Card className="p-6 text-center">
          {state.loading && <Spinner />}
          {state.error && <ErrorText code={state.error === 'not_found' ? 'unsubscribeInvalid' : state.error} />}
          {state.done && (
            <div className="space-y-3">
              <MailX className="mx-auto size-8 text-muted" />
              <h1 className="text-lg font-semibold">{t('unsubscribedTitle')}</h1>
              <p className="text-sm text-muted">{t('unsubscribedBody')}</p>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

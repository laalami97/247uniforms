import { useState } from 'react';
import { ShieldAlert, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { Button, Card, ErrorText, Field, Input, PageHeader } from '../components/ui.jsx';

export default function Account() {
  const { t } = useI18n();
  const { user, setUser } = useAuth();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [error, setError] = useState(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(null); setOk(false);
    try {
      await api('changePassword', form);
      setOk(true);
      setForm({ currentPassword: '', newPassword: '' });
      setUser({ ...user, must_change_password: false });
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader eyebrow={user.email} title={t('account')} />
      <Card className="rise max-w-md p-6">
        <h2 className="mb-4 font-display text-lg font-bold">{t('changePassword')}</h2>
        {user.must_change_password && (
          <div className="mb-4 flex gap-2 rounded-lg bg-amber-soft px-3 py-2.5 text-sm text-amber">
            <ShieldAlert className="size-4 shrink-0 translate-y-0.5" />{t('mustChange')}
          </div>
        )}
        <form onSubmit={submit} className="space-y-4">
          <Field label={t('currentPassword')}>
            <Input type="password" required autoComplete="current-password" value={form.currentPassword}
              onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
          </Field>
          <Field label={t('newPassword')} hint={t('passwordHint')}>
            <Input type="password" required minLength={8} autoComplete="new-password" value={form.newPassword}
              onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
          </Field>
          <ErrorText code={error} />
          {ok && <p className="flex items-center gap-2 text-sm text-moss"><CheckCircle2 className="size-4" />{t('passwordChanged')}</p>}
          <Button type="submit" loading={busy}>{t('save')}</Button>
        </form>
      </Card>
    </>
  );
}

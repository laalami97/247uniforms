import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { Button, CopyButton, ErrorText, Field, Input, Modal, Select, useLoad } from './ui.jsx';

export function CredentialsModal({ creds, onClose }) {
  const { t } = useI18n();
  if (!creds) return null;
  const url = `${window.location.origin}/login`;
  const text = `${t('signInAt')}: ${url}\n${t('email')}: ${creds.email}\n${t('password')}: ${creds.password}`;
  return (
    <Modal open title={t('tempPasswordTitle')} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t('tempPasswordBody')}</p>
        <div className="ltr space-y-2 rounded-lg border border-line bg-paper-2/60 p-4 text-start font-mono text-sm">
          <div><span className="text-muted">URL&nbsp;&nbsp;&nbsp;&nbsp;</span>{url}</div>
          <div><span className="text-muted">Email&nbsp;&nbsp;</span>{creds.email}</div>
          <div className="flex items-center gap-2"><KeyRound className="size-4 text-accent" /><span className="font-semibold tracking-wider">{creds.password}</span></div>
        </div>
        <div className="flex justify-end gap-2">
          <CopyButton text={text} />
          <Button onClick={onClose}>{t('close')}</Button>
        </div>
      </div>
    </Modal>
  );
}

export function InviteModal({ open, onClose, onDone, presetCompany, presetRole = 'client', presetName = '', presetEmail = '' }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [creds, setCreds] = useState(null);
  const companies = useLoad(() => (open ? api('companies.options') : Promise.resolve(null)), [open]);

  if (open && !form) setForm({ role: presetRole, company_id: presetCompany || '', name: presetName, email: presetEmail });
  if (!open && form) setForm(null);

  if (creds) return <CredentialsModal creds={creds} onClose={() => { setCreds(null); onClose(); }} />;
  if (!open || !form) return null;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const roles = user.role === 'admin' ? ['client', 'service', 'sales', 'finance', 'production', 'admin'] : ['client'];

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api('users.invite', form);
      onDone?.();
      setCreds({ email: r.user.email, password: r.tempPassword });
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <Modal open title={t('inviteUser')} onClose={onClose}>
      <form onSubmit={save} className="grid grid-cols-2 gap-4">
        <Field label={t('name')}><Input required autoFocus value={form.name} onChange={set('name')} /></Field>
        <Field label={t('email')}><Input required type="email" value={form.email} onChange={set('email')} className="ltr text-start" /></Field>
        <Field label={t('role')}>
          <Select value={form.role} onChange={set('role')}>
            {roles.map((r) => <option key={r} value={r}>{t(`role_${r}`)}</option>)}
          </Select>
          {form.role !== 'client' && <span className="mt-1 block text-xs text-muted">{t(`roleHint_${form.role}`)}</span>}
        </Field>
        {form.role === 'client' && (
          <Field label={t('company')}>
            <Select required value={form.company_id} onChange={set('company_id')}>
              <option value="">{t('none')}</option>
              {companies.data?.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        <div className="col-span-2"><ErrorText code={error} /></div>
        <div className="col-span-2 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" loading={busy}>{t('inviteUser')}</Button>
        </div>
      </form>
    </Modal>
  );
}

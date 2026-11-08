import { useState } from 'react';
import { Link } from 'react-router-dom';
import { UserPlus, KeyRound, Trash2, SlidersHorizontal, Check } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { Avatar, Badge, Button, Card, Empty, ErrorText, Field, Modal, PageHeader, Select, Spinner, cx, useLoad } from '../components/ui.jsx';
import { CredentialsModal, InviteModal } from '../components/Invite.jsx';

function UserTable({ users, onReset, onDelete, onPerms, canManage }) {
  const { t, date } = useI18n();
  const { user: me } = useAuth();
  if (users.length === 0) return <Empty />;
  return (
    <Card className="rise overflow-hidden">
      <ul className="divide-y divide-line">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
            <Avatar name={u.name} client={u.role === 'client'} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{u.name}</span>
                <Badge tone={{ admin: 'ink', sales: 'sky', service: 'accent', finance: 'amber', production: 'moss', client: 'accent' }[u.role]}>{t(`role_${u.role}`)}</Badge>
                {u.custom_perms && <Badge tone="amber">{t('customPerms')}</Badge>}
              </div>
              {u.role !== 'client' && u.perms && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {u.perms.map((p) => <span key={p} className="rounded bg-paper-2 px-1.5 py-0.5 text-[11px] text-ink-2">{t(`perm_${p}`)}</span>)}
                </div>
              )}
              <div className="ltr truncate text-start text-xs text-muted">{u.email}</div>
            </div>
            {u.company_name && (
              <Link to={`/companies/${u.company_id}`} className="text-sm text-ink-2 hover:underline">{u.company_name}</Link>
            )}
            <div className="w-40 text-xs text-muted">
              {u.last_login_at ? `${t('lastLogin')}: ${date(u.last_login_at)}` : t('pendingFirstLogin')}
            </div>
            {canManage(u) && u.id !== me.id ? (
              <div className="flex gap-1">
                {onPerms && u.role !== 'client' && (
                  <Button size="icon" variant="ghost" title={t('permissions')} aria-label={t('permissions')} onClick={() => onPerms(u)}><SlidersHorizontal className="size-4" /></Button>
                )}
                <Button size="icon" variant="ghost" title={t('resetPassword')} aria-label={t('resetPassword')} onClick={() => onReset(u)}><KeyRound className="size-4" /></Button>
                <Button size="icon" variant="danger" title={t('delete')} aria-label={t('delete')} onClick={() => onDelete(u)}><Trash2 className="size-4" /></Button>
              </div>
            ) : <div className="w-[68px]" />}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function Team() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { data, loading, reload } = useLoad(() => api('users.list'));
  const [inviting, setInviting] = useState(false);
  const [creds, setCreds] = useState(null);
  const [permsFor, setPermsFor] = useState(null);

  if (loading && !data) return <Spinner />;
  const staff = data.users.filter((u) => u.role !== 'client');
  const clients = data.users.filter((u) => u.role === 'client');
  const canManage = (u) => user.role === 'admin' || u.role === 'client';

  async function reset(u) {
    const r = await api('users.resetPassword', { id: u.id });
    setCreds({ email: u.email, password: r.tempPassword });
  }
  async function remove(u) {
    if (!confirm(t('confirmDelete'))) return;
    await api('users.delete', { id: u.id });
    reload();
  }

  return (
    <>
      <PageHeader eyebrow={t('workspace')} title={t('team')}
        actions={<Button variant="brand" onClick={() => setInviting(true)}><UserPlus className="size-4" />{t('inviteUser')}</Button>} />
      <h2 className="mb-3 font-display text-lg font-bold">{t('staffUsers')}</h2>
      <UserTable users={staff} onReset={reset} onDelete={remove} canManage={canManage} onPerms={user.perms?.includes('admin') ? setPermsFor : null} />
      <h2 className="mt-10 mb-3 font-display text-lg font-bold">{t('clientUsers')}</h2>
      <UserTable users={clients} onReset={reset} onDelete={remove} canManage={canManage} />

      <InviteModal open={inviting} presetRole={user.role === 'admin' ? 'sales' : 'client'} onClose={() => setInviting(false)} onDone={reload} />
      <CredentialsModal creds={creds} onClose={() => setCreds(null)} />
      <PermissionsModal target={permsFor} all={data.permissions || []} rolePerms={data.role_perms || {}}
        onClose={(done) => { setPermsFor(null); if (done) reload(); }} />
    </>
  );
}

const STAFF_ROLES = ['sales', 'service', 'finance', 'production', 'admin'];

// Admin: a staff member's role and exactly what they may do. "Role defaults" clears the custom set.
function PermissionsModal({ target, all, rolePerms, onClose }) {
  const { t } = useI18n();
  const [role, setRole] = useState('sales');
  const [perms, setPerms] = useState([]);
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [seeded, setSeeded] = useState(null);
  if (target && seeded !== target.id) {
    setSeeded(target.id); setRole(target.role); setPerms(target.perms || []); setCustom(!!target.custom_perms); setError(null);
  }
  if (!target) { if (seeded !== null) setSeeded(null); return null; }

  const isAdminRole = role === 'admin';
  const shown = isAdminRole ? all : custom ? perms : (rolePerms[role] || []);
  const toggle = (p) => { setCustom(true); setPerms((cur) => { const base = custom ? cur : (rolePerms[role] || []); return base.includes(p) ? base.filter((x) => x !== p) : [...base, p]; }); };

  async function save() {
    setBusy(true); setError(null);
    try {
      await api('users.setPermissions', { id: target.id, role, permissions: custom && !isAdminRole ? perms : null });
      onClose(true);
    } catch (e) { setError(e.code); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={() => onClose(false)} title={`${t('permissions')} · ${target.name}`} width="max-w-xl">
      <div className="space-y-4">
        <Field label={t('role')} hint={t('roleDefaultsHint')}>
          <Select value={role} onChange={(e) => { setRole(e.target.value); setCustom(false); }}>
            {STAFF_ROLES.map((r) => <option key={r} value={r}>{t(`role_${r}`)}</option>)}
          </Select>
        </Field>
        {isAdminRole && <p className="rounded-lg bg-paper-2 px-3 py-2 text-sm text-ink-2">{t('adminAllPerms')}</p>}
        <ul className="divide-y divide-line rounded-lg border border-line">
          {all.filter((p) => p !== 'admin').map((p) => {
            const on = shown.includes(p);
            return (
              <li key={p}>
                <label className={cx('flex cursor-pointer items-start gap-3 px-4 py-3', isAdminRole && 'cursor-default opacity-60')}>
                  <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand)]" checked={on} disabled={isAdminRole} onChange={() => toggle(p)} />
                  <span>
                    <span className="block text-sm font-semibold">{t(`perm_${p}`)}</span>
                    <span className="block text-xs text-muted">{t(`perm_${p}_hint`)}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">{custom && !isAdminRole ? t('customPerms') : t('roleDefaults')}</span>
          <div className="flex gap-2">
            {custom && !isAdminRole && <Button variant="ghost" onClick={() => setCustom(false)}>{t('resetToRole')}</Button>}
            <Button variant="brand" loading={busy} onClick={save}><Check className="size-4" />{t('save')}</Button>
          </div>
        </div>
        <ErrorText code={error} />
      </div>
    </Modal>
  );
}

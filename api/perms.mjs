// Per-user permissions. A user's role gives a default set; an admin can replace it with a custom list.
export const PERMISSIONS = ['customers', 'crm', 'sell', 'finance', 'payments', 'prices', 'production', 'meetings', 'admin'];

export const ROLE_PERMS = {
  admin: PERMISSIONS,
  sales: ['customers', 'crm', 'sell', 'payments', 'prices', 'production', 'meetings'],
  service: ['customers', 'crm', 'prices', 'meetings'],
  finance: ['customers', 'finance', 'payments', 'prices'],
  production: ['production'],
  client: [],
};

// Admins always keep every permission so nobody can lock the workspace out.
export function permsOf(u) {
  if (!u) return [];
  if (u.role === 'admin') return PERMISSIONS;
  if (u.role === 'client') return [];
  return Array.isArray(u.permissions) ? u.permissions.filter((p) => PERMISSIONS.includes(p)) : ROLE_PERMS[u.role] || [];
}

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import { useI18n } from './i18n.jsx';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const { setLang } = useI18n();
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api('me')
      .then(({ user }) => setUser(user))
      .catch(() => setToken(null))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const onLogout = () => setUser(null);
    window.addEventListener('u247:logout', onLogout);
    return () => window.removeEventListener('u247:logout', onLogout);
  }, []);

  const signIn = useCallback(({ token, user }) => {
    setToken(token);
    setUser(user);
    if (user.lang) setLang(user.lang);
  }, [setLang]);

  const signOut = useCallback(() => { setToken(null); setUser(null); }, []);

  const role = user?.role;
  const isStaff = ['admin', 'sales', 'service', 'finance', 'production'].includes(role);
  // Permissions come from the server (role defaults or a per-user custom set).
  const perms = isStaff ? (user?.perms || []) : [];
  const has = (p) => perms.includes(p);
  const canSell = has('sell');
  const isAdmin = has('admin');
  const canCrm = has('crm');
  const canFinance = has('finance');
  const canPay = has('payments');
  const canProduce = has('production');
  const isOffice = has('customers');
  const canMeet = has('meetings');
  const seesMoney = role === 'client' || has('prices');

  return (
    <AuthContext.Provider value={{
      user, setUser, ready, signIn, signOut, isStaff, canSell, isAdmin, canCrm, canFinance, canPay, canProduce, isOffice, canMeet, seesMoney, perms,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

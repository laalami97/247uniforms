import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import { Button, ErrorText, Field, Input, Spinner } from '../components/ui.jsx';
import { LangToggle, Logo } from '../components/Shell.jsx';

export default function Login() {
  const { t } = useI18n();
  const { signIn } = useAuth();
  const [needsSetup, setNeedsSetup] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    api('setupStatus').then((r) => setNeedsSetup(r.needsSetup)).catch(() => {
      // Unreachable / waking-up server: assume first-run setup so the admin account can always be created.
      setNeedsSetup(true);
    });
  };
  useEffect(refresh, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      signIn(await api(needsSetup ? 'setup' : 'login', form));
    } catch (err) {
      setError(err.code);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-ink p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <Logo light />
        <div className="relative z-10 max-w-lg">
          <p className="rise font-display text-4xl font-bold leading-[1.25] xl:text-5xl">
            {t('tagline')}
          </p>
          <div className="rise rise-2 mt-10 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-white/10 bg-white/10 text-sm">
            {[t('deals'), t('projects'), t('clientPortal')].map((s, i) => (
              <div key={s} className="bg-ink px-4 py-4">
                <div className="num font-mono text-xs text-peri">0{i + 1}</div>
                <div className="mt-1 text-white/80">{s}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="text-xs text-white/40">© {new Date().getFullYear()} {t('app')}</div>
        <div aria-hidden className="brand-gradient pointer-events-none absolute -end-32 -top-24 size-[460px] rounded-full opacity-40 blur-3xl" />
        <div aria-hidden className="brand-gradient pointer-events-none absolute -bottom-40 -start-20 size-[380px] rounded-full opacity-25 blur-3xl" />
      </section>

      <section className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <div className="lg:invisible"><Logo /></div>
          <LangToggle className="text-ink-2 hover:bg-paper-2" />
        </div>
        <div className="flex flex-1 items-center justify-center">
          {needsSetup === null ? <Spinner /> : (
            <form onSubmit={submit} className="rise w-full max-w-sm space-y-5">
              <div>
                <h1 className="font-display text-3xl font-extrabold tracking-tight">
                  {needsSetup ? t('setupTitle') : t('welcomeBack')}
                </h1>
                <p className="mt-2 text-sm text-muted">{needsSetup ? t('setupSub') : t('signInSub')}</p>
              </div>
              {needsSetup && (
                <Field label={t('name')}><Input required value={form.name} onChange={set('name')} autoComplete="name" /></Field>
              )}
              <Field label={t('email')}>
                <Input required type="email" value={form.email} onChange={set('email')} autoComplete="email" className="ltr text-start" />
              </Field>
              <Field label={t('password')} hint={needsSetup ? t('passwordHint') : null}>
                <Input required type="password" minLength={needsSetup ? 8 : undefined} value={form.password}
                  onChange={set('password')} autoComplete={needsSetup ? 'new-password' : 'current-password'} />
              </Field>
              <ErrorText code={error} />
              <Button type="submit" variant="brand" loading={busy} className="w-full">{needsSetup ? t('createAdmin') : t('signIn')}</Button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

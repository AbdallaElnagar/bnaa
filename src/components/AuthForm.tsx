'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { dict, type Locale } from '@/lib/i18n';
import Logo from './Logo';
export default function AuthForm({ mode, locale, next }: { mode: 'login' | 'register'; locale: Locale; next?: string }) {
  const dest = next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
  const t = dict[locale]; const router = useRouter();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [name, setName] = useState(''); const [error, setError] = useState(''); const [info, setInfo] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setInfo('');
    const supabase = createClient();
    if (mode === 'register') {
      const { data, error } = await supabase.auth.signUp({ email, password,
        options: { data: { full_name: name }, emailRedirectTo: `${location.origin}/auth/callback` } });
      if (error) setError(t.error);
      else if (!data.session) setInfo(t.checkEmail);
      else router.push(dest);
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setError(locale === 'ar' ? 'بيانات الدخول غير صحيحة.' : 'Invalid login credentials.'); else { router.push(dest); router.refresh(); }
    }
    setBusy(false);
  }
  const input = 'w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20';
  return (
    <form onSubmit={submit} className="w-full max-w-md rounded-2xl bg-surface p-8 shadow-sm">
      <div className="mb-6 text-center">
        <Logo size={72} className="mx-auto mb-3 rounded-2xl" />
        <h1 className="text-2xl font-bold text-navy">{t.app}</h1>
        <p className="mt-1 text-sm text-muted">{t.tagline}</p>
      </div>
      {mode === 'register' && <label className="mb-4 block text-sm font-medium">{t.name}
        <input className={input} value={name} onChange={e=>setName(e.target.value)} required /></label>}
      <label className="mb-4 block text-sm font-medium">{t.email}
        <input className={input} type="email" dir="ltr" value={email} onChange={e=>setEmail(e.target.value)} required /></label>
      <label className="mb-4 block text-sm font-medium">{t.password}
        <input className={input} type="password" dir="ltr" value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} /></label>
      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {info && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{info}</p>}
      <button disabled={busy} className="w-full rounded-lg bg-brand py-2.5 font-semibold text-white disabled:opacity-60">
        {mode === 'login' ? t.login : t.register}</button>
      <p className="mt-4 text-center text-sm text-muted">
        <Link className="text-brand" href={`${mode === 'login' ? '/register' : '/login'}${dest !== '/dashboard' ? `?next=${encodeURIComponent(dest)}` : ''}`}>
          {mode === 'login' ? t.noAccount : t.haveAccount}</Link></p>
      {mode === 'login' && <p className="mt-3 text-center text-sm">
        <Link className="text-brand" href="/reset-password">{t.app === 'بنّاء' ? 'نسيت كلمة المرور؟' : 'Forgot your password?'}</Link></p>}
      <p className="mt-3 text-center text-xs text-muted">
        <Link className="hover:text-brand" href="/privacy">{t.app === 'بنّاء' ? 'سياسة الخصوصية' : 'Privacy Policy'}</Link>
        {' · '}
        <Link className="hover:text-brand" href="/terms">{t.app === 'بنّاء' ? 'شروط الاستخدام' : 'Terms of Use'}</Link>
        {' · '}
        <Link className="hover:text-brand" href="/contact">{t.app === 'بنّاء' ? 'تواصل معنا' : 'Contact us'}</Link>
      </p>
    </form>
  );
}

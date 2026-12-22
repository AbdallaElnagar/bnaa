'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Logo from './Logo';
import type { Locale } from '@/lib/i18n';

export default function ResetPasswordForm({ locale }: { locale: Locale }) {
  const ar = locale === 'ar';
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => setHasSession(!!data.user));
  }, []);

  async function requestLink(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setInfo('');
    const { error } = await createClient().auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}/auth/callback?next=/reset-password`,
    });
    // Always show the same message so account existence is not leaked.
    void error;
    setInfo(ar
      ? 'لو البريد مسجل عندنا، هيوصلك رابط إعادة تعيين كلمة المرور.'
      : 'If that email is registered, a password reset link is on its way.');
    setBusy(false);
  }

  async function setNewPassword(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setInfo('');
    const { error } = await createClient().auth.updateUser({ password });
    if (error) setError(ar ? 'حدث خطأ، حاول مرة أخرى.' : 'Something went wrong, try again.');
    else { router.push('/dashboard'); router.refresh(); }
    setBusy(false);
  }

  const input = 'w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20';
  return (
    <form onSubmit={hasSession ? setNewPassword : requestLink}
      className="w-full max-w-md rounded-2xl bg-surface p-8 shadow-sm">
      <div className="mb-6 text-center">
        <Logo size={72} className="mx-auto mb-3 rounded-2xl" />
        <h1 className="text-2xl font-bold text-navy">
          {ar ? 'إعادة تعيين كلمة المرور' : 'Reset your password'}
        </h1>
      </div>
      {hasSession ? (
        <label className="mb-4 block text-sm font-medium">
          {ar ? 'كلمة المرور الجديدة' : 'New password'}
          <input className={input} type="password" dir="ltr" value={password}
            onChange={e => setPassword(e.target.value)} required minLength={8} />
        </label>
      ) : (
        <label className="mb-4 block text-sm font-medium">
          {ar ? 'البريد الإلكتروني' : 'Email'}
          <input className={input} type="email" dir="ltr" value={email}
            onChange={e => setEmail(e.target.value)} required />
        </label>
      )}
      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {info && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{info}</p>}
      <button disabled={busy || hasSession === null}
        className="w-full rounded-lg bg-brand py-2.5 font-semibold text-white disabled:opacity-60">
        {hasSession
          ? (ar ? 'حفظ كلمة المرور الجديدة' : 'Save new password')
          : (ar ? 'إرسال رابط إعادة التعيين' : 'Send reset link')}
      </button>
      <p className="mt-4 text-center text-sm text-muted">
        <Link className="text-brand" href="/login">
          {ar ? 'رجوع لتسجيل الدخول' : 'Back to log in'}
        </Link>
      </p>
    </form>
  );
}

import { cookies } from 'next/headers';
import ResetPasswordForm from '@/components/ResetPasswordForm';
import type { Locale } from '@/lib/i18n';

export const metadata = { title: 'Reset password — Benaa | إعادة تعيين كلمة المرور — بنّاء' };

export default async function ResetPasswordPage() {
  const locale: Locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  return (
    <main className="flex min-h-screen items-center justify-center bg-navy/5 p-4">
      <ResetPasswordForm locale={locale} />
    </main>
  );
}

import Link from 'next/link';
import LegalPage, { legalLocale } from '@/components/LegalPage';

export const metadata = { title: 'Contact — Benaa | تواصل معنا — بنّاء' };

export default async function ContactPage() {
  const locale = await legalLocale();
  const ar = locale === 'ar';
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim();
  return (
    <LegalPage locale={locale} updated="2026-12-22"
      title={ar ? 'تواصل معنا' : 'Contact us'}
      sections={ar ? [
        { heading: 'الدعم الفني والمبيعات', body: [
          'لأي استفسار عن الاشتراكات أو الدعم الفني أو طلب تصدير/حذف بيانات شركتك، راسلنا واذكر اسم شركتك والبريد المسجل به حسابك حتى نتحقق من هويتك قبل تنفيذ أي طلب يخص البيانات.',
        ]},
        { heading: 'قبل أن تراسلنا', body: [
          'معظم الإعدادات متاحة من داخل حسابك: إدارة الفريق والصلاحيات، خطة الاشتراك وسجل المدفوعات، وتصدير التقارير بصيغة CSV.',
        ]},
      ] : [
        { heading: 'Support and sales', body: [
          'For subscription questions, technical support, or a request to export/delete your company data, write to us with your company name and the email your account is registered with, so we can verify your identity before acting on data requests.',
        ]},
        { heading: 'Before you write', body: [
          'Most settings are available inside your account: team and role management, subscription plan and payment history, and CSV report export.',
        ]},
      ]}>
      <div className="flex flex-wrap gap-3">
        {supportEmail ? (
          <a href={`mailto:${supportEmail}`}
            className="rounded-xl bg-brand px-5 py-3 font-bold text-white hover:brightness-110">
            {supportEmail}
          </a>
        ) : (
          <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {ar
              ? 'بريد الدعم الرسمي قيد الإعداد مع الدومين الخاص. حتى ذلك الحين، سجل الدخول إلى حسابك وتواصل من البريد المسجل به.'
              : 'The official support email is being set up with our custom domain. Until then, log in to your account and reach us from your registered email.'}
          </p>
        )}
        <Link href="/login"
          className="rounded-xl border border-slate-300 px-5 py-3 font-bold text-navy hover:bg-slate-50">
          {ar ? 'تسجيل الدخول' : 'Log in'}
        </Link>
      </div>
    </LegalPage>
  );
}

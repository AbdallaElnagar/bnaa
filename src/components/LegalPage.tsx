import Link from 'next/link';
import { cookies } from 'next/headers';
import Logo from './Logo';
import LanguageToggle from './LanguageToggle';
import type { Locale } from '@/lib/i18n';

export type LegalSection = { heading: string; body: string[] };

export async function legalLocale(): Promise<Locale> {
  return (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
}

export default function LegalPage({ locale, title, updated, sections, children }: {
  locale: Locale; title: string; updated: string;
  sections: LegalSection[]; children?: React.ReactNode;
}) {
  const ar = locale === 'ar';
  return (
    <div className="min-h-screen bg-[#F5F7FA]">
      <header className="bg-navy text-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 md:px-6">
          <Link href="/" className="flex items-center gap-3">
            <Logo size={40} className="ring-1 ring-white/25" />
            <span className="text-lg font-extrabold">{ar ? 'بنّاء' : 'Benaa'}</span>
          </Link>
          <LanguageToggle locale={locale} />
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-10 md:px-6">
        <h1 className="text-3xl font-extrabold text-navy">{title}</h1>
        <p className="mt-2 text-sm text-muted">
          {ar ? 'آخر تحديث:' : 'Last updated:'} {updated}
        </p>
        <div className="mt-8 space-y-7 rounded-3xl bg-surface p-6 shadow-sm ring-1 ring-slate-200 md:p-9">
          {sections.map(s => (
            <section key={s.heading}>
              <h2 className="text-lg font-bold text-navy">{s.heading}</h2>
              {s.body.map((p, i) => (
                <p key={i} className="mt-2 leading-8 text-slate-700">{p}</p>
              ))}
            </section>
          ))}
          {children}
        </div>
        <nav className="mt-8 flex flex-wrap gap-4 text-sm font-semibold text-brand">
          <Link href="/privacy">{ar ? 'سياسة الخصوصية' : 'Privacy Policy'}</Link>
          <Link href="/terms">{ar ? 'شروط الاستخدام' : 'Terms of Use'}</Link>
          <Link href="/contact">{ar ? 'تواصل معنا' : 'Contact us'}</Link>
          <Link href="/">{ar ? 'الرئيسية' : 'Home'}</Link>
        </nav>
      </main>
    </div>
  );
}

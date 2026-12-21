'use client';
export default function LanguageToggle({ locale }: { locale: 'ar' | 'en' }) {
  const next = locale === 'ar' ? 'en' : 'ar';
  return <button className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-navy"
    onClick={() => { document.cookie = `locale=${next}; path=/; max-age=31536000`; location.reload(); }}>
    {locale === 'ar' ? 'English' : 'العربية'}</button>;
}

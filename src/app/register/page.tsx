import { cookies } from 'next/headers';
import AuthForm from '@/components/AuthForm';
import LanguageToggle from '@/components/LanguageToggle';
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
    <div className="self-end"><LanguageToggle locale={locale} /></div>
    <AuthForm mode="register" locale={locale} next={next} /></main>;
}

import Link from 'next/link';
import { cookies } from 'next/headers';
import LanguageToggle from '@/components/LanguageToggle';
import { AcceptInviteButton } from '@/components/Forms';
import { createClient } from '@/lib/supabase/server';
import { dict } from '@/lib/i18n';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  const t = dict[locale];
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const next = encodeURIComponent(`/invite/${token}`);
  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
    <div className="self-end"><LanguageToggle locale={locale} /></div>
    <div className="w-full max-w-md rounded-2xl bg-surface p-8 shadow-sm">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-navy text-xl font-bold text-white">ب</div>
        <h1 className="text-2xl font-bold text-navy">{t.inviteTitle}</h1>
        <p className="mt-1 text-sm text-muted">{t.tagline}</p>
      </div>
      {user
        ? <>
            <p className="mb-4 text-sm text-muted" dir="ltr">{user.email}</p>
            <AcceptInviteButton locale={locale} token={token} />
          </>
        : <>
            <p className="mb-4 text-sm text-muted">{t.inviteLoginFirst}</p>
            <div className="flex flex-wrap gap-2">
              <Link href={`/login?next=${next}`}
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">{t.login}</Link>
              <Link href={`/register?next=${next}`}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-navy">{t.register}</Link>
            </div>
          </>}
    </div>
  </main>;
}

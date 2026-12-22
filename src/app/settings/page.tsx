import Link from 'next/link';
import Shell from '@/components/Shell';
import { requireSession } from '@/lib/session';
import { dict } from '@/lib/i18n';
export default async function Page() {
  const { locale, memberships } = await requireSession();
  const t = dict[locale]; const org = memberships[0] as any;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-6 text-2xl font-bold text-navy">{t.settings}</h1>
    <Link href="/settings/team"
      className="mb-4 block rounded-2xl bg-surface p-6 shadow-sm hover:shadow">
      <div className="text-lg font-bold text-navy">{t.team}</div>
      <div className="mt-1 text-sm text-muted">{t.viewTeam}</div>
    </Link>
    <Link href="/settings/subscription"
      className="block rounded-2xl bg-surface p-6 shadow-sm hover:shadow">
      <div className="text-lg font-bold text-navy">{t.subscription}</div>
      <div className="mt-1 text-sm text-muted">{t.viewSubscription}</div>
    </Link>
  </Shell>;
}

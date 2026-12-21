import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { requireSession } from '@/lib/session';
import { dict } from '@/lib/i18n';
export default async function Dashboard() {
  const { locale, memberships } = await requireSession();
  const t = dict[locale];
  const org = memberships[0] as any;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-6 text-2xl font-bold text-navy">{t.welcome}</h1>
    {!org ? <CreateOrg locale={locale} /> : (
      <div className="rounded-2xl bg-surface p-6 shadow-sm">
        <h2 className="mb-2 text-lg font-bold text-navy">{org.organizations?.name}</h2>
        <p className="text-sm text-muted">{t.empty} — {t.coming}</p>
      </div>)}
  </Shell>;
}

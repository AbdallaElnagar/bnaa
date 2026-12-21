import Shell from '@/components/Shell';
import { requireSession } from '@/lib/session';
import { dict } from '@/lib/i18n';
export default async function Page() {
  const { locale, memberships } = await requireSession();
  const t = dict[locale]; const org = memberships[0] as any;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-6 text-2xl font-bold text-navy">{t.procurement}</h1>
    <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center">
      <p className="font-semibold text-navy">{t.empty}</p>
      <p className="mt-2 text-sm text-muted">{t.coming}</p>
    </div></Shell>;
}

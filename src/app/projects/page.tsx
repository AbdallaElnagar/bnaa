import Link from 'next/link';
import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { ProjectForm, ArchiveButton } from '@/components/Forms';
import { orgData } from '@/lib/data';
import { dict } from '@/lib/i18n';
export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: projects }, { data: clients }] = await Promise.all([
    supabase.from('projects').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('created_at', { ascending: false }),
    supabase.from('clients').select('id,name').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
  ]);
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex items-center justify-between">
      <h1 className="text-2xl font-bold text-navy">{t.projects}</h1><ProjectForm locale={locale} clients={clients ?? []} />
    </div>
    {!projects?.length ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noProjects}</div>
    : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{projects.map((p: any) => (
      <div key={p.id} className="rounded-2xl bg-surface p-5 shadow-sm">
        <Link href={`/projects/${p.id}`} className="text-lg font-bold text-navy hover:text-brand">{p.name}</Link>
        <div className="mt-2 space-y-1 text-sm text-muted">
          {p.code && <div>{t.code}: {p.code}</div>}
          {p.client_name && <div>{t.client}: {p.client_name}</div>}
          {p.location && <div>{t.location}: {p.location}</div>}
          <div>{t.status}: {(t as any)[p.status]}</div>
          {p.budget != null && <div>{t.budget}: {Number(p.budget).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-US')}</div>}
        </div>
        <div className="mt-4 flex gap-2"><ProjectForm locale={locale} project={p} clients={clients ?? []} /><ArchiveButton locale={locale} id={p.id} /></div>
      </div>))}</div>}
  </Shell>;
}

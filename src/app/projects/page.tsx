import Link from 'next/link';
import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { ProjectForm, ArchiveButton, RestoreProjectButton } from '@/components/Forms';
import { orgData } from '@/lib/data';
import { dict } from '@/lib/i18n';
export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: projects }, { data: clients }] = await Promise.all([
    // Archived projects carry deleted_at (soft archive) — include them so
    // they stay visible in the archived section with a Restore action
    // instead of disappearing with no way back.
    supabase.from('projects').select('*').eq('organization_id', orgId)
      .or('deleted_at.is.null,status.eq.archived')
      .order('created_at', { ascending: false }),
    supabase.from('clients').select('id,name').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
  ]);
  const active = (projects ?? []).filter((p: any) => p.status !== 'archived');
  const archived = (projects ?? []).filter((p: any) => p.status === 'archived');
  const card = (p: any) => (
    <div key={p.id} className="rounded-2xl bg-surface p-5 shadow-sm">
      {p.status === 'archived'
        ? <div className="text-lg font-bold text-navy">{p.name}</div>
        : <Link href={`/projects/${p.id}`} className="text-lg font-bold text-navy hover:text-brand">{p.name}</Link>}
      <div className="mt-2 space-y-1 text-sm text-muted">
        {p.code && <div>{t.code}: {p.code}</div>}
        {p.client_name && <div>{t.client}: {p.client_name}</div>}
        {p.location && <div>{t.location}: {p.location}</div>}
        <div>{t.status}: {(t as any)[p.status]}</div>
        {p.budget != null && <div>{t.budget}: {Number(p.budget).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-US')}</div>}
      </div>
      <div className="mt-4 flex gap-2">
        {p.status === 'archived'
          ? <RestoreProjectButton locale={locale} id={p.id} />
          : <><ProjectForm locale={locale} project={p} clients={clients ?? []} /><ArchiveButton locale={locale} id={p.id} /></>}
      </div>
    </div>);
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex items-center justify-between">
      <h1 className="text-2xl font-bold text-navy">{t.projects}</h1><ProjectForm locale={locale} clients={clients ?? []} />
    </div>
    {!active.length ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noProjects}</div>
    : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{active.map(card)}</div>}
    {archived.length > 0 && <>
      <h2 className="mb-4 mt-10 text-xl font-bold text-navy">{t.archivedProjects}</h2>
      <div className="grid gap-4 opacity-80 sm:grid-cols-2 lg:grid-cols-3">{archived.map(card)}</div>
    </>}
  </Shell>;
}

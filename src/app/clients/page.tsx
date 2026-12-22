import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { ClientForm, ArchivePeopleButton } from '@/components/Forms';
import { orgData } from '@/lib/data';
import { dict } from '@/lib/i18n';

export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: clients }, { data: projects }] = await Promise.all([
    supabase.from('clients').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    supabase.from('projects').select('id,name,client_id').eq('organization_id', orgId)
      .is('deleted_at', null),
  ]);
  const projectCount = new Map<string, number>();
  for (const p of projects ?? []) if (p.client_id)
    projectCount.set(p.client_id, (projectCount.get(p.client_id) ?? 0) + 1);
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold text-navy">{t.clients}</h1>
      <ClientForm locale={locale} />
    </div>
    {!clients?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noClients}</div>
      : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{clients.map((c: any) => (
        <div key={c.id} className="rounded-2xl bg-surface p-5 shadow-sm">
          <div className="text-lg font-bold text-navy">{c.name}</div>
          <div className="mt-2 space-y-1 text-sm text-muted">
            {c.contact_name && <div>{t.contactName}: {c.contact_name}</div>}
            {c.phone && <div dir="ltr" className="text-start">{c.phone}</div>}
            {c.email && <div dir="ltr" className="text-start">{c.email}</div>}
            {c.address && <div>{t.address}: {c.address}</div>}
            <div>{t.projects}: {projectCount.get(c.id) ?? 0}</div>
          </div>
          <div className="mt-4 flex gap-2">
            <ClientForm locale={locale} client={c} />
            <ArchivePeopleButton locale={locale} table="clients" id={c.id} />
          </div>
        </div>))}</div>}
  </Shell>;
}

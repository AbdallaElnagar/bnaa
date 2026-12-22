import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { DocumentForm, DocumentDownloadButton, ArchiveDocumentButton } from '@/components/Forms';
import { formatFileSize } from '@/lib/document-files';
import { orgData } from '@/lib/data';
import { dict } from '@/lib/i18n';

const CATEGORIES = ['contract','drawing','permit','invoice','report','correspondence','other'];

export default async function Page({ searchParams }:
  { searchParams: Promise<Record<string, string | undefined>> }) {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const sp = await searchParams;
  let q = supabase.from('documents').select('*').eq('organization_id', orgId)
    .is('deleted_at', null).order('created_at', { ascending: false }).limit(200);
  if (sp.project) q = q.eq('project_id', sp.project);
  if (sp.category && CATEGORIES.includes(sp.category)) q = q.eq('category', sp.category);
  const [{ data: documents }, { data: projects }, { data: clients }] = await Promise.all([
    q,
    supabase.from('projects').select('id,name').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    supabase.from('clients').select('id,name').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
  ]);
  const projectName = new Map((projects ?? []).map((p: any) => [p.id, p.name]));
  const clientName = new Map((clients ?? []).map((c: any) => [c.id, c.name]));
  const input = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold text-navy">{t.documents}</h1>
      <DocumentForm locale={locale} projects={projects ?? []} clients={clients ?? []} orgId={orgId} />
    </div>
    <p className="mb-4 text-sm text-muted">{t.fileUrlHint}</p>
    <form method="get" className="mb-6 flex flex-wrap items-end gap-2">
      <div><label className="mb-1 block text-xs font-semibold text-muted">{t.project}</label>
        <select name="project" defaultValue={sp.project ?? ''} className={input}>
          <option value="">{t.all}</option>
          {(projects ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></div>
      <div><label className="mb-1 block text-xs font-semibold text-muted">{t.documentCategory}</label>
        <select name="category" defaultValue={sp.category ?? ''} className={input}>
          <option value="">{t.all}</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{(t as any)[`doc_${c}`]}</option>)}
        </select></div>
      <button className="rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white">{t.filter}</button>
    </form>
    {!documents?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noDocuments}</div>
      : <div className="space-y-3">{documents.map((d: any) => (
        <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
            {(t as any)[`doc_${d.category}`] ?? d.category}</span>
          <div className="min-w-48 flex-1">
            <div className="font-bold text-navy">{d.title}</div>
            <div className="text-xs text-muted">
              {[d.project_id ? projectName.get(d.project_id) : '',
                d.client_id ? clientName.get(d.client_id) : '',
                d.storage_path ? t.uploadedFile : (d.file_url ? t.externalLink : ''),
                d.file_name, d.file_type, formatFileSize(d.file_size)]
                .filter(Boolean).join(' · ')}
            </div>
          </div>
          {d.storage_path
            ? <DocumentDownloadButton locale={locale} id={d.id} />
            : d.file_url && <a href={d.file_url} target="_blank" rel="noreferrer"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-brand hover:bg-slate-50">
                {t.openFile}</a>}
          <DocumentForm locale={locale} projects={projects ?? []} clients={clients ?? []} document={d} orgId={orgId} />
          <ArchiveDocumentButton locale={locale} id={d.id} />
        </div>))}</div>}
  </Shell>;
}

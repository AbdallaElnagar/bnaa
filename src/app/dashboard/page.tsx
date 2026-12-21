import Link from 'next/link';
import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { orgData } from '@/lib/data';
import { dict } from '@/lib/i18n';
export default async function Dashboard() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><h1 className="mb-6 text-2xl font-bold text-navy">{t.welcome}</h1><CreateOrg locale={locale} /></Shell>;
  const today = new Date().toISOString().slice(0, 10);
  const [projects, open, overdue] = await Promise.all([
    supabase.from('projects').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).is('deleted_at', null),
    supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).is('deleted_at', null).neq('status', 'done'),
    supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).is('deleted_at', null).neq('status', 'done').lt('due_date', today),
  ]);
  const cards = [
    [t.totalProjects, projects.count ?? 0, '/projects'],
    [t.openTasks, open.count ?? 0, '/tasks'],
    [t.overdue, overdue.count ?? 0, '/tasks'],
  ] as const;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-2 text-2xl font-bold text-navy">{t.welcome}</h1>
    <p className="mb-6 text-sm text-muted">{org?.organizations?.name}</p>
    <div className="grid gap-4 sm:grid-cols-3">{cards.map(([label, value, href]) => (
      <Link key={label} href={href} className="rounded-2xl bg-surface p-6 shadow-sm hover:shadow">
        <div className="text-3xl font-bold text-navy">{value}</div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </Link>))}</div>
  </Shell>;
}

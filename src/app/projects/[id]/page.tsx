import Link from 'next/link';
import { notFound } from 'next/navigation';
import Shell from '@/components/Shell';
import { PhaseForm, TaskForm, TaskStatusSelect, FinanceForm } from '@/components/Forms';
import { orgData, memberOptions, financeTotals } from '@/lib/data';
import { formatCents, toCents } from '@/lib/money';
import { dict } from '@/lib/i18n';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) notFound();
  const { data: project } = await supabase.from('projects').select('*')
    .eq('id', id).eq('organization_id', orgId).is('deleted_at', null).single();
  if (!project) notFound();
  const [{ data: phases }, { data: tasks }, members] = await Promise.all([
    supabase.from('project_phases').select('*').eq('project_id', id).is('deleted_at', null).order('sort_order'),
    supabase.from('tasks').select('*').eq('project_id', id).is('deleted_at', null).order('due_date', { nullsFirst: false }),
    memberOptions(supabase, orgId),
  ]);
  const memberName = new Map(members.map(m => [m.id, m.name]));
  const [fin, { data: categories }] = await Promise.all([
    financeTotals(supabase, orgId, id),
    supabase.from('financial_categories').select('id,name,type').eq('organization_id', orgId).is('deleted_at', null),
  ]);
  const phaseName = new Map((phases ?? []).map((p: any) => [p.id, p.name]));
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <Link href="/projects" className="text-sm text-brand">← {t.backToProjects}</Link>
    <h1 className="mb-2 mt-2 text-2xl font-bold text-navy">{project.name}</h1>
    <div className="mb-6 flex flex-wrap gap-4 text-sm text-muted">
      <span>{t.status}: {(t as any)[project.status]}</span>
      {project.client_name && <span>{t.client}: {project.client_name}</span>}
      {project.location && <span>{t.location}: {project.location}</span>}
      {project.start_date && <span>{t.startDate}: {project.start_date}</span>}
      {project.end_date && <span>{t.endDate}: {project.end_date}</span>}
      {project.budget != null && <span>{t.budget}: {Number(project.budget).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-US')}</span>}
    </div>
    {project.description && <p className="mb-6 text-sm text-ink">{project.description}</p>}
    <h2 className="mb-3 text-lg font-bold text-navy">{t.projectFinance}</h2>
    <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {([[t.totalExpenses, fin.totalExpenses],[t.totalRevenues, fin.totalRevenues],[t.net, fin.net]] as const).map(([label, cents]) => (
        <div key={label} className="rounded-2xl bg-surface p-5 shadow-sm">
          <div className="text-xl font-bold text-navy">{formatCents(cents, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
          <div className="mt-1 text-sm text-muted">{label}</div>
        </div>))}
      {project.budget != null && <div className="rounded-2xl bg-surface p-5 shadow-sm">
        <div className="text-xl font-bold text-navy">{formatCents(toCents(project.budget) - fin.totalExpenses, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
        <div className="mt-1 text-sm text-muted">{t.budgetRemaining}</div>
      </div>}
    </div>
    <div className="mb-8 flex flex-wrap gap-2">
      <FinanceForm locale={locale} kind="expense" projects={[{ id, name: project.name }]} categories={categories ?? []} fixedProjectId={id} />
      <FinanceForm locale={locale} kind="revenue" projects={[{ id, name: project.name }]} categories={categories ?? []} fixedProjectId={id} />
    </div>
    <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold text-navy">{t.phases}</h2><PhaseForm locale={locale} projectId={id} /></div>
    {!phases?.length ? <p className="mb-8 text-sm text-muted">{t.noPhases}</p>
    : <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{phases.map((ph: any) => (
      <div key={ph.id} className="rounded-2xl bg-surface p-4 shadow-sm">
        <div className="font-bold text-navy">{ph.name}</div>
        <div className="mt-1 text-sm text-muted">{(t as any)[ph.status]}{ph.start_date ? ` · ${ph.start_date}` : ''}{ph.end_date ? ` → ${ph.end_date}` : ''}</div>
      </div>))}</div>}
    <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold text-navy">{t.tasks}</h2>
      <TaskForm locale={locale} projects={[{ id, name: project.name }]} phases={phases ?? []} members={members} fixedProjectId={id} /></div>
    {!tasks?.length ? <p className="text-sm text-muted">{t.noTasks}</p>
    : <div className="space-y-3">{tasks.map((task: any) => (
      <div key={task.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
        <div className="min-w-40 flex-1">
          <div className="font-semibold text-navy">{task.title}</div>
          <div className="text-xs text-muted">
            {(t as any)[task.priority]}{task.phase_id ? ` · ${phaseName.get(task.phase_id) ?? ''}` : ''}
            {task.assignee_member_id ? ` · ${memberName.get(task.assignee_member_id) ?? ''}` : ''}
            {task.due_date ? ` · ${t.dueDate}: ${task.due_date}` : ''} · {task.progress}%
          </div>
        </div>
        <TaskStatusSelect locale={locale} id={task.id} status={task.status} />
        <TaskForm locale={locale} projects={[{ id, name: project.name }]} phases={phases ?? []} members={members} task={task} />
      </div>))}</div>}
  </Shell>;
}

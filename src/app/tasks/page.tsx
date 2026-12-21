import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { TaskForm, TaskStatusSelect } from '@/components/Forms';
import { orgData, memberOptions } from '@/lib/data';
import { dict } from '@/lib/i18n';
export default async function Page({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams;
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: projects }, { data: phases }, members] = await Promise.all([
    supabase.from('projects').select('id,name').eq('organization_id', orgId).is('deleted_at', null).order('name'),
    supabase.from('project_phases').select('id,name,project_id').eq('organization_id', orgId).is('deleted_at', null),
    memberOptions(supabase, orgId),
  ]);
  let q = supabase.from('tasks').select('*').eq('organization_id', orgId).is('deleted_at', null)
    .order('due_date', { nullsFirst: false });
  if (sp.project) q = q.eq('project_id', sp.project);
  if (sp.status) q = q.eq('status', sp.status);
  if (sp.assignee) q = q.eq('assignee_member_id', sp.assignee);
  const { data: tasks } = await q;
  const projectName = new Map((projects ?? []).map((p: any) => [p.id, p.name]));
  const memberName = new Map(members.map(m => [m.id, m.name]));
  const today = new Date().toISOString().slice(0, 10);
  const sel = 'rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white';
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex items-center justify-between">
      <h1 className="text-2xl font-bold text-navy">{t.tasks}</h1>
      {!!projects?.length && <TaskForm locale={locale} projects={projects} phases={phases ?? []} members={members} />}
    </div>
    <form className="mb-6 flex flex-wrap gap-2">
      <select name="project" defaultValue={sp.project ?? ''} className={sel}>
        <option value="">{t.project}: {t.all}</option>
        {(projects ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select name="status" defaultValue={sp.status ?? ''} className={sel}>
        <option value="">{t.status}: {t.all}</option>
        {(['todo','in_progress','done','blocked'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select>
      <select name="assignee" defaultValue={sp.assignee ?? ''} className={sel}>
        <option value="">{t.assignee}: {t.all}</option>
        {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <button className="rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white">{t.all}</button>
    </form>
    {!tasks?.length ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noTasks}</div>
    : <div className="space-y-3">{tasks.map((task: any) => {
      const overdue = task.due_date && task.due_date < today && task.status !== 'done';
      return <div key={task.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
        <div className="min-w-40 flex-1">
          <div className="font-semibold text-navy">{task.title} {overdue && <span className="text-xs font-bold text-red-600">{t.overdue}</span>}</div>
          <div className="text-xs text-muted">
            {projectName.get(task.project_id) ?? ''} · {(t as any)[task.priority]}
            {task.assignee_member_id ? ` · ${memberName.get(task.assignee_member_id) ?? ''}` : ` · ${t.unassigned}`}
            {task.due_date ? ` · ${t.dueDate}: ${task.due_date}` : ''} · {task.progress}%
          </div>
        </div>
        <TaskStatusSelect locale={locale} id={task.id} status={task.status} />
        <TaskForm locale={locale} projects={projects ?? []} phases={phases ?? []} members={members} task={task} />
      </div>; })}</div>}
  </Shell>;
}

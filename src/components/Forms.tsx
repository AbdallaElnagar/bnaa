'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dict, type Locale } from '@/lib/i18n';
import { saveProject, archiveProject, savePhase, saveTask, setTaskStatus, saveExpense, saveRevenue, saveCategory, archiveFinance } from '@/lib/actions';

const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand bg-white';
const label = 'mb-1 block text-xs font-semibold text-muted';
const btn = 'rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-60';
const btnGhost = 'rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-navy hover:bg-slate-50';

function useSubmit(action: (fd: FormData) => Promise<any>, onDone?: () => void) {
  const router = useRouter(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError('');
    const res = await action(new FormData(e.currentTarget));
    setBusy(false);
    if (res?.error) setError(res.error); else { onDone?.(); router.refresh(); }
  }
  return { submit, error, busy };
}

export function ProjectForm({ locale, project }: { locale: Locale; project?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveProject, () => setOpen(false));
  if (!open) return <button className={project ? btnGhost : btn} onClick={() => setOpen(true)}>{project ? t.edit : t.newProject}</button>;
  return <form onSubmit={submit} className="mb-6 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
    {project && <input type="hidden" name="id" value={project.id} />}
    <div><label className={label}>{t.projectName} *</label><input name="name" required minLength={2} defaultValue={project?.name ?? ''} className={input} /></div>
    <div><label className={label}>{t.code}</label><input name="code" defaultValue={project?.code ?? ''} className={input} /></div>
    <div><label className={label}>{t.client}</label><input name="client_name" defaultValue={project?.client_name ?? ''} className={input} /></div>
    <div><label className={label}>{t.location}</label><input name="location" defaultValue={project?.location ?? ''} className={input} /></div>
    <div><label className={label}>{t.status}</label>
      <select name="status" defaultValue={project?.status ?? 'planning'} className={input}>
        {(['planning','active','on_hold','completed','archived'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.budget}</label><input name="budget" type="number" min="0" step="0.01" defaultValue={project?.budget ?? ''} className={input} /></div>
    <div><label className={label}>{t.startDate}</label><input name="start_date" type="date" defaultValue={project?.start_date ?? ''} className={input} /></div>
    <div><label className={label}>{t.endDate}</label><input name="end_date" type="date" defaultValue={project?.end_date ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.description}</label><textarea name="description" rows={2} defaultValue={project?.description ?? ''} className={input} /></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2">
      <button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button>
    </div>
  </form>;
}

export function ArchiveButton({ locale, id }: { locale: Locale; id: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost} onClick={async () => { await archiveProject(id); router.refresh(); }}>{t.archive}</button>;
}

export function PhaseForm({ locale, projectId }: { locale: Locale; projectId: string }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(savePhase, () => setOpen(false));
  if (!open) return <button className={btn} onClick={() => setOpen(true)}>{t.newPhase}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
    <input type="hidden" name="project_id" value={projectId} />
    <div><label className={label}>{t.phaseName} *</label><input name="name" required minLength={2} className={input} /></div>
    <div><label className={label}>{t.status}</label>
      <select name="status" className={input}>
        {(['pending','in_progress','done'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.startDate}</label><input name="start_date" type="date" className={input} /></div>
    <div><label className={label}>{t.endDate}</label><input name="end_date" type="date" className={input} /></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form>;
}

type Opt = { id: string; name: string };
export function TaskForm({ locale, projects, phases, members, task, fixedProjectId }:
  { locale: Locale; projects: Opt[]; phases: (Opt & { project_id: string })[]; members: Opt[]; task?: any; fixedProjectId?: string }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState(task?.project_id ?? fixedProjectId ?? projects[0]?.id ?? '');
  const { submit, error, busy } = useSubmit(saveTask, () => setOpen(false));
  if (!open) return <button className={task ? btnGhost : btn} onClick={() => setOpen(true)}>{task ? t.edit : t.newTask}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
    {task && <input type="hidden" name="id" value={task.id} />}
    <div className="sm:col-span-2"><label className={label}>{t.taskTitle} *</label><input name="title" required minLength={2} defaultValue={task?.title ?? ''} className={input} /></div>
    <div><label className={label}>{t.project}</label>
      <select name="project_id" required value={projectId} onChange={e => setProjectId(e.target.value)} className={input}>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>
    <div><label className={label}>{t.phase}</label>
      <select name="phase_id" defaultValue={task?.phase_id ?? ''} className={input}>
        <option value="">—</option>
        {phases.filter(ph => ph.project_id === projectId).map(ph => <option key={ph.id} value={ph.id}>{ph.name}</option>)}
      </select></div>
    <div><label className={label}>{t.status}</label>
      <select name="status" defaultValue={task?.status ?? 'todo'} className={input}>
        {(['todo','in_progress','done','blocked'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.priority}</label>
      <select name="priority" defaultValue={task?.priority ?? 'medium'} className={input}>
        {(['low','medium','high','urgent'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.assignee}</label>
      <select name="assignee_member_id" defaultValue={task?.assignee_member_id ?? ''} className={input}>
        <option value="">{t.unassigned}</option>
        {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select></div>
    <div><label className={label}>{t.dueDate}</label><input name="due_date" type="date" defaultValue={task?.due_date ?? ''} className={input} /></div>
    <div><label className={label}>{t.progress}</label><input name="progress" type="number" min="0" max="100" defaultValue={task?.progress ?? 0} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.description}</label><textarea name="description" rows={2} defaultValue={task?.description ?? ''} className={input} /></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form>;
}

export function TaskStatusSelect({ locale, id, status }: { locale: Locale; id: string; status: string }) {
  const t = dict[locale]; const router = useRouter();
  return <select value={status} className="rounded-lg border border-slate-300 px-2 py-1 text-sm"
    onChange={async e => { await setTaskStatus(id, e.target.value); router.refresh(); }}>
    {(['todo','in_progress','done','blocked'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
  </select>;
}

// --- Finance (Phase 3) ---
export function CategoryForm({ locale }: { locale: Locale }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveCategory, () => setOpen(false));
  if (!open) return <button className={btnGhost} onClick={() => setOpen(true)}>{t.newCategory}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
    <div><label className={label}>{t.categoryName} *</label><input name="name" required minLength={2} className={input} /></div>
    <div><label className={label}>{t.categoryType}</label>
      <select name="type" className={input}>
        <option value="expense">{t.expense}</option><option value="revenue">{t.revenue}</option>
      </select></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form>;
}

export function FinanceForm({ locale, kind, projects, categories, record, fixedProjectId }:
  { locale: Locale; kind: 'expense' | 'revenue'; projects: Opt[];
    categories: (Opt & { type: string })[]; record?: any; fixedProjectId?: string }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const action = kind === 'expense' ? saveExpense : saveRevenue;
  const { submit, error, busy } = useSubmit(action, () => setOpen(false));
  const dateKey = kind === 'expense' ? 'expense_date' : 'revenue_date';
  if (!open) return <button className={record ? btnGhost : btn} onClick={() => setOpen(true)}>
    {record ? t.edit : kind === 'expense' ? t.newExpense : t.newRevenue}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
    {record && <input type="hidden" name="id" value={record.id} />}
    <div><label className={label}>{t.amount} *</label>
      <input name="amount" type="number" min="0.01" step="0.01" required defaultValue={record?.amount ?? ''} className={input} /></div>
    <div><label className={label}>{t.currency}</label>
      <select name="currency" defaultValue={record?.currency ?? 'EGP'} className={input}>
        {['EGP','USD','SAR','EUR'].map(c => <option key={c} value={c}>{c}</option>)}
      </select></div>
    <div><label className={label}>{t.date}</label>
      <input name={dateKey} type="date" defaultValue={record?.[dateKey] ?? new Date().toISOString().slice(0,10)} className={input} /></div>
    <div><label className={label}>{t.project}</label>
      <select name="project_id" defaultValue={record?.project_id ?? fixedProjectId ?? ''} className={input}>
        <option value="">{t.general}</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>
    <div><label className={label}>{t.category}</label>
      <select name="category_id" defaultValue={record?.category_id ?? ''} className={input}>
        <option value="">—</option>
        {categories.filter(c => c.type === kind).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></div>
    <div><label className={label}>{t.paymentMethod}</label>
      <select name="payment_method" defaultValue={record?.payment_method ?? (kind === 'expense' ? 'cash' : 'bank_transfer')} className={input}>
        {(['cash','bank_transfer','cheque','card','other'] as const).map(m => <option key={m} value={m}>{t[m]}</option>)}
      </select></div>
    {kind === 'expense'
      ? <div><label className={label}>{t.vendor}</label><input name="vendor" defaultValue={record?.vendor ?? ''} className={input} /></div>
      : <>
          <div><label className={label}>{t.client}</label><input name="client_name" defaultValue={record?.client_name ?? ''} className={input} /></div>
          <div><label className={label}>{t.source}</label><input name="source" defaultValue={record?.source ?? ''} className={input} /></div>
        </>}
    <div className="sm:col-span-2"><label className={label}>{t.description}</label>
      <textarea name="description" rows={2} defaultValue={record?.description ?? ''} className={input} /></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form>;
}

export function ArchiveFinanceButton({ locale, table, id }: { locale: Locale; table: string; id: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost} onClick={async () => { await archiveFinance(table, id); router.refresh(); }}>{t.archive}</button>;
}

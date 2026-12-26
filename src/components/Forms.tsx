'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { dict, type Locale } from '@/lib/i18n';
import { saveProject, archiveProject, restoreProject, savePhase, saveTask, setTaskStatus, saveExpense, saveRevenue, saveCategory, archiveFinance } from '@/lib/actions';
import { saveContract, saveContractItem, saveClaim, updateClaim, setClaimStatus,
  archiveClaim, restoreClaim, deleteArchivedClaim,
  savePriceDifference, archiveContract, restoreContract } from '@/lib/actions';
import { nextClaimStatuses } from '@/lib/claims';
import { saveSupplier, savePurchaseOrder, setPOStatus, savePOItem,
  archiveProcurement, saveInventoryItem, saveStockMovement } from '@/lib/actions';
import { saveClient, saveEmployee, markAttendance, saveDocument,
  archivePeople, choosePlan, cancelSubscription, createInvite, revokeInvite,
  changeMemberRole, removeMember, acceptInvite,
  getDocumentDownloadUrl, archiveDocument, restoreDocument,
  deleteArchivedDocument, removeDocumentFile } from '@/lib/actions';
import { createClient } from '@/lib/supabase/client';
import { DOCUMENTS_BUCKET, DOCUMENT_ACCEPT, MAX_DOCUMENT_BYTES,
  isAllowedDocument, documentExtension, documentMime,
  safeDocumentFileName } from '@/lib/document-files';
import { formatCents, formatMoney, toCents } from '@/lib/money';
import { qtyMilli, percentBp, indexScaled, lineAmountCents, percentOfCents,
  priceDifferenceCents } from '@/lib/decimal';

const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand bg-white';
const label = 'mb-1 block text-xs font-semibold text-muted';
const btn = 'h-fit shrink-0 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-60';
const btnGhost = 'h-fit shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-navy hover:bg-slate-50';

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

// Edit/create forms open as a full-width modal dialog instead of expanding
// inside the narrow card that holds the Edit button (which squeezed fields,
// truncated labels and stretched sibling buttons like Archive).
function FormModal({ onClose, wide, children }: {
  onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey);
      document.body.style.overflow = ''; };
  }, [onClose]);
  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy/60 p-3 sm:items-center sm:p-6"
      role="dialog" aria-modal="true" onClick={onClose}>
    <div className={`w-full ${wide ? 'max-w-3xl' : 'max-w-2xl'}`} onClick={e => e.stopPropagation()}>
      {children}
    </div>
  </div>;
}

export function ProjectForm({ locale, project, clients = [] }: { locale: Locale; project?: any; clients?: Opt[] }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveProject, () => setOpen(false));
  if (!open) return <button className={project ? btnGhost : btn} onClick={() => setOpen(true)}>{project ? t.edit : t.newProject}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {project && <input type="hidden" name="id" value={project.id} />}
    <div><label className={label}>{t.projectName} *</label><input name="name" required minLength={2} defaultValue={project?.name ?? ''} className={input} /></div>
    <div><label className={label}>{t.code}</label><input name="code" defaultValue={project?.code ?? ''} className={input} /></div>
    <div><label className={label}>{t.client}</label>
      {clients.length
        ? <select name="client_id" defaultValue={project?.client_id ?? ''} className={input}>
            <option value="">{t.selectClient}</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        : <input name="client_name" defaultValue={project?.client_name ?? ''} className={input} />}
    </div>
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
  </form></FormModal>;
}

export function ArchiveButton({ locale, id }: { locale: Locale; id: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost} onClick={async () => {
    if (!window.confirm(t.confirmArchive)) return;
    await archiveProject(id); router.refresh();
  }}>{t.archive}</button>;
}

export function CancelSubscriptionButton({ locale }: { locale: Locale }) {
  const t = dict[locale]; const router = useRouter();
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  return <div className="mt-2">
    <button type="button" disabled={busy}
      className="rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-700 disabled:opacity-60"
      onClick={async () => {
        if (!window.confirm(t.confirmCancelSubscription)) return;
        setBusy(true); setError('');
        const res = await cancelSubscription();
        setBusy(false);
        if (res && 'error' in res) setError(res.error); else router.refresh();
      }}>{t.cancelSubscription}</button>
    {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
  </div>;
}

export function RestoreProjectButton({ locale, id }: { locale: Locale; id: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btn} onClick={async () => { await restoreProject(id); router.refresh(); }}>{t.restore}</button>;
}

export function PhaseForm({ locale, projectId }: { locale: Locale; projectId: string }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(savePhase, () => setOpen(false));
  if (!open) return <button className={btn} onClick={() => setOpen(true)}>{t.newPhase}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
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
  </form></FormModal>;
}

type Opt = { id: string; name: string };
export function TaskForm({ locale, projects, phases, members, task, fixedProjectId }:
  { locale: Locale; projects: Opt[]; phases: (Opt & { project_id: string })[]; members: Opt[]; task?: any; fixedProjectId?: string }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState(task?.project_id ?? fixedProjectId ?? projects[0]?.id ?? '');
  const { submit, error, busy } = useSubmit(saveTask, () => setOpen(false));
  if (!open) return <button className={task ? btnGhost : btn} onClick={() => setOpen(true)}>{task ? t.edit : t.newTask}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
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
  </form></FormModal>;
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
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    <div><label className={label}>{t.categoryName} *</label><input name="name" required minLength={2} className={input} /></div>
    <div><label className={label}>{t.categoryType}</label>
      <select name="type" className={input}>
        <option value="expense">{t.expense}</option><option value="revenue">{t.revenue}</option>
      </select></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form></FormModal>;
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
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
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
  </form></FormModal>;
}

export function ArchiveFinanceButton({ locale, table, id }: { locale: Locale; table: string; id: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost} onClick={async () => { if (!window.confirm(t.confirmArchive)) return; await archiveFinance(table, id); router.refresh(); }}>{t.archive}</button>;
}

// --- Contracts & Claims (Phase 4) ---

export function ContractForm({ locale, projects, contract }:
  { locale: Locale; projects: Opt[]; contract?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveContract, () => setOpen(false));
  if (!open) return <button className={contract ? btnGhost : btn} onClick={() => setOpen(true)}>{contract ? t.edit : t.newContract}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {contract && <input type="hidden" name="id" value={contract.id} />}
    <div className="sm:col-span-2"><label className={label}>{t.contractTitle} *</label>
      <input name="title" required minLength={2} defaultValue={contract?.title ?? ''} className={input} /></div>
    <div><label className={label}>{t.contractNumber}</label>
      <input name="contract_number" defaultValue={contract?.contract_number ?? ''} className={input} /></div>
    <div><label className={label}>{t.client}</label>
      <input name="client_name" defaultValue={contract?.client_name ?? ''} className={input} /></div>
    <div><label className={label}>{t.project}</label>
      <select name="project_id" defaultValue={contract?.project_id ?? ''} className={input}>
        <option value="">{t.general}</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>
    <div><label className={label}>{t.status}</label>
      <select name="status" defaultValue={contract?.status ?? 'draft'} className={input}>
        {(['draft','active','completed','terminated','archived'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.contractValue}</label>
      <input name="value" type="number" min="0" step="0.01" defaultValue={contract?.value ?? ''} className={input} /></div>
    <div><label className={label}>{t.retention}</label>
      <input name="retention_percent" type="number" min="0" max="100" step="0.01" defaultValue={contract?.retention_percent ?? 5} className={input} /></div>
    <div><label className={label}>{t.advance}</label>
      <input name="advance_percent" type="number" min="0" max="100" step="0.01" defaultValue={contract?.advance_percent ?? 0} className={input} /></div>
    <div><label className={label}>{t.startDate}</label>
      <input name="start_date" type="date" defaultValue={contract?.start_date ?? ''} className={input} /></div>
    <div><label className={label}>{t.endDate}</label>
      <input name="end_date" type="date" defaultValue={contract?.end_date ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.description}</label>
      <textarea name="description" rows={2} defaultValue={contract?.description ?? ''} className={input} /></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form></FormModal>;
}

export function ContractItemForm({ locale, contractId, item }:
  { locale: Locale; contractId: string; item?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveContractItem, () => setOpen(false));
  if (!open) return <button className={item ? btnGhost : btn} onClick={() => setOpen(true)}>{item ? t.edit : t.newItem}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    <input type="hidden" name="contract_id" value={contractId} />
    {item && <input type="hidden" name="id" value={item.id} />}
    <div><label className={label}>{t.itemCode}</label>
      <input name="item_code" defaultValue={item?.item_code ?? ''} className={input} /></div>
    <div><label className={label}>{t.unit}</label>
      <input name="unit" required defaultValue={item?.unit ?? 'م3'} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.itemDescription} *</label>
      <input name="description" required minLength={2} defaultValue={item?.description ?? ''} className={input} /></div>
    <div><label className={label}>{t.quantity}</label>
      <input name="quantity" type="number" min="0" step="0.001" defaultValue={item?.quantity ?? ''} className={input} /></div>
    <div><label className={label}>{t.unitPrice} ({t.egp})</label>
      <input name="unit_price" type="number" min="0" step="0.01" defaultValue={item?.unit_price ?? ''} className={input} /></div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form></FormModal>;
}

export function ClaimForm({ locale, contract, items, previous, nextNumber, claim, claimLines }:
  { locale: Locale; contract: any; items: any[]; previous: Record<string, string>; nextNumber: number;
    claim?: any; claimLines?: any[] }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const [qtys, setQtys] = useState<Record<string, string>>(() =>
    Object.fromEntries((claimLines ?? []).map((l: any) => [l.contract_item_id, String(l.quantity_current)])));
  const [deductions, setDeductions] = useState(String(claim?.deductions ?? '0'));
  const { submit, error, busy } = useSubmit(claim ? updateClaim : saveClaim, () => setOpen(false));
  if (!open) return <button className={claim ? btnGhost : btn} onClick={() => setOpen(true)}>{claim ? t.edit : t.newClaim}</button>;
  const gross = items.reduce((a, it) => a + lineAmountCents(qtyMilli(qtys[it.id] ?? '0'), toCents(it.unit_price)), BigInt(0));
  const retention = percentOfCents(gross, percentBp(contract.retention_percent));
  const advance = percentOfCents(gross, percentBp(contract.advance_percent));
  const net = gross - retention - advance - toCents(deductions || '0');
  const money = (c: bigint) => `${formatCents(c, locale)} ${t.egp}`;
  const overBoq = items.filter(it =>
    qtyMilli(previous[it.id] ?? '0') + qtyMilli(qtys[it.id] ?? '0') > qtyMilli(it.quantity ?? '0')
    && qtyMilli(qtys[it.id] ?? '0') > BigInt(0));
  return <FormModal wide onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    <input type="hidden" name="contract_id" value={contract.id} />
    {claim && <input type="hidden" name="id" value={claim.id} />}
    <div><label className={label}>{t.claimNumber} *</label>
      <input name="claim_number" type="number" min="1" required readOnly={!!claim}
        defaultValue={claim?.claim_number ?? nextNumber} className={input} /></div>
    <div><label className={label}>{t.status}</label>
      <input readOnly className={input}
        value={claim ? ((t as any)[claim.status] ?? claim.status)
          : (locale === 'ar' ? 'مسودة (جديد)' : 'Draft (new)')} /></div>
    <div><label className={label}>{t.periodStart}</label>
      <input name="period_start" type="date" defaultValue={claim?.period_start ?? ''} className={input} /></div>
    <div><label className={label}>{t.periodEnd}</label>
      <input name="period_end" type="date" defaultValue={claim?.period_end ?? ''} className={input} /></div>
    <div className="sm:col-span-2 space-y-2">
      {items.map(it => (
        <div key={it.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3">
          <div className="min-w-48 flex-1">
            <div className="text-sm font-semibold text-navy">{it.item_code ? `${it.item_code} · ` : ''}{it.description}</div>
            <div className="text-xs text-muted">{t.unitPrice}: {formatCents(toCents(it.unit_price), locale)} {t.egp}/{it.unit}
              {` · ${t.qtyPrevious}: ${previous[it.id] ?? '0'}`}</div>
          </div>
          <div className="w-36"><label className={label}>{t.qtyCurrent}</label>
            <input name={`qty_${it.id}`} type="number" min="0" step="0.001" value={qtys[it.id] ?? ''}
              onChange={e => setQtys(q => ({ ...q, [it.id]: e.target.value }))} className={input} /></div>
          <div className="w-36 text-sm font-bold text-navy">
            {money(lineAmountCents(qtyMilli(qtys[it.id] ?? '0'), toCents(it.unit_price)))}</div>
        </div>))}
    </div>
    <div><label className={label}>{t.deductions} ({t.egp})</label>
      <input name="deductions" type="number" min="0" step="0.01" value={deductions}
        onChange={e => setDeductions(e.target.value)} className={input} /></div>
    <div><label className={label}>{t.notes}</label>
      <input name="notes" defaultValue={claim?.notes ?? ''} className={input} /></div>
    <div className="rounded-xl bg-slate-50 p-4 text-sm sm:col-span-2">
      <div className="flex justify-between"><span>{t.gross}</span><b>{money(gross)}</b></div>
      <div className="flex justify-between"><span>{t.retentionAmount} ({contract.retention_percent}%)</span><b>-{money(retention)}</b></div>
      <div className="flex justify-between"><span>{t.advanceRecovery} ({contract.advance_percent}%)</span><b>-{money(advance)}</b></div>
      <div className="flex justify-between"><span>{t.deductions}</span><b>-{money(toCents(deductions || '0'))}</b></div>
      <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base text-navy">
        <span className="font-bold">{t.netClaim}</span><b>{money(net)}</b></div>
    </div>
    {overBoq.length > 0 && <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 sm:col-span-2">
      <input type="checkbox" name="allow_over_boq" value="1" required className="mt-1" />
      <span>{locale === 'ar'
        ? `${overBoq.length} بند تراكميه هيتجاوز كمية المقايسة. أنا مؤكد الحفظ بالتجاوز ده.`
        : `${overBoq.length} item(s) will exceed the BOQ quantity. I confirm saving with this overrun.`}</span>
    </label>}
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form></FormModal>;
}

export function ClaimStatusSelect({ locale, id, status, contractId }:
  { locale: Locale; id: string; status: string; contractId: string }) {
  const t = dict[locale]; const router = useRouter();
  const [error, setError] = useState('');
  // approved -> draft goes through the explicit «إرجاع لمسودة» button
  // (confirmation warning), not the plain status dropdown.
  const next = nextClaimStatuses(status)
    .filter(s => !(status === 'approved' && s === 'draft'));
  if (!next.length) return <span className="inline-flex flex-col gap-1">
    <span className="rounded-lg bg-slate-100 px-2 py-1 text-sm font-semibold text-navy">
      {(t as any)[status] ?? status}</span>
    <span className="max-w-56 text-xs text-muted">{locale === 'ar'
      ? 'المدفوع نهائي، مفيش حالة بعده.' : 'Paid is final.'}</span>
  </span>;
  return <span className="inline-flex flex-col gap-1">
    <select value={status} className="rounded-lg border border-slate-300 px-2 py-1 text-sm"
      aria-label={t.status}
      onChange={async e => {
        const res: any = await setClaimStatus(id, e.target.value, contractId);
        setError(res?.error ?? ''); router.refresh();
      }}>
      <option value={status}>{(t as any)[status] ?? status}</option>
      {next.map(s => <option key={s} value={s}>{(t as any)[s] ?? s}</option>)}
    </select>
    {status === 'approved' && <button type="button" className={btnGhost}
      onClick={async () => {
        if (!window.confirm(locale === 'ar'
          ? 'تحذير: هترجع المستخلص المعتمد لمسودة عشان تقدر تعدل وتحفظ فروق الأسعار. هتحتاج تقدمه وتعتمده من جديد بعد الحفظ. متأكد؟'
          : 'Warning: return this approved claim to draft so you can edit and save price differences? You will need to resubmit and re-approve it.')) return;
        const res: any = await setClaimStatus(id, 'draft', contractId);
        setError(res?.error ?? ''); router.refresh();
      }}>{locale === 'ar' ? 'إرجاع لمسودة' : 'Return to draft'}</button>}
    {error && <span className="max-w-56 text-xs text-red-700">{error}</span>}
  </span>;
}

export function ArchiveClaimButton({ locale, id, contractId, claimNumber }:
  { locale: Locale; id: string; contractId: string; claimNumber: number }) {
  const t = dict[locale]; const router = useRouter();
  const [error, setError] = useState('');
  return <span className="inline-flex flex-col gap-1">
    <button className={btnGhost} onClick={async () => {
      if (!window.confirm(t.confirmArchive)) return;
      const res: any = await archiveClaim(id, contractId);
      setError(res?.error ?? ''); router.refresh();
    }}>{t.archive}</button>
    {error && <span className="max-w-72 text-xs text-red-700">{error}</span>}
  </span>;
}

export function RestoreClaimButton({ locale, id, contractId }:
  { locale: Locale; id: string; contractId: string }) {
  const t = dict[locale]; const router = useRouter();
  const [error, setError] = useState('');
  return <span className="inline-flex flex-col gap-1">
    <button className={btn} onClick={async () => {
      if (!window.confirm(locale === 'ar'
        ? 'تحذير: متأكد إنك عايز تسترجع المستخلص ده من الأرشيف؟ هيرجع يظهر ويتحسب في الإجماليات فورًا.'
        : 'Warning: restore this claim from the archive? It will reappear and count in totals immediately.')) return;
      const res: any = await restoreClaim(id, contractId);
      setError(res?.error ?? ''); router.refresh();
    }}>{t.restore}</button>
    {error && <span className="max-w-72 text-xs text-red-700">{error}</span>}
  </span>;
}

// Permanent delete (archived claims only): strong warning + type the
// claim number to confirm. Cannot be undone; deletes the claim, its
// items and its price differences.
export function DeleteArchivedClaimButton({ locale, id, contractId, claimNumber }:
  { locale: Locale; id: string; contractId: string; claimNumber: number }) {
  const t = dict[locale]; const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const ar = locale === 'ar';
  if (!open) return <button
    className="h-fit shrink-0 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50"
    onClick={() => setOpen(true)}>{ar ? 'حذف نهائي' : 'Delete permanently'}</button>;
  return <FormModal onClose={() => setOpen(false)}>
    <div className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl">
      <h3 className="text-base font-bold text-red-700">
        {ar ? `حذف نهائي للمستخلص (${claimNumber})` : `Permanently delete claim (${claimNumber})`}</h3>
      <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{ar
        ? 'تحذير: الحذف ده نهائي ومش هيترجع. هيتمسح المستخلص وبنوده وفروق الأسعار المربوطة بيه من قاعدة البيانات، ومش هيظهر في أي تقرير. الأرشفة والاسترجاع مش هيبقوا متاحين بعده.'
        : 'Warning: this delete is permanent and cannot be undone. The claim, its items and its price differences will be erased from the database.'}</p>
      <div><label className={label}>{ar
        ? `اكتب رقم المستخلص (${claimNumber}) للتأكيد` : `Type the claim number (${claimNumber}) to confirm`}</label>
        <input className={input} inputMode="numeric" value={typed}
          onChange={e => setTyped(e.target.value)} /></div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          disabled={busy || typed.trim() !== String(claimNumber)}
          onClick={async () => {
            setBusy(true); setError('');
            const res: any = await deleteArchivedClaim(id, contractId, Number(typed));
            setBusy(false);
            if (res?.error) { setError(res.error); return; }
            setOpen(false); router.refresh();
          }}>{ar ? 'حذف نهائي لا يتراجع' : 'Delete permanently'}</button>
        <button className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button>
      </div>
    </div>
  </FormModal>;
}

export function PriceDifferenceForm({ locale, contractId, claims }:
  { locale: Locale; contractId: string; claims: { id: string; claim_number: number }[] }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const [f, setF] = useState({ quantity: '', unit_price: '', weight_percent: '97', base_index: '', current_index: '' });
  const { submit, error, busy } = useSubmit(savePriceDifference, () => setOpen(false));
  if (!open) return <button className={btn} onClick={() => setOpen(true)}>{t.newPriceDifference}</button>;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF(v => ({ ...v, [k]: e.target.value }));
  const amount = priceDifferenceCents(qtyMilli(f.quantity), toCents(f.unit_price),
    percentBp(f.weight_percent), indexScaled(f.base_index), indexScaled(f.current_index));
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    <input type="hidden" name="contract_id" value={contractId} />
    <div className="sm:col-span-2"><label className={label}>{t.itemDescription} *</label>
      <input name="item_description" required minLength={2} className={input} /></div>
    <div><label className={label}>{t.element} *</label>
      <input name="element_name" required minLength={2} placeholder="وقود سائل" className={input} /></div>
    <div><label className={label}>{t.attachToClaim}</label>
      <select name="claim_id" className={input}>
        <option value="">—</option>
        {claims.map(c => <option key={c.id} value={c.id}>{t.claimNumber} ({c.claim_number})</option>)}
      </select></div>
    <div><label className={label}>{t.quantity} *</label>
      <input name="quantity" type="number" min="0" step="0.001" required value={f.quantity} onChange={set('quantity')} className={input} /></div>
    <div><label className={label}>{t.unitPrice} ({t.egp}) *</label>
      <input name="unit_price" type="number" min="0" step="0.01" required value={f.unit_price} onChange={set('unit_price')} className={input} /></div>
    <div><label className={label}>{t.weight} *</label>
      <input name="weight_percent" type="number" min="0" max="100" step="0.01" required value={f.weight_percent} onChange={set('weight_percent')} className={input} /></div>
    <div><label className={label}>{t.baseIndex} *</label>
      <input name="base_index" type="number" min="0" step="0.0001" required value={f.base_index} onChange={set('base_index')} className={input} /></div>
    <div><label className={label}>{t.currentIndex} *</label>
      <input name="current_index" type="number" min="0" step="0.0001" required value={f.current_index} onChange={set('current_index')} className={input} /></div>
    <div><label className={label}>{t.baseMonth}</label><input name="base_month" placeholder="2023-11" className={input} /></div>
    <div><label className={label}>{t.accountingMonth}</label><input name="accounting_month" placeholder="2024-09" className={input} /></div>
    <div className="rounded-xl bg-slate-50 p-4 text-sm sm:col-span-2">
      <div className="text-muted">{t.pdFormula}</div>
      <div className="mt-2 flex justify-between text-base text-navy">
        <span className="font-bold">{t.pdAmount}</span>
        <b>{formatCents(amount, locale)} {t.egp}</b></div>
    </div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form></FormModal>;
}

export function ArchiveContractButton({ locale, table, id, contractId }:
  { locale: Locale; table: string; id: string; contractId?: string }) {
  const t = dict[locale]; const router = useRouter();
  const [error, setError] = useState('');
  return <span className="inline-flex flex-col gap-1">
    <button className={btnGhost} onClick={async () => {
      if (!window.confirm(t.confirmArchive)) return;
      const res: any = await archiveContract(table, id, contractId);
      setError(res?.error ?? ''); router.refresh();
    }}>{t.archive}</button>
    {error && <span className="max-w-72 text-xs text-red-700">{error}</span>}
  </span>;
}

export function RestoreContractButton({ locale, id }: { locale: Locale; id: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btn} onClick={async () => { await restoreContract(id); router.refresh(); }}>{t.restore}</button>;
}

// --- Procurement & Inventory (Phase 5) ---
const errBox = (error: string) => error
  ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p> : null;
const formBtns = (t: any, busy: boolean, close: () => void) =>
  <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
    <button type="button" className={btnGhost} onClick={close}>{t.cancel}</button></div>;

export function SupplierForm({ locale, supplier }: { locale: Locale; supplier?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveSupplier, () => setOpen(false));
  if (!open) return <button className={supplier ? btnGhost : btn} onClick={() => setOpen(true)}>{supplier ? t.edit : t.newSupplier}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {supplier && <input type="hidden" name="id" value={supplier.id} />}
    <div><label className={label}>{t.supplierName} *</label>
      <input name="name" required minLength={2} defaultValue={supplier?.name ?? ''} className={input} /></div>
    <div><label className={label}>{t.contactName}</label>
      <input name="contact_name" defaultValue={supplier?.contact_name ?? ''} className={input} /></div>
    <div><label className={label}>{t.phone}</label>
      <input name="phone" defaultValue={supplier?.phone ?? ''} className={input} /></div>
    <div><label className={label}>{t.email}</label>
      <input name="email" type="email" defaultValue={supplier?.email ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.address}</label>
      <input name="address" defaultValue={supplier?.address ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.notes}</label>
      <textarea name="notes" rows={2} defaultValue={supplier?.notes ?? ''} className={input} /></div>
    {errBox(error)}{formBtns(t, busy, () => setOpen(false))}
  </form></FormModal>;
}

export function PurchaseOrderForm({ locale, suppliers, projects, po }:
  { locale: Locale; suppliers: Opt[]; projects: Opt[]; po?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(savePurchaseOrder, () => setOpen(false));
  if (!open) return <button className={po ? btnGhost : btn} onClick={() => setOpen(true)}>{po ? t.edit : t.newPO}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {po && <input type="hidden" name="id" value={po.id} />}
    <div><label className={label}>{t.supplier} *</label>
      <select name="supplier_id" required defaultValue={po?.supplier_id ?? ''} className={input}>
        <option value="" disabled>—</option>
        {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></div>
    <div><label className={label}>{t.poNumber}</label>
      <input name="po_number" defaultValue={po?.po_number ?? ''} className={input} /></div>
    <div><label className={label}>{t.project}</label>
      <select name="project_id" defaultValue={po?.project_id ?? ''} className={input}>
        <option value="">{t.general}</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>
    <div><label className={label}>{t.status}</label>
      <select name="status" defaultValue={po?.status ?? 'draft'} className={input}>
        {(['draft','approved','received','cancelled'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.orderDate}</label>
      <input name="order_date" type="date" defaultValue={po?.order_date ?? new Date().toISOString().slice(0,10)} className={input} /></div>
    <div><label className={label}>{t.expectedDate}</label>
      <input name="expected_date" type="date" defaultValue={po?.expected_date ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.notes}</label>
      <textarea name="notes" rows={2} defaultValue={po?.notes ?? ''} className={input} /></div>
    {errBox(error)}{formBtns(t, busy, () => setOpen(false))}
  </form></FormModal>;
}

export function POStatusSelect({ locale, id, status }: { locale: Locale; id: string; status: string }) {
  const t = dict[locale]; const router = useRouter();
  return <select value={status} className="rounded-lg border border-slate-300 px-2 py-1 text-sm"
    onChange={async e => { await setPOStatus(id, e.target.value); router.refresh(); }}>
    {(['draft','approved','received','cancelled'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
  </select>;
}

export function POItemForm({ locale, poId, item }: { locale: Locale; poId: string; item?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(savePOItem, () => setOpen(false));
  if (!open) return <button className={item ? btnGhost : btn} onClick={() => setOpen(true)}>{item ? t.edit : t.newPOItem}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    <input type="hidden" name="purchase_order_id" value={poId} />
    {item && <input type="hidden" name="id" value={item.id} />}
    <div className="sm:col-span-2"><label className={label}>{t.itemName} *</label>
      <input name="item_name" required minLength={2} defaultValue={item?.item_name ?? ''} className={input} /></div>
    <div><label className={label}>{t.unit}</label>
      <input name="unit" required defaultValue={item?.unit ?? 'عدد'} className={input} /></div>
    <div><label className={label}>{t.quantity} *</label>
      <input name="quantity" type="number" min="0" step="0.001" required defaultValue={item?.quantity ?? ''} className={input} /></div>
    <div><label className={label}>{t.unitPrice} ({t.egp})</label>
      <input name="unit_price" type="number" min="0" step="0.01" defaultValue={item?.unit_price ?? ''} className={input} /></div>
    {errBox(error)}{formBtns(t, busy, () => setOpen(false))}
  </form></FormModal>;
}

export function InventoryItemForm({ locale, item }: { locale: Locale; item?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveInventoryItem, () => setOpen(false));
  if (!open) return <button className={item ? btnGhost : btn} onClick={() => setOpen(true)}>{item ? t.edit : t.newInventoryItem}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {item && <input type="hidden" name="id" value={item.id} />}
    <div><label className={label}>{t.itemName} *</label>
      <input name="name" required minLength={2} defaultValue={item?.name ?? ''} className={input} /></div>
    <div><label className={label}>{t.sku}</label>
      <input name="sku" defaultValue={item?.sku ?? ''} className={input} /></div>
    <div><label className={label}>{t.unit}</label>
      <input name="unit" required defaultValue={item?.unit ?? 'عدد'} className={input} /></div>
    <div><label className={label}>{t.warehouse}</label>
      <input name="warehouse" defaultValue={item?.warehouse ?? ''} className={input} /></div>
    {!item && <div><label className={label}>{t.quantityOnHand}</label>
      <input name="opening_quantity" type="number" min="0" step="0.001" defaultValue="0" className={input} /></div>}
    <div><label className={label}>{t.minimumQuantity}</label>
      <input name="minimum_quantity" type="number" min="0" step="0.001" defaultValue={item?.minimum_quantity ?? 0} className={input} /></div>
    <div><label className={label}>{t.unitCost} ({t.egp})</label>
      <input name="unit_cost" type="number" min="0" step="0.01" defaultValue={item?.unit_cost ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.notes}</label>
      <textarea name="notes" rows={2} defaultValue={item?.notes ?? ''} className={input} /></div>
    {errBox(error)}{formBtns(t, busy, () => setOpen(false))}
  </form></FormModal>;
}

export function StockMovementForm({ locale, items, projects, fixedItemId }:
  { locale: Locale; items: Opt[]; projects: Opt[]; fixedItemId?: string }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveStockMovement, () => setOpen(false));
  if (!open) return <button className={btn} onClick={() => setOpen(true)}>{t.newMovement}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    <div><label className={label}>{t.itemName} *</label>
      <select name="inventory_item_id" required defaultValue={fixedItemId ?? ''} className={input}>
        <option value="" disabled>—</option>
        {items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
      </select></div>
    <div><label className={label}>{t.movementType}</label>
      <select name="movement_type" className={input}>
        <option value="in">{t.movementIn}</option>
        <option value="out">{t.movementOut}</option>
        <option value="adjustment">{t.adjustment}</option>
      </select></div>
    <div><label className={label}>{t.quantity} *</label>
      <input name="quantity" type="number" step="0.001" required className={input} /></div>
    <div><label className={label}>{t.date}</label>
      <input name="movement_date" type="date" defaultValue={new Date().toISOString().slice(0,10)} className={input} /></div>
    <div><label className={label}>{t.project}</label>
      <select name="project_id" className={input}>
        <option value="">{t.general}</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>
    <div><label className={label}>{t.reason}</label>
      <input name="reason" className={input} /></div>
    {errBox(error)}{formBtns(t, busy, () => setOpen(false))}
  </form></FormModal>;
}

export function ArchiveProcurementButton({ locale, table, id, poId }:
  { locale: Locale; table: string; id: string; poId?: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost}
    onClick={async () => { if (!window.confirm(t.confirmArchive)) return; await archiveProcurement(table, id, poId); router.refresh(); }}>{t.archive}</button>;
}

// --- Clients, Employees, Documents (Phase 6) ---
export function ClientForm({ locale, client }: { locale: Locale; client?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveClient, () => setOpen(false));
  if (!open) return <button className={client ? btnGhost : btn} onClick={() => setOpen(true)}>{client ? t.edit : t.newClient}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {client && <input type="hidden" name="id" value={client.id} />}
    <div><label className={label}>{t.clientName} *</label>
      <input name="name" required minLength={2} defaultValue={client?.name ?? ''} className={input} /></div>
    <div><label className={label}>{t.contactName}</label>
      <input name="contact_name" defaultValue={client?.contact_name ?? ''} className={input} /></div>
    <div><label className={label}>{t.phone}</label>
      <input name="phone" defaultValue={client?.phone ?? ''} className={input} /></div>
    <div><label className={label}>{t.email}</label>
      <input name="email" type="email" defaultValue={client?.email ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.address}</label>
      <input name="address" defaultValue={client?.address ?? ''} className={input} /></div>
    <div className="sm:col-span-2"><label className={label}>{t.notes}</label>
      <textarea name="notes" rows={2} defaultValue={client?.notes ?? ''} className={input} /></div>
    {errBox(error)}{formBtns(t, busy, () => setOpen(false))}
  </form></FormModal>;
}

export function EmployeeForm({ locale, employee }: { locale: Locale; employee?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveEmployee, () => setOpen(false));
  if (!open) return <button className={employee ? btnGhost : btn} onClick={() => setOpen(true)}>{employee ? t.edit : t.newEmployee}</button>;
  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {employee && <input type="hidden" name="id" value={employee.id} />}
    <div><label className={label}>{t.employeeName} *</label>
      <input name="name" required minLength={2} defaultValue={employee?.name ?? ''} className={input} /></div>
    <div><label className={label}>{t.jobTitle}</label>
      <input name="job_title" defaultValue={employee?.job_title ?? ''} className={input} /></div>
    <div><label className={label}>{t.department}</label>
      <input name="department" defaultValue={employee?.department ?? ''} className={input} /></div>
    <div><label className={label}>{t.phone}</label>
      <input name="phone" defaultValue={employee?.phone ?? ''} className={input} /></div>
    <div><label className={label}>{t.email}</label>
      <input name="email" type="email" defaultValue={employee?.email ?? ''} className={input} /></div>
    <div><label className={label}>{t.hireDate}</label>
      <input name="hire_date" type="date" defaultValue={employee?.hire_date ?? ''} className={input} /></div>
    <div><label className={label}>{t.salary}</label>
      <input name="salary" type="number" min="0" step="0.01" defaultValue={employee?.salary ?? ''} className={input} /></div>
    <div><label className={label}>{t.status}</label>
      <select name="status" defaultValue={employee?.status ?? 'active'} className={input}>
        {(['active','on_leave','terminated'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div className="sm:col-span-2"><label className={label}>{t.notes}</label>
      <textarea name="notes" rows={2} defaultValue={employee?.notes ?? ''} className={input} /></div>
    {errBox(error)}{formBtns(t, busy, () => setOpen(false))}
  </form></FormModal>;
}

export function AttendanceForm({ locale, employeeId, today }:
  { locale: Locale; employeeId: string; today?: any }) {
  const t = dict[locale];
  const { submit, error, busy } = useSubmit(markAttendance);
  return <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
    <input type="hidden" name="employee_id" value={employeeId} />
    <div><label className={label}>{t.attendance}</label>
      <select name="status" defaultValue={today?.status ?? 'present'}
        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm">
        {(['present','absent','late','leave'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.checkIn}</label>
      <input name="check_in" type="time" defaultValue={today?.check_in?.slice(0,5) ?? ''}
        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm" /></div>
    <div><label className={label}>{t.checkOut}</label>
      <input name="check_out" type="time" defaultValue={today?.check_out?.slice(0,5) ?? ''}
        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm" /></div>
    <button disabled={busy} className={btnGhost}>{t.markAttendance}</button>
    {error && <span className="text-sm text-red-700">{error}</span>}
  </form>;
}

const DOC_CATEGORIES = ['contract','drawing','permit','invoice','report','correspondence','other'] as const;
export function DocumentForm({ locale, projects, clients, document: doc, orgId }:
  { locale: Locale; projects: Opt[]; clients: Opt[]; document?: any; orgId: string }) {
  const t = dict[locale]; const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [title, setTitle] = useState(doc?.title ?? '');
  if (!open) return <button className={doc ? btnGhost : btn} onClick={() => setOpen(true)}>{doc ? t.edit : t.newDocument}</button>;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError('');
    const fd = new FormData(e.currentTarget);
    const file = fd.get('file');
    fd.delete('file');
    let uploadedPath = '';
    if (file instanceof File && file.size > 0) {
      if (!isAllowedDocument(file.name)) { setBusy(false); setError(t.fileTypeNotAllowed); return; }
      if (file.size > MAX_DOCUMENT_BYTES) { setBusy(false); setError(t.fileTooLarge); return; }
      // Direct upload to the private bucket under the org folder; storage
      // RLS enforces membership + documents.create. Metadata is then saved
      // through the server action (org always re-derived from session).
      uploadedPath = `${orgId}/${crypto.randomUUID()}-${safeDocumentFileName(file.name)}`;
      const supabase = createClient();
      const { error: upError } = await supabase.storage.from(DOCUMENTS_BUCKET)
        .upload(uploadedPath, file, { contentType: documentMime(file.name, file.type), upsert: false });
      if (upError) { setBusy(false); setError(upError.message); return; }
      fd.set('storage_path', uploadedPath);
      fd.set('file_name', file.name);
      fd.set('file_type', documentExtension(file.name).toUpperCase());
      fd.set('file_size', String(file.size));
      if (!String(fd.get('title') ?? '').trim())
        fd.set('title', file.name.replace(/\.[A-Za-z0-9]+$/, ''));
    }
    const res: any = await saveDocument(fd);
    if (res?.error) {
      // Don't orphan the just-uploaded object if metadata saving failed.
      if (uploadedPath) { try { await removeDocumentFile(uploadedPath); } catch {} }
      setBusy(false); setError(res.error); return;
    }
    // Replaced an earlier upload: remove the old object (best effort).
    if (uploadedPath && doc?.storage_path && doc.storage_path !== uploadedPath) {
      try { await removeDocumentFile(doc.storage_path); } catch {}
    }
    setBusy(false); setOpen(false); router.refresh();
  }

  return <FormModal onClose={() => setOpen(false)}><form onSubmit={submit} className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl sm:grid-cols-2">
    {doc && <input type="hidden" name="id" value={doc.id} />}
    <div className="sm:col-span-2"><label className={label}>{t.documentTitle} *</label>
      <input name="title" required minLength={2} value={title}
        onChange={e => setTitle(e.target.value)} className={input} /></div>
    <div><label className={label}>{t.documentCategory}</label>
      <select name="category" defaultValue={doc?.category ?? 'other'} className={input}>
        {DOC_CATEGORIES.map(c => <option key={c} value={c}>{(t as any)[`doc_${c}`]}</option>)}
      </select></div>
    <div><label className={label}>{t.project}</label>
      <select name="project_id" defaultValue={doc?.project_id ?? ''} className={input}>
        <option value="">{t.general}</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>
    <div><label className={label}>{t.client}</label>
      <select name="client_id" defaultValue={doc?.client_id ?? ''} className={input}>
        <option value="">—</option>
        {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></div>
    <div className="sm:col-span-2"><label className={label}>
      {doc?.storage_path ? t.replaceFile : t.uploadFile}</label>
      <input name="file" type="file" accept={DOCUMENT_ACCEPT} className={input}
        onChange={e => {
          const f = e.currentTarget.files?.[0];
          if (f && !title.trim()) setTitle(f.name.replace(/\.[A-Za-z0-9]+$/, ''));
        }} />
      <p className="mt-1 text-xs text-muted">
        {doc?.storage_path ? `${t.uploadedFile}: ${doc.file_name ?? ''} · ` : ''}{t.uploadFileHint}</p></div>
    <div className="sm:col-span-2"><label className={label}>{t.fileUrl}</label>
      <input name="file_url" type="url" dir="ltr" placeholder="https://…"
        defaultValue={doc?.file_url ?? ''} className={input} />
      <p className="mt-1 text-xs text-muted">{t.fileUrlHint}</p></div>
    {!doc?.storage_path && <>
      <div><label className={label}>{t.fileName}</label>
        <input name="file_name" defaultValue={doc?.file_name ?? ''} className={input} /></div>
      <div><label className={label}>{t.fileType}</label>
        <input name="file_type" placeholder="PDF" defaultValue={doc?.file_type ?? ''} className={input} /></div>
      <div><label className={label}>{t.fileSize}</label>
        <input name="file_size" type="number" min="0" step="1" defaultValue={doc?.file_size ?? ''} className={input} /></div>
    </>}
    <div className="sm:col-span-2"><label className={label}>{t.notes}</label>
      <textarea name="notes" rows={2} defaultValue={doc?.notes ?? ''} className={input} /></div>
    {errBox(error)}
    <div className="flex gap-2 sm:col-span-2">
      <button disabled={busy} className={btn}>{busy ? t.uploading : t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button>
    </div>
  </form></FormModal>;
}

export function DocumentDownloadButton({ locale, id }:
  { locale: Locale; id: string }) {
  const t = dict[locale];
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <span className="flex items-center gap-2">
    <button disabled={busy} className={btnGhost} onClick={async () => {
      setBusy(true); setError('');
      const res: any = await getDocumentDownloadUrl(id);
      setBusy(false);
      if (res?.error) setError(res.error);
      else if (res?.url) window.open(res.url, '_blank', 'noopener');
    }}>{t.downloadFile}</button>
    {error && <span className="text-sm text-red-700">{error}</span>}
  </span>;
}

export function ArchiveDocumentButton({ locale, id }:
  { locale: Locale; id: string }) {
  const t = dict[locale]; const router = useRouter();
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <span className="flex items-center gap-2">
    <button disabled={busy} className={btnGhost} onClick={async () => {
      if (!window.confirm(locale === 'ar'
        ? 'تحذير: تأرشف المستند؟ هينزل في «المستندات المؤرشفة» تحت، والملف محفوظ وتقدر تسترجعه.'
        : 'Warning: archive? It moves to Archived documents below; file kept, restorable.')) return;
      setBusy(true); setError('');
      const res: any = await archiveDocument(id);
      setBusy(false);
      if (res?.error) setError(res.error);
      else router.refresh();
    }}>{t.archive}</button>
    {error && <span className="text-sm text-red-700">{error}</span>}
  </span>;
}

export function RestoreDocumentButton({ locale, id }:
  { locale: Locale; id: string }) {
  const t = dict[locale]; const router = useRouter();
  const [error, setError] = useState('');
  return <span className="inline-flex flex-col gap-1">
    <button className={btn} onClick={async () => {
      if (!window.confirm(locale === 'ar'
        ? 'تحذير: متأكد إنك عايز تسترجع المستند ده من الأرشيف؟ هيرجع يظهر في قائمة المستندات فورًا.'
        : 'Warning: restore this document from the archive? It will reappear in the documents list immediately.')) return;
      const res: any = await restoreDocument(id);
      setError(res?.error ?? ''); router.refresh();
    }}>{t.restore}</button>
    {error && <span className="max-w-72 text-xs text-red-700">{error}</span>}
  </span>;
}

// Permanent delete (archived documents only): strong warning + type
// حذف/DELETE to confirm. Cannot be undone; deletes the record and its
// uploaded file.
export function DeleteArchivedDocumentButton({ locale, id, title }:
  { locale: Locale; id: string; title: string }) {
  const t = dict[locale]; const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const ar = locale === 'ar';
  const word = ar ? 'حذف' : 'DELETE';
  if (!open) return <button
    className="h-fit shrink-0 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50"
    onClick={() => setOpen(true)}>{ar ? 'حذف نهائي' : 'Delete permanently'}</button>;
  return <FormModal onClose={() => setOpen(false)}>
    <div className="grid w-full gap-3 rounded-2xl bg-surface p-5 shadow-xl">
      <h3 className="text-base font-bold text-red-700">
        {ar ? `حذف نهائي للمستند: ${title}` : `Permanently delete document: ${title}`}</h3>
      <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{ar
        ? 'تحذير: الحذف ده نهائي ومش هيترجع. هيتمسح المستند والملف المرفوع نفسه من قاعدة البيانات والتخزين، والأرشفة والاسترجاع مش هيبقوا متاحين بعده.'
        : 'Warning: this delete is permanent and cannot be undone. The document record and its uploaded file will be erased.'}</p>
      <div><label className={label}>{ar
        ? `اكتب «${word}» للتأكيد` : `Type ${word} to confirm`}</label>
        <input className={input} value={typed}
          onChange={e => setTyped(e.target.value)} /></div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          disabled={busy || typed.trim() !== word}
          onClick={async () => {
            setBusy(true); setError('');
            const res: any = await deleteArchivedDocument(id, typed);
            setBusy(false);
            if (res?.error) { setError(res.error); return; }
            setOpen(false); router.refresh();
          }}>{ar ? 'حذف نهائي لا يتراجع' : 'Delete permanently'}</button>
        <button className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button>
      </div>
    </div>
  </FormModal>;
}

export function ArchivePeopleButton({ locale, table, id }:
  { locale: Locale; table: string; id: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost}
    onClick={async () => { if (!window.confirm(t.confirmArchive)) return; await archivePeople(table, id); router.refresh(); }}>{t.archive}</button>;
}

export function ChoosePlanForm({ locale, planKey, disabled, priceMonthly, priceAnnual }:
  { locale: Locale; planKey: string; disabled?: boolean;
    priceMonthly?: string | number; priceAnnual?: string | number }) {
  const t = dict[locale]; const router = useRouter();
  const [cycle, setCycle] = useState<'monthly' | 'annual'>('monthly');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [done, setDone] = useState<false | 'pending' | 'notConnected'>(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError(''); setDone(false);
    const res: any = await choosePlan(new FormData(e.currentTarget));
    if (res?.checkoutUrl) { window.location.href = res.checkoutUrl; return; }
    setBusy(false);
    if (res?.error) setError(res.error);
    else { setDone(res?.notConnected ? 'notConnected' : 'pending'); router.refresh(); }
  }
  // Displayed price follows the selected billing cycle.
  const monthlyCents = toCents(priceMonthly);
  const annualCents = toCents(priceAnnual);
  const price = cycle === 'annual' ? priceAnnual : priceMonthly;
  const otherPrice = cycle === 'annual' ? priceMonthly : priceAnnual;
  const savings = monthlyCents * BigInt(12) - annualCents;
  return <form onSubmit={submit} className="mt-4 space-y-2">
    <input type="hidden" name="plan_key" value={planKey} />
    {price != null && <div>
      <div className="text-2xl font-bold text-navy">
        {formatMoney(price, locale)} <span className="text-sm text-muted">{t.egp} / {cycle === 'annual' ? t.perYear : t.perMonth}</span>
      </div>
      <div className="text-sm text-muted">
        {formatMoney(otherPrice, locale)} {t.egp} / {cycle === 'annual' ? t.perMonth : t.perYear}
        {cycle === 'annual' && annualCents > BigInt(0) &&
          <> · {formatCents(annualCents / BigInt(12), locale)} {t.egp} {t.equivalentMonthly}</>}
        {cycle === 'annual' && savings > BigInt(0) &&
          <> · <span className="font-semibold text-emerald-700">{t.youSave} {formatCents(savings, locale)} {t.egp}</span></>}
      </div>
    </div>}
    <label className={label}>{t.billingCycle}</label>
    <select name="billing_cycle" value={cycle} onChange={e => setCycle(e.target.value as any)} className={input} disabled={disabled}>
      <option value="monthly">{t.monthly}</option>
      <option value="annual">{t.annual}</option>
    </select>
    <button disabled={busy || disabled} className={`${btn} w-full disabled:opacity-50`}>{t.choosePlan}</button>
    {done && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t.paymentPending}{done === 'notConnected' ? `. ${t.gatewayNotConnected}` : ''}</p>}
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
  </form>;
}

export const ROLE_KEYS_UI = ['owner','admin','project_manager','site_engineer',
  'accountant','procurement_officer','hr_manager','employee','viewer'] as const;

export function InviteForm({ locale, canInviteOwner }:
  { locale: Locale; canInviteOwner: boolean }) {
  const t = dict[locale]; const router = useRouter();
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [link, setLink] = useState(''); const [copied, setCopied] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError(''); setLink(''); setCopied(false); setEmailSent(false);
    const res: any = await createInvite(new FormData(e.currentTarget));
    setBusy(false);
    if (res?.error) setError(res.error);
    else { setLink(res.inviteLink ?? ''); setEmailSent(!!res.emailSent); router.refresh(); }
  }
  return <form onSubmit={submit} className="mb-6 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
    <div className="sm:col-span-2 text-lg font-bold text-navy">{t.inviteMember}</div>
    <div><label className={label}>{t.inviteEmail} *</label>
      <input name="email" type="email" dir="ltr" required className={input} /></div>
    <div><label className={label}>{t.role}</label>
      <select name="role_key" defaultValue="employee" className={input}>
        {ROLE_KEYS_UI.filter(r => r !== 'owner' || canInviteOwner)
          .map(r => <option key={r} value={r}>{r}</option>)}
      </select></div>
    {link && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 sm:col-span-2">
      <p className="mb-2">{emailSent ? t.inviteEmailSent : t.inviteEmailNotSent}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly dir="ltr" value={link} className={`${input} min-w-64 flex-1`}
          onFocus={e => e.currentTarget.select()} />
        <button type="button" className={btnGhost} onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopied(true); } catch {}
        }}>{copied ? t.copied : t.copyLink}</button>
      </div>
    </div>}
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="sm:col-span-2"><button disabled={busy} className={btn}>{t.sendInvite}</button></div>
  </form>;
}

export function MemberActions({ locale, memberId, roleKey, canGrantOwner, isSelf }:
  { locale: Locale; memberId: string; roleKey: string;
    canGrantOwner: boolean; isSelf: boolean }) {
  const t = dict[locale]; const router = useRouter();
  const [role, setRole] = useState(roleKey); const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<any>) {
    setBusy(true); setError('');
    const res = await fn(); setBusy(false);
    if (res && 'error' in res) setError(res.error); else router.refresh();
  }
  return <div className="flex flex-wrap items-center gap-2">
    <select value={role} onChange={e => setRole(e.target.value)} className={`${input} w-auto`}>
      {ROLE_KEYS_UI.filter(r => r !== 'owner' || canGrantOwner || roleKey === 'owner')
        .map(r => <option key={r} value={r}>{r}</option>)}
    </select>
    <button disabled={busy || role === roleKey} className={btnGhost}
      onClick={() => run(() => changeMemberRole(memberId, role))}>{t.changeRole}</button>
    {!isSelf && <button disabled={busy} className={btnGhost}
      onClick={() => { if (window.confirm(t.confirmArchive)) run(() => removeMember(memberId)); }}>{t.removeMember}</button>}
    {error && <span className="text-sm text-red-700">{error}</span>}
  </div>;
}

export function RevokeInviteButton({ locale, id }: { locale: Locale; id: string }) {
  const t = dict[locale]; const router = useRouter(); const [error, setError] = useState('');
  return <span className="flex items-center gap-2">
    <button className={btnGhost} onClick={async () => {
      if (!window.confirm(t.confirmArchive)) return;
      const res: any = await revokeInvite(id);
      if (res && 'error' in res) setError(res.error); else router.refresh();
    }}>{t.revoke}</button>
    {error && <span className="text-sm text-red-700">{error}</span>}
  </span>;
}

export function AcceptInviteButton({ locale, token }:
  { locale: Locale; token: string }) {
  const t = dict[locale]; const router = useRouter();
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  if (done) return <div className="space-y-3">
    <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{t.inviteAccepted}</p>
    <button className={btn} onClick={() => { router.push('/dashboard'); router.refresh(); }}>
      {t.goDashboard}</button>
  </div>;
  return <div className="space-y-3">
    <button disabled={busy} className={btn} onClick={async () => {
      setBusy(true); setError('');
      const res: any = await acceptInvite(token);
      setBusy(false);
      if (res?.error) setError(res.error); else setDone(true);
    }}>{t.acceptInvite}</button>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
  </div>;
}

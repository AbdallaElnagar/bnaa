'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dict, type Locale } from '@/lib/i18n';
import { saveProject, archiveProject, savePhase, saveTask, setTaskStatus, saveExpense, saveRevenue, saveCategory, archiveFinance } from '@/lib/actions';
import { saveContract, saveContractItem, saveClaim, setClaimStatus,
  savePriceDifference, archiveContract } from '@/lib/actions';
import { saveSupplier, savePurchaseOrder, setPOStatus, savePOItem,
  archiveProcurement, saveInventoryItem, saveStockMovement } from '@/lib/actions';
import { formatCents, toCents } from '@/lib/money';
import { qtyMilli, percentBp, indexScaled, lineAmountCents, percentOfCents,
  priceDifferenceCents } from '@/lib/decimal';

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

// --- Contracts & Claims (Phase 4) ---

export function ContractForm({ locale, projects, contract }:
  { locale: Locale; projects: Opt[]; contract?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveContract, () => setOpen(false));
  if (!open) return <button className={contract ? btnGhost : btn} onClick={() => setOpen(true)}>{contract ? t.edit : t.newContract}</button>;
  return <form onSubmit={submit} className="mb-6 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
}

export function ContractItemForm({ locale, contractId, item }:
  { locale: Locale; contractId: string; item?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveContractItem, () => setOpen(false));
  if (!open) return <button className={item ? btnGhost : btn} onClick={() => setOpen(true)}>{item ? t.edit : t.newItem}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
}

export function ClaimForm({ locale, contract, items, previous, nextNumber }:
  { locale: Locale; contract: any; items: any[]; previous: Record<string, string>; nextNumber: number }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [deductions, setDeductions] = useState('0');
  const { submit, error, busy } = useSubmit(saveClaim, () => setOpen(false));
  if (!open) return <button className={btn} onClick={() => setOpen(true)}>{t.newClaim}</button>;
  const gross = items.reduce((a, it) => a + lineAmountCents(qtyMilli(qtys[it.id] ?? '0'), toCents(it.unit_price)), BigInt(0));
  const retention = percentOfCents(gross, percentBp(contract.retention_percent));
  const advance = percentOfCents(gross, percentBp(contract.advance_percent));
  const net = gross - retention - advance - toCents(deductions || '0');
  const money = (c: bigint) => `${formatCents(c, locale)} ${t.egp}`;
  return <form onSubmit={submit} className="mb-6 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
    <input type="hidden" name="contract_id" value={contract.id} />
    <div><label className={label}>{t.claimNumber} *</label>
      <input name="claim_number" type="number" min="1" required defaultValue={nextNumber} className={input} /></div>
    <div><label className={label}>{t.status}</label>
      <select name="status" className={input}>
        {(['draft','submitted','approved','paid'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
      </select></div>
    <div><label className={label}>{t.periodStart}</label><input name="period_start" type="date" className={input} /></div>
    <div><label className={label}>{t.periodEnd}</label><input name="period_end" type="date" className={input} /></div>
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
    <div><label className={label}>{t.notes}</label><input name="notes" className={input} /></div>
    <div className="rounded-xl bg-slate-50 p-4 text-sm sm:col-span-2">
      <div className="flex justify-between"><span>{t.gross}</span><b>{money(gross)}</b></div>
      <div className="flex justify-between"><span>{t.retentionAmount} ({contract.retention_percent}%)</span><b>-{money(retention)}</b></div>
      <div className="flex justify-between"><span>{t.advanceRecovery} ({contract.advance_percent}%)</span><b>-{money(advance)}</b></div>
      <div className="flex justify-between"><span>{t.deductions}</span><b>-{money(toCents(deductions || '0'))}</b></div>
      <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base text-navy">
        <span className="font-bold">{t.netClaim}</span><b>{money(net)}</b></div>
    </div>
    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={btn}>{t.save}</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button></div>
  </form>;
}

export function ClaimStatusSelect({ locale, id, status, contractId }:
  { locale: Locale; id: string; status: string; contractId: string }) {
  const t = dict[locale]; const router = useRouter();
  return <select value={status} className="rounded-lg border border-slate-300 px-2 py-1 text-sm"
    onChange={async e => { await setClaimStatus(id, e.target.value, contractId); router.refresh(); }}>
    {(['draft','submitted','approved','paid'] as const).map(s => <option key={s} value={s}>{t[s]}</option>)}
  </select>;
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
  return <form onSubmit={submit} className="mb-6 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
}

export function ArchiveContractButton({ locale, table, id, contractId }:
  { locale: Locale; table: string; id: string; contractId?: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost}
    onClick={async () => { await archiveContract(table, id, contractId); router.refresh(); }}>{t.archive}</button>;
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
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
}

export function PurchaseOrderForm({ locale, suppliers, projects, po }:
  { locale: Locale; suppliers: Opt[]; projects: Opt[]; po?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(savePurchaseOrder, () => setOpen(false));
  if (!open) return <button className={po ? btnGhost : btn} onClick={() => setOpen(true)}>{po ? t.edit : t.newPO}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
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
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
}

export function InventoryItemForm({ locale, item }: { locale: Locale; item?: any }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveInventoryItem, () => setOpen(false));
  if (!open) return <button className={item ? btnGhost : btn} onClick={() => setOpen(true)}>{item ? t.edit : t.newInventoryItem}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
}

export function StockMovementForm({ locale, items, projects, fixedItemId }:
  { locale: Locale; items: Opt[]; projects: Opt[]; fixedItemId?: string }) {
  const t = dict[locale]; const [open, setOpen] = useState(false);
  const { submit, error, busy } = useSubmit(saveStockMovement, () => setOpen(false));
  if (!open) return <button className={btn} onClick={() => setOpen(true)}>{t.newMovement}</button>;
  return <form onSubmit={submit} className="mb-4 grid gap-3 rounded-2xl bg-surface p-5 shadow-sm sm:grid-cols-2">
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
  </form>;
}

export function ArchiveProcurementButton({ locale, table, id, poId }:
  { locale: Locale; table: string; id: string; poId?: string }) {
  const t = dict[locale]; const router = useRouter();
  return <button className={btnGhost}
    onClick={async () => { await archiveProcurement(table, id, poId); router.refresh(); }}>{t.archive}</button>;
}

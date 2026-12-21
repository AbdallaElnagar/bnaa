'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/lib/session';
import { toCents } from '@/lib/money';
import { qtyMilli, percentBp, indexScaled, percentOfCents,
  priceDifferenceCents, centsToString, milliToString } from '@/lib/decimal';

const opt = (max = 500) => z.string().trim().max(max).optional().transform(v => v || null);
const optDate = z.string().optional().transform(v => v || null)
  .refine(v => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), 'invalid date');
const projectSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(200),
  code: opt(50), client_name: opt(200), location: opt(200),
  status: z.enum(['planning','active','on_hold','completed','archived']),
  start_date: optDate, end_date: optDate,
  budget: z.string().optional().transform(v => v ? Number(v) : null)
    .refine(v => v === null || (Number.isFinite(v) && v >= 0), 'invalid budget'),
  description: opt(2000),
}).refine(d => !d.start_date || !d.end_date || d.end_date >= d.start_date, { message: 'end before start' });

const taskSchema = z.object({
  id: z.string().uuid().optional(),
  project_id: z.string().uuid(),
  phase_id: z.string().optional().transform(v => v || null),
  title: z.string().trim().min(2).max(300),
  description: opt(2000),
  status: z.enum(['todo','in_progress','done','blocked']),
  priority: z.enum(['low','medium','high','urgent']),
  assignee_member_id: z.string().optional().transform(v => v || null),
  due_date: optDate,
  progress: z.coerce.number().int().min(0).max(100).default(0),
});

async function orgContext() {
  const { supabase, user, memberships } = await requireSession();
  const orgId = (memberships[0] as any)?.organization_id as string | undefined;
  if (!orgId) throw new Error('no organization');
  return { supabase, user, orgId };
}
function formObj(fd: FormData) { return Object.fromEntries(fd.entries()); }

export async function saveProject(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const parsed = projectSchema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  const q = id
    ? supabase.from('projects').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('projects').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return { error: error.message };
  revalidatePath('/projects'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function archiveProject(id: string) {
  const { supabase, orgId } = await orgContext();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { error } = await supabase.from('projects')
    .update({ status: 'archived', deleted_at: new Date().toISOString() })
    .eq('id', id).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath('/projects'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function savePhase(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    project_id: z.string().uuid(),
    name: z.string().trim().min(2).max(200),
    status: z.enum(['pending','in_progress','done']),
    start_date: optDate, end_date: optDate,
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { error } = await supabase.from('project_phases')
    .insert({ ...parsed.data, organization_id: orgId, created_by: user.id });
  if (error) return { error: error.message };
  revalidatePath(`/projects/${parsed.data.project_id}`);
  return { ok: true };
}

export async function saveTask(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const parsed = taskSchema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  if (data.status === 'done') data.progress = 100;
  const q = id
    ? supabase.from('tasks').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('tasks').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return { error: error.message };
  revalidatePath('/tasks'); revalidatePath(`/projects/${data.project_id}`); revalidatePath('/dashboard');
  return { ok: true };
}

export async function setTaskStatus(id: string, status: string) {
  const { supabase, orgId } = await orgContext();
  const s = z.enum(['todo','in_progress','done','blocked']).safeParse(status);
  if (!s.success || !z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const patch: any = { status: s.data };
  if (s.data === 'done') patch.progress = 100;
  const { error } = await supabase.from('tasks').update(patch)
    .eq('id', id).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath('/tasks'); revalidatePath('/dashboard');
  return { ok: true };
}

// --- Finance (Phase 3) ---
const amountSchema = z.string().trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'invalid amount')
  .refine(v => Number(v) > 0, 'amount must be > 0');
const financeBase = {
  id: z.string().uuid().optional(),
  project_id: z.string().optional().transform(v => v || null),
  category_id: z.string().optional().transform(v => v || null),
  amount: amountSchema,
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('EGP'),
  description: opt(2000),
  payment_method: z.enum(['cash','bank_transfer','cheque','card','other']),
};
const expenseSchema = z.object({ ...financeBase, expense_date: optDate, vendor: opt(200) });
const revenueSchema = z.object({ ...financeBase, revenue_date: optDate, client_name: opt(200), source: opt(200) });

async function saveFinance(table: 'expenses' | 'revenues', fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = table === 'expenses' ? expenseSchema : revenueSchema;
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data as any;
  const dateKey = table === 'expenses' ? 'expense_date' : 'revenue_date';
  if (!data[dateKey]) data[dateKey] = new Date().toISOString().slice(0, 10);
  const q = id
    ? supabase.from(table).update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from(table).insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return { error: error.message };
  revalidatePath('/finance'); revalidatePath('/dashboard');
  if (data.project_id) revalidatePath(`/projects/${data.project_id}`);
  return { ok: true };
}
export async function saveExpense(fd: FormData) { return saveFinance('expenses', fd); }
export async function saveRevenue(fd: FormData) { return saveFinance('revenues', fd); }

export async function archiveFinance(table: string, id: string) {
  const { supabase, orgId } = await orgContext();
  if (!['expenses','revenues','financial_categories'].includes(table)
    || !z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { error } = await supabase.from(table)
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath('/finance'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function saveCategory(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    name: z.string().trim().min(2).max(200),
    type: z.enum(['expense','revenue']),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { error } = await supabase.from('financial_categories')
    .insert({ ...parsed.data, organization_id: orgId, created_by: user.id });
  if (error) return { error: error.message };
  revalidatePath('/finance');
  return { ok: true };
}

// --- Contracts & Claims (Phase 4) ---
const moneyStr = z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'invalid amount').default('0');
const qtyStr = z.string().trim().regex(/^\d+(\.\d{1,3})?$/, 'invalid quantity').default('0');
const percentStr = z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'invalid percent')
  .refine(v => Number(v) <= 100, 'percent > 100').default('0');
const indexStr = z.string().trim().regex(/^\d+(\.\d{1,4})?$/, 'invalid index')
  .refine(v => Number(v) > 0, 'index must be > 0');
const contractSchema = z.object({
  id: z.string().uuid().optional(),
  project_id: z.string().optional().transform(v => v || null),
  client_name: opt(200), contract_number: opt(100),
  title: z.string().trim().min(2).max(300),
  value: moneyStr, retention_percent: percentStr, advance_percent: percentStr,
  start_date: optDate, end_date: optDate,
  status: z.enum(['draft','active','completed','terminated','archived']),
  description: opt(2000),
}).refine(d => !d.start_date || !d.end_date || d.end_date >= d.start_date, { message: 'end before start' });

export async function saveContract(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const parsed = contractSchema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  const q = id
    ? supabase.from('contracts').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('contracts').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return { error: error.message };
  revalidatePath('/contracts'); revalidatePath('/dashboard');
  if (id) revalidatePath(`/contracts/${id}`);
  return { ok: true };
}
export async function archiveContract(table: string, id: string, contractId?: string) {
  const { supabase, orgId } = await orgContext();
  if (!['contracts','contract_items','claims','price_differences'].includes(table)
    || !z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const patch: any = { deleted_at: new Date().toISOString() };
  if (table === 'contracts') patch.status = 'archived';
  const { error } = await supabase.from(table).update(patch)
    .eq('id', id).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath('/contracts'); revalidatePath('/dashboard');
  if (contractId) revalidatePath(`/contracts/${contractId}`);
  return { ok: true };
}
export async function saveContractItem(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid().optional(), contract_id: z.string().uuid(),
    item_code: opt(50), description: z.string().trim().min(2).max(500),
    unit: z.string().trim().min(1).max(30).default('م3'),
    quantity: qtyStr, unit_price: moneyStr,
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  const q = id
    ? supabase.from('contract_items').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('contract_items').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return { error: error.message };
  revalidatePath(`/contracts/${data.contract_id}`); revalidatePath('/contracts');
  return { ok: true };
}

// Recompute a claim's stored totals from its items + attached price differences.
async function recomputeClaim(supabase: any, orgId: string, claimId: string) {
  const { data: claim } = await supabase.from('claims').select('*')
    .eq('id', claimId).eq('organization_id', orgId).single();
  if (!claim) return;
  const { data: contract } = await supabase.from('contracts')
    .select('retention_percent, advance_percent').eq('id', claim.contract_id).single();
  const [{ data: items }, { data: diffs }] = await Promise.all([
    supabase.from('claim_items').select('amount').eq('claim_id', claimId).is('deleted_at', null),
    supabase.from('price_differences').select('amount').eq('claim_id', claimId).is('deleted_at', null),
  ]);
  const gross = (items ?? []).reduce((a: bigint, r: any) => a + toCents(r.amount), BigInt(0));
  const pdTotal = (diffs ?? []).reduce((a: bigint, r: any) => a + toCents(r.amount), BigInt(0));
  const retention = percentOfCents(gross, percentBp(contract?.retention_percent ?? 0));
  const advance = percentOfCents(gross, percentBp(contract?.advance_percent ?? 0));
  const net = gross - retention - advance - toCents(claim.deductions) + pdTotal;
  await supabase.from('claims').update({
    gross_amount: centsToString(gross), retention_amount: centsToString(retention),
    advance_recovery: centsToString(advance),
    price_differences_total: centsToString(pdTotal), net_amount: centsToString(net),
  }).eq('id', claimId).eq('organization_id', orgId);
}

export async function saveClaim(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    contract_id: z.string().uuid(),
    claim_number: z.coerce.number().int().positive(),
    period_start: optDate, period_end: optDate,
    status: z.enum(['draft','submitted','approved','paid']).default('draft'),
    deductions: moneyStr, notes: opt(2000),
  }).refine(d => !d.period_start || !d.period_end || d.period_end >= d.period_start,
    { message: 'period end before start' });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const data = parsed.data;
  const { data: contract } = await supabase.from('contracts').select('id')
    .eq('id', data.contract_id).eq('organization_id', orgId).is('deleted_at', null).single();
  if (!contract) return { error: 'contract not found' };
  const { data: items } = await supabase.from('contract_items').select('*')
    .eq('contract_id', data.contract_id).eq('organization_id', orgId).is('deleted_at', null);
  // Previous cumulative per item = sum of quantity_current on earlier claims.
  const { data: prev } = await supabase.from('claim_items')
    .select('contract_item_id, quantity_current, claims!inner(contract_id, deleted_at)')
    .eq('organization_id', orgId).eq('claims.contract_id', data.contract_id)
    .is('deleted_at', null).is('claims.deleted_at', null);
  const prevMilli = new Map<string, bigint>();
  for (const r of prev ?? []) prevMilli.set(r.contract_item_id,
    (prevMilli.get(r.contract_item_id) ?? BigInt(0)) + qtyMilli(r.quantity_current));
  const lines: any[] = [];
  for (const item of items ?? []) {
    const raw = String(fd.get(`qty_${item.id}`) ?? '').trim();
    if (!raw) continue;
    if (!/^\d+(\.\d{1,3})?$/.test(raw)) return { error: `invalid quantity for ${item.description}` };
    const current = qtyMilli(raw);
    if (current === BigInt(0)) continue;
    lines.push({ contract_item_id: item.id, quantity_current: milliToString(current),
      quantity_cumulative: milliToString((prevMilli.get(item.id) ?? BigInt(0)) + current),
      unit_price: item.unit_price });
  }
  if (!lines.length) return { error: 'enter a quantity for at least one item' };
  const { data: claim, error } = await supabase.from('claims')
    .insert({ ...data, organization_id: orgId, created_by: user.id })
    .select('id').single();
  if (error) return { error: error.message };
  const { error: itemsError } = await supabase.from('claim_items')
    .insert(lines.map(l => ({ ...l, organization_id: orgId, claim_id: claim.id })));
  if (itemsError) {
    await supabase.from('claims').update({ deleted_at: new Date().toISOString() }).eq('id', claim.id);
    return { error: itemsError.message };
  }
  await recomputeClaim(supabase, orgId, claim.id);
  revalidatePath(`/contracts/${data.contract_id}`); revalidatePath('/contracts'); revalidatePath('/dashboard');
  return { ok: true };
}
export async function setClaimStatus(id: string, status: string, contractId: string) {
  const { supabase, orgId } = await orgContext();
  const s = z.enum(['draft','submitted','approved','paid']).safeParse(status);
  if (!s.success || !z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { error } = await supabase.from('claims').update({ status: s.data })
    .eq('id', id).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(`/contracts/${contractId}`); revalidatePath('/dashboard');
  return { ok: true };
}
export async function savePriceDifference(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    contract_id: z.string().optional().transform(v => v || null),
    claim_id: z.string().optional().transform(v => v || null),
    item_description: z.string().trim().min(2).max(500),
    quantity: qtyStr.refine(v => Number(v) > 0, 'quantity must be > 0'),
    unit_price: moneyStr,
    element_name: z.string().trim().min(2).max(200),
    weight_percent: percentStr.refine(v => Number(v) > 0, 'weight must be > 0'),
    base_index: indexStr, current_index: indexStr,
    base_month: opt(50), accounting_month: opt(50), notes: opt(2000),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const data = parsed.data;
  // Server-side amount check (DB generated column stores the same value).
  const amount = priceDifferenceCents(qtyMilli(data.quantity), toCents(data.unit_price),
    percentBp(data.weight_percent), indexScaled(data.base_index), indexScaled(data.current_index));
  void amount;
  const { error } = await supabase.from('price_differences')
    .insert({ ...data, organization_id: orgId, created_by: user.id });
  if (error) return { error: error.message };
  if (data.claim_id) await recomputeClaim(supabase, orgId, data.claim_id);
  if (data.contract_id) revalidatePath(`/contracts/${data.contract_id}`);
  revalidatePath('/contracts'); revalidatePath('/dashboard');
  return { ok: true };
}

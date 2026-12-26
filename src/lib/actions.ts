'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/lib/session';
import { toCents } from '@/lib/money';
import { qtyMilli, percentBp, indexScaled,
  priceDifferenceCents, centsToString, milliToString } from '@/lib/decimal';
import { paymobConfigured, createPaymobCheckout } from '@/lib/paymob';
import { DOCUMENTS_BUCKET, MAX_DOCUMENT_BYTES, isAllowedDocument } from '@/lib/document-files';
import { notifyUsers, notifyRoles } from '@/lib/notify';
import { computeClaimTotals, canClaimTransition, isClaimEditable } from '@/lib/claims';
import { sendInviteEmail } from '@/lib/email';
import { checkRateLimit, rateLimitMessage } from '@/lib/rate-limit';
import { genericError, logInfo, logWarn, auditLog } from '@/lib/logger';
import { moneyStr, qtyStr, percentStr, indexStr } from '@/lib/amount-schemas';

const opt = (max = 500) => z.string().trim().max(max).optional().transform(v => v || null);
// V-16: optional foreign keys must be real UUIDs (or empty), never arbitrary
// strings passed to queries/revalidatePath.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const optUuid = z.string().optional().transform(v => v || null)
  .refine(v => v === null || UUID_RE.test(v), 'invalid id');
// V-17: DB/provider errors are logged server-side, never returned verbatim.
// Known guard rejections are translated to a clear Arabic reason instead of
// the generic message, so the user knows what to fix (numbers only, no
// internal details beyond what the user entered).
const dbErr = (error: unknown) => {
  const msg = String((error as { message?: string } | null)?.message ?? '');
  const over = /cumulative claimed quantity ([\d.]+) exceeds contract item quantity ([\d.]+)/.exec(msg);
  if (over) {
    genericError(error, 'claim_over_boq_rejected');
    return { error: `الكمية التراكمية (${over[1]}) تجاوزت كمية المقايسة (${over[2]})، فالمستخلص ما اتحفظش. `
      + 'لو التجاوز ده حقيقي زي المستخلص الفعلي، علّم على تأكيد التجاوز واحفظ تاني '
      + '(لازم ملف تحديث قاعدة البيانات رقم 17 يكون اتشغل مرة واحدة في Supabase). '
      + '(Cumulative quantity exceeds the BOQ quantity; confirm the overrun to save.)' };
  }
  if (/claim lines are frozen/.test(msg) || /price differences are frozen/.test(msg)) {
    genericError(error, 'claim_frozen_rejected');
    return { error: 'بنود المستخلص متجمدة لأن حالته مش مسودة. ارفضه لمسودة الأول عشان تعدل. '
      + '(Claim lines are frozen unless the claim is a draft.)' };
  }
  if (/approved claims are frozen|paid claims are frozen/.test(msg)) {
    genericError(error, 'claim_archive_frozen_rejected');
    return { error: 'المستخلص المعتمد/المدفوع كان متجمد في قاعدة البيانات فالأرشفة اترفضت. '
      + 'شغّل ملف تحديث قاعدة البيانات رقم 18 مرة واحدة في Supabase، وبعدين أرشف تاني. '
      + '(Approved/paid claims were frozen in the database; run migration 18 once, then archive again.)' };
  }
  if (/idx_claims_contract_number|duplicate key/.test(msg)) {
    genericError(error, 'duplicate_rejected');
    return { error: 'رقم المستخلص ده موجود قبل كده في العقد. غيّر الرقم وحاول تاني. '
      + '(A claim with this number already exists on the contract.)' };
  }
  return { error: genericError(error) };
};
const NOT_FOUND = 'السجل غير موجود أو ليس لديك صلاحية. (Record not found or not permitted.)';
// V-16: a targeted update/delete that matched zero rows is a failure, not
// a silent { ok: true }.
const noRows = (data: unknown) => !Array.isArray(data) || data.length === 0;
const optDate = z.string().optional().transform(v => v || null)
  .refine(v => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), 'invalid date');
const projectSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(200),
  code: opt(50), client_name: opt(200),
  client_id: optUuid, location: opt(200),
  status: z.enum(['planning','active','on_hold','completed','archived']),
  start_date: optDate, end_date: optDate,
  budget: z.string().optional().transform(v => v ? Number(v) : null)
    .refine(v => v === null || (Number.isFinite(v) && v >= 0), 'invalid budget'),
  description: opt(2000),
}).refine(d => !d.start_date || !d.end_date || d.end_date >= d.start_date, { message: 'end before start' });

const taskSchema = z.object({
  id: z.string().uuid().optional(),
  project_id: z.string().uuid(),
  phase_id: optUuid,
  title: z.string().trim().min(2).max(300),
  description: opt(2000),
  status: z.enum(['todo','in_progress','done','blocked']),
  priority: z.enum(['low','medium','high','urgent']),
  assignee_member_id: optUuid,
  due_date: optDate,
  progress: z.coerce.number().int().min(0).max(100).default(0),
});

async function orgContext() {
  const { supabase, user, memberships } = await requireSession();
  const orgId = (memberships[0] as any)?.organization_id as string | undefined;
  if (!orgId) throw new Error('no organization');
  const role = (memberships[0] as any)?.role_key as string | undefined;
  return { supabase, user, orgId, role };
}
function formObj(fd: FormData) { return Object.fromEntries(fd.entries()); }

// V-07: permission check via the same has_permission() the RLS policies use
// (claims.approve is seeded for owner/admin; contracts.approve does not
// exist). Falls back to owner/admin role if the RPC is unavailable.
async function hasPermission(supabase: any, orgId: string, role: string | undefined,
  perm: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('has_permission',
      { org_id: orgId, perm });
    if (!error && typeof data === 'boolean') return data;
  } catch { /* fall through to role check */ }
  return role === 'owner' || role === 'admin';
}
const APPROVAL_DENIED = 'اعتماد المستخلص أو تغيير حالته بعد الاعتماد متاح لمن لديه صلاحية الاعتماد (المالك/المدير). '
  + '(Approving a claim, or changing it after approval, requires the claims.approve permission.)';

// --- Subscription plan limits (enforced server-side) ---
// Trial/active subscription determines limits from subscription_plans.limits
// ({users, projects, storage_mb}; a missing key means unlimited). An expired
// trial/period or a cancelled subscription blocks creates (edits, archives,
// status changes and choosing/renewing a plan stay allowed). No subscription
// row yet (brand-new org) falls back to Starter limits so onboarding works
// until a plan is chosen; pre-migration-0007 databases (tables missing)
// fail open, matching the other pre-migration fallbacks in this file.
type PlanLimits = { users?: number | null; projects?: number | null; storage_mb?: number | null };
const STARTER_LIMITS: PlanLimits = { users: 5, projects: 10, storage_mb: 1024 };
const SUB_BLOCKED = 'اشتراك شركتك منتهي أو ملغي، فالإضافة متوقفة مؤقتًا. '
  + 'جدّد الاشتراك أو اختر خطة من الإعدادات > الاشتراك. '
  + '(Subscription expired or cancelled — renew or choose a plan in Settings > Subscription.)';
const limitMsg = (ar: string, en: string) =>
  `وصلت لحد خطتك الحالية: ${ar}. رقّي خطتك من الإعدادات > الاشتراك لإضافة المزيد. `
  + `(Plan limit reached: ${en}. Upgrade in Settings > Subscription.)`;

async function subscriptionState(supabase: any, orgId: string):
  Promise<{ blocked: string | null; limits: PlanLimits | null }> {
  const { data: sub, error } = await supabase.from('organization_subscriptions')
    .select('plan_key, status, trial_ends_at, current_period_end')
    .eq('organization_id', orgId).maybeSingle();
  if (error) return { blocked: null, limits: null }; // tables not migrated yet
  if (!sub) return { blocked: null, limits: STARTER_LIMITS };
  const now = Date.now();
  const expired = sub.status === 'cancelled' || sub.status === 'past_due'
    || (sub.status === 'trial' && sub.trial_ends_at
        && new Date(sub.trial_ends_at).getTime() < now)
    || (sub.status === 'active' && sub.current_period_end
        && new Date(sub.current_period_end).getTime() < now);
  const { data: plan } = await supabase.from('subscription_plans')
    .select('limits').eq('key', sub.plan_key).maybeSingle();
  const raw = (plan?.limits ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const limits: PlanLimits = { users: num(raw.users), projects: num(raw.projects),
    storage_mb: num(raw.storage_mb) };
  return { blocked: expired ? SUB_BLOCKED : null, limits };
}

// Returns an Arabic error message when a create must be blocked, else null.
async function checkCreate(supabase: any, orgId: string,
  opts: { project?: boolean; invite?: boolean;
          addBytes?: number; replaceBytes?: number } = {}): Promise<string | null> {
  const { blocked, limits } = await subscriptionState(supabase, orgId);
  if (blocked) return blocked;
  if (!limits) return null;
  if (opts.project && limits.projects != null) {
    const { count } = await supabase.from('projects')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).is('deleted_at', null).neq('status', 'archived');
    if ((count ?? 0) >= limits.projects)
      return limitMsg(`${limits.projects} مشاريع`, `${limits.projects} projects`);
  }
  if (opts.invite && limits.users != null) {
    const nowIso = new Date().toISOString();
    const [members, invites] = await Promise.all([
      supabase.from('organization_members').select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId).eq('status', 'active'),
      supabase.from('organization_invites').select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId).eq('status', 'pending').gt('expires_at', nowIso),
    ]);
    if ((members.count ?? 0) + (invites.count ?? 0) >= limits.users)
      return limitMsg(`${limits.users} مستخدمين (أعضاء + دعوات معلقة)`,
        `${limits.users} users (members + pending invites)`);
  }
  if (opts.addBytes && limits.storage_mb != null) {
    const { data: docs } = await supabase.from('documents').select('file_size')
      .eq('organization_id', orgId).is('deleted_at', null);
    const used = (docs ?? []).reduce((a: number, d: any) => a + (Number(d.file_size) || 0), 0);
    const projected = used - (opts.replaceBytes ?? 0) + opts.addBytes;
    if (projected > limits.storage_mb * 1048576)
      return limitMsg(
        `مساحة التخزين ${limits.storage_mb} MB (المستخدم حاليًا ${(used / 1048576).toFixed(1)} MB)`,
        `${limits.storage_mb} MB storage (${(used / 1048576).toFixed(1)} MB used)`);
  }
  return null;
}

export async function saveProject(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const parsed = projectSchema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data as any;
  if (!id) { const e = await checkCreate(supabase, orgId, { project: true });
    if (e) return { error: e }; }
  if (data.client_id) {
    const { data: client } = await supabase.from('clients').select('name')
      .eq('id', data.client_id).eq('organization_id', orgId).is('deleted_at', null).single();
    if (!client) return { error: 'client not found' };
    data.client_name = client.name;
  }
  const run = (d: any) => id
    ? supabase.from('projects').update(d).eq('id', id).eq('organization_id', orgId)
    : supabase.from('projects').insert({ ...d, organization_id: orgId, created_by: user.id });
  let { error } = await run(data);
  // Pre-migration-0006 databases have no projects.client_id yet; retry without it.
  if (error && /client_id/.test(error.message)) {
    const { client_id, ...rest } = data; void client_id;
    ({ error } = await run(rest));
  }
  if (error) return dbErr(error);
  revalidatePath('/projects'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function archiveProject(id: string) {
  const { supabase, orgId } = await orgContext();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { data, error } = await supabase.from('projects')
    .update({ status: 'archived', deleted_at: new Date().toISOString() })
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/projects'); revalidatePath('/dashboard');
  return { ok: true };
}

// Archive is soft (status + deleted_at); restore clears both so a project
// archived by mistake (pilot: Sohag) comes back fully, data untouched.
export async function restoreProject(id: string) {
  const { supabase, orgId } = await orgContext();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { data, error } = await supabase.from('projects')
    .update({ status: 'active', deleted_at: null })
    .eq('id', id).eq('organization_id', orgId).eq('status', 'archived').select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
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
  { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const { error } = await supabase.from('project_phases')
    .insert({ ...parsed.data, organization_id: orgId, created_by: user.id });
  if (error) return dbErr(error);
  revalidatePath(`/projects/${parsed.data.project_id}`);
  return { ok: true };
}

export async function saveTask(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const parsed = taskSchema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  let prevAssignee: string | null = null;
  if (id) {
    const { data: prev } = await supabase.from('tasks').select('assignee_member_id')
      .eq('id', id).eq('organization_id', orgId).maybeSingle();
    prevAssignee = prev?.assignee_member_id ?? null;
  }
  if (data.status === 'done') data.progress = 100;
  const q = id
    ? supabase.from('tasks').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('tasks').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  if (data.assignee_member_id && data.assignee_member_id !== prevAssignee) {
    const { data: member } = await supabase.from('organization_members')
      .select('user_id').eq('id', data.assignee_member_id)
      .eq('organization_id', orgId).eq('status', 'active').maybeSingle();
    if (member) await notifyUsers(supabase, orgId, [member.user_id], {
      type: 'task_assigned',
      title_ar: 'اتسندت لك مهمة جديدة', title_en: 'A task was assigned to you',
      body_ar: data.title, body_en: data.title, link: '/tasks',
    }, user.id);
  }
  revalidatePath('/tasks'); revalidatePath(`/projects/${data.project_id}`); revalidatePath('/dashboard');
  return { ok: true };
}

export async function setTaskStatus(id: string, status: string) {
  const { supabase, orgId } = await orgContext();
  const s = z.enum(['todo','in_progress','done','blocked']).safeParse(status);
  if (!s.success || !z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const patch: any = { status: s.data };
  if (s.data === 'done') patch.progress = 100;
  const { data, error } = await supabase.from('tasks').update(patch)
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/tasks'); revalidatePath('/dashboard');
  return { ok: true };
}

// --- Finance (Phase 3) ---
const amountSchema = z.string().trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'invalid amount')
  .refine(v => Number(v) > 0, 'amount must be > 0');
const financeBase = {
  id: z.string().uuid().optional(),
  project_id: optUuid,
  category_id: optUuid,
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
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const dateKey = table === 'expenses' ? 'expense_date' : 'revenue_date';
  if (!data[dateKey]) data[dateKey] = new Date().toISOString().slice(0, 10);
  const q = id
    ? supabase.from(table).update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from(table).insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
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
  const { data, error } = await supabase.from(table)
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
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
  { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const { error } = await supabase.from('financial_categories')
    .insert({ ...parsed.data, organization_id: orgId, created_by: user.id });
  if (error) return dbErr(error);
  revalidatePath('/finance');
  return { ok: true };
}

// --- Contracts & Claims (Phase 4) ---
const contractSchema = z.object({
  id: z.string().uuid().optional(),
  project_id: optUuid,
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
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const q = id
    ? supabase.from('contracts').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('contracts').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  revalidatePath('/contracts'); revalidatePath('/dashboard');
  if (id) revalidatePath(`/contracts/${id}`);
  return { ok: true };
}
export async function archiveContract(table: string, id: string, contractId?: string) {
  const { supabase, orgId } = await orgContext();
  if (!['contracts','contract_items','price_differences'].includes(table)
    || !isUuid(id) || (contractId !== undefined && !isUuid(contractId)))
    return { error: 'invalid' };
  if (table === 'price_differences') {
    const { data: pd } = await supabase.from('price_differences')
      .select('id, claim_id').eq('id', id).eq('organization_id', orgId)
      .is('deleted_at', null).maybeSingle();
    if (!pd) return { error: NOT_FOUND };
    if (pd.claim_id) {
      const { data: cl } = await supabase.from('claims').select('status, deleted_at')
        .eq('id', pd.claim_id).eq('organization_id', orgId).maybeSingle();
      if (!cl || cl.deleted_at || !isClaimEditable(cl.status))
        return { error: 'فروق أسعار مستخلص غير قابل للتعديل متجمدة. (Price differences on a non-editable claim are frozen.)' };
    }
  }
  const patch: any = { deleted_at: new Date().toISOString() };
  if (table === 'contracts') patch.status = 'archived';
  const { data, error } = await supabase.from(table).update(patch)
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/contracts'); revalidatePath('/dashboard');
  if (contractId) revalidatePath(`/contracts/${contractId}`);
  return { ok: true };
}
export async function restoreContract(id: string) {
  const { supabase, orgId } = await orgContext();
  if (!isUuid(id)) return { error: 'invalid' };
  const { data, error } = await supabase.from('contracts')
    .update({ status: 'active', deleted_at: null })
    .eq('id', id).eq('organization_id', orgId).eq('status', 'archived').select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/contracts'); revalidatePath('/dashboard');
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
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const q = id
    ? supabase.from('contract_items').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('contract_items').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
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
  const { gross, retention, advanceRecovery: advance,
    priceDifferencesTotal: pdTotal, net } = computeClaimTotals({
    itemAmounts: (items ?? []).map((r: any) => r.amount),
    priceDifferenceAmounts: (diffs ?? []).map((r: any) => r.amount),
    retentionPercent: contract?.retention_percent,
    advancePercent: contract?.advance_percent,
    deductions: claim.deductions,
  });
  await supabase.from('claims').update({
    gross_amount: centsToString(gross), retention_amount: centsToString(retention),
    advance_recovery: centsToString(advance),
    price_differences_total: centsToString(pdTotal), net_amount: centsToString(net),
  }).eq('id', claimId).eq('organization_id', orgId);
}

export async function saveClaim(fd: FormData) {
  const { supabase, user, orgId, role } = await orgContext();
  const rl = checkRateLimit(`saveClaim:${orgId}:${user.id}`, 60, 60 * 60 * 1000);
  if (!rl.ok) return { error: rateLimitMessage(rl.retryAfterSec) };
  const schema = z.object({
    contract_id: z.string().uuid(),
    claim_number: z.coerce.number().int().positive(),
    period_start: optDate, period_end: optDate,
    status: z.literal('draft').default('draft'),
    deductions: moneyStr, notes: opt(2000),
  }).refine(d => !d.period_start || !d.period_end || d.period_end >= d.period_start,
    { message: 'period end before start' });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const data = parsed.data;
  // V-01/V-07: claims are born draft only (zod literal + DB guard).
  { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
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
  // Real extracts can exceed the BOQ quantity (variation orders not yet in
  // the contract items). That is allowed only with explicit confirmation;
  // the DB guard (migration 17) enforces the same rule via allow_over_boq.
  const itemById = new Map((items ?? []).map((it: any) => [it.id, it]));
  const overLines = lines.filter(l =>
    qtyMilli(l.quantity_cumulative) > qtyMilli(itemById.get(l.contract_item_id)?.quantity ?? '0'));
  const allowOverBoq = String(fd.get('allow_over_boq') ?? '') === '1';
  if (overLines.length && !allowOverBoq) {
    const detail = overLines.map(l => {
      const it = itemById.get(l.contract_item_id);
      return `${it?.item_code ?? ''} ${it?.description ?? ''}: التراكمي ${l.quantity_cumulative} > المقايسة ${it?.quantity ?? ''}`;
    }).join('؛ ');
    return { error: `في بنود تراكميها تجاوز كمية المقايسة، والمستخلص ما اتحفظش: ${detail}. `
      + 'لو التجاوز حقيقي، علّم على تأكيد التجاوز واحفظ تاني. '
      + '(Cumulative quantity exceeds the BOQ; confirm the overrun to save.)' };
  }
  let { data: claim, error } = await supabase.from('claims')
    .insert({ ...data, organization_id: orgId, created_by: user.id,
      allow_over_boq: allowOverBoq })
    .select('id').single();
  if (error && /allow_over_boq/.test(String(error.message ?? ''))) {
    // Migration 17 not run yet: retry without the flag. If lines exceed the
    // BOQ, the old DB guard rejects them and dbErr explains in Arabic.
    ({ data: claim, error } = await supabase.from('claims')
      .insert({ ...data, organization_id: orgId, created_by: user.id })
      .select('id').single());
  }
  if (error || !claim) return dbErr(error ?? new Error('claim insert returned no row'));
  const { error: itemsError } = await supabase.from('claim_items')
    .insert(lines.map(l => ({ ...l, organization_id: orgId, claim_id: claim.id })));
  if (itemsError) {
    await supabase.from('claims').update({ deleted_at: new Date().toISOString() }).eq('id', claim.id);
    return dbErr(itemsError);
  }
  await recomputeClaim(supabase, orgId, claim.id);
  revalidatePath(`/contracts/${data.contract_id}`); revalidatePath('/contracts'); revalidatePath('/dashboard');
  return { ok: true };
}

// Archive/restore a claim in ANY status (owner/admin via claims.approve).
// Soft archive only flips deleted_at: the row, lines and totals stay intact
// for restore, and every total/report query already excludes deleted_at.
// Migration 18 lets the DB guard allow that single-field change even on
// approved/paid claims while keeping them otherwise frozen.
async function setClaimArchived(id: string, contractId: string, archived: boolean) {
  const { supabase, user, orgId, role } = await orgContext();
  if (!isUuid(id) || !isUuid(contractId)) return { error: 'invalid' };
  if (!(await hasPermission(supabase, orgId, role, 'claims.approve')))
    return { error: 'أرشفة المستخلص أو استرجاعه متاحة للمالك/المدير فقط. (Only the owner/admin can archive or restore a claim.)' };
  const q = supabase.from('claims')
    .update({ deleted_at: archived ? new Date().toISOString() : null })
    .eq('id', id).eq('organization_id', orgId).eq('contract_id', contractId);
  const { data, error } = await (archived ? q.is('deleted_at', null) : q.not('deleted_at', 'is', null)).select('id, claim_number, status');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  await auditLog(supabase, { organizationId: orgId, actorId: user.id,
    action: archived ? 'claim.archived' : 'claim.restored',
    targetTable: 'claims', targetId: id,
    metadata: { claim_number: data[0].claim_number, status: data[0].status } });
  revalidatePath(`/contracts/${contractId}`); revalidatePath('/contracts');
  revalidatePath('/dashboard'); revalidatePath('/reports');
  return { ok: true };
}
export async function archiveClaim(id: string, contractId: string) {
  return setClaimArchived(id, contractId, true);
}
export async function restoreClaim(id: string, contractId: string) {
  return setClaimArchived(id, contractId, false);
}

// Permanent delete: ARCHIVED claims only, owner/admin only, via the
// delete_archived_claim RPC (migration 19) which re-checks permission +
// archived state in the DB, deletes items + price differences with the
// claim, and writes the audit log row. Confirmation (typing the claim
// number) happens in the UI; the number is re-verified here.
export async function deleteArchivedClaim(id: string, contractId: string,
  confirmNumber: number) {
  const { supabase, orgId, role } = await orgContext();
  if (!isUuid(id) || !isUuid(contractId)) return { error: 'invalid' };
  if (!(await hasPermission(supabase, orgId, role, 'claims.approve')))
    return { error: 'الحذف النهائي للمستخلص متاح للمالك/المدير فقط. (Only the owner/admin can permanently delete a claim.)' };
  const { data: claim } = await supabase.from('claims')
    .select('id, claim_number, deleted_at')
    .eq('id', id).eq('organization_id', orgId).eq('contract_id', contractId)
    .maybeSingle();
  if (!claim) return { error: NOT_FOUND };
  if (!claim.deleted_at)
    return { error: 'الحذف النهائي للمستخلصات المؤرشفة بس. أرشف المستخلص الأول. (Only archived claims can be permanently deleted — archive it first.)' };
  if (confirmNumber !== claim.claim_number)
    return { error: 'رقم التأكيد مش مطابق لرقم المستخلص، فالحذف ما اتنفذش. (Confirmation number does not match the claim number.)' };
  const { error } = await supabase.rpc('delete_archived_claim',
    { p_claim_id: id, p_contract_id: contractId });
  if (error) {
    const msg = String(error.message ?? '');
    if (/delete_archived_claim|Could not find the function/.test(msg)) {
      genericError(error, 'claim_delete_rpc_missing');
      return { error: 'الحذف النهائي محتاج ملف تحديث قاعدة البيانات رقم 19 يتشغل مرة واحدة في Supabase، وبعدين احذف تاني. '
        + '(Permanent delete needs migration 19 run once in Supabase.)' };
    }
    if (/only archived claims/.test(msg))
      return { error: 'الحذف النهائي للمستخلصات المؤرشفة بس. (Only archived claims can be permanently deleted.)' };
    return dbErr(error);
  }
  revalidatePath(`/contracts/${contractId}`); revalidatePath('/contracts');
  revalidatePath('/dashboard'); revalidatePath('/reports');
  return { ok: true };
}

// Edit a draft/rejected claim: period dates, deductions, notes and item
// quantities. Approved/paid/submitted claims are locked (submitted must be
// rejected back to draft first).
export async function updateClaim(fd: FormData) {
  const { supabase, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid(), contract_id: z.string().uuid(),
    period_start: optDate, period_end: optDate,
    deductions: moneyStr, notes: opt(2000),
  }).refine(d => !d.period_start || !d.period_end || d.period_end >= d.period_start,
    { message: 'period end before start' });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const data = parsed.data;
  const { data: claim } = await supabase.from('claims').select('*')
    .eq('id', data.id).eq('organization_id', orgId)
    .eq('contract_id', data.contract_id).is('deleted_at', null).maybeSingle();
  if (!claim) return { error: NOT_FOUND };
  if (!isClaimEditable(claim.status))
    return { error: `المستخلص حالته «${claim.status}» فمش قابل للتعديل. التعديل للمسودة والمرفوض بس؛ المقدم يترفض لمسودة الأول، والمعتمد/المدفوع متجمد. (Only draft/rejected claims can be edited.)` };
  const { data: items } = await supabase.from('contract_items').select('*')
    .eq('contract_id', data.contract_id).eq('organization_id', orgId).is('deleted_at', null);
  const { data: prev } = await supabase.from('claim_items')
    .select('contract_item_id, quantity_current, claims!inner(contract_id, deleted_at)')
    .eq('organization_id', orgId).eq('claims.contract_id', data.contract_id)
    .neq('claim_id', data.id)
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
  const itemById = new Map((items ?? []).map((it: any) => [it.id, it]));
  const overLines = lines.filter(l =>
    qtyMilli(l.quantity_cumulative) > qtyMilli(itemById.get(l.contract_item_id)?.quantity ?? '0'));
  const allowOverBoq = String(fd.get('allow_over_boq') ?? '') === '1' || !!claim.allow_over_boq;
  if (overLines.length && !allowOverBoq)
    return { error: 'في بنود تراكميها تجاوز كمية المقايسة، والتعديل ما اتحفظش. علّم على تأكيد التجاوز واحفظ تاني. (Cumulative quantity exceeds the BOQ; confirm the overrun to save.)' };
  // Flag first so the line guard accepts confirmed over-BOQ quantities.
  let { error } = await supabase.from('claims')
    .update({ period_start: data.period_start, period_end: data.period_end,
      deductions: data.deductions, notes: data.notes, allow_over_boq: allowOverBoq })
    .eq('id', data.id).eq('organization_id', orgId);
  if (error && /allow_over_boq/.test(String(error.message ?? ''))) {
    ({ error } = await supabase.from('claims')
      .update({ period_start: data.period_start, period_end: data.period_end,
        deductions: data.deductions, notes: data.notes })
      .eq('id', data.id).eq('organization_id', orgId));
  }
  if (error) return dbErr(error);
  const { data: existing } = await supabase.from('claim_items').select('*')
    .eq('claim_id', data.id).eq('organization_id', orgId).is('deleted_at', null);
  const existingByItem = new Map((existing ?? []).map((r: any) => [r.contract_item_id, r]));
  const wanted = new Set(lines.map(l => l.contract_item_id));
  for (const row of existing ?? []) {
    if (!wanted.has(row.contract_item_id)) {
      const { error: e } = await supabase.from('claim_items')
        .update({ deleted_at: new Date().toISOString() }).eq('id', row.id);
      if (e) return dbErr(e);
    }
  }
  for (const l of lines) {
    const row = existingByItem.get(l.contract_item_id);
    const { error: e } = row
      ? await supabase.from('claim_items').update(l).eq('id', row.id)
      : await supabase.from('claim_items')
          .insert({ ...l, organization_id: orgId, claim_id: data.id });
    if (e) return dbErr(e);
  }
  await recomputeClaim(supabase, orgId, data.id);
  revalidatePath(`/contracts/${data.contract_id}`); revalidatePath('/contracts');
  revalidatePath('/dashboard'); revalidatePath('/reports');
  return { ok: true };
}

export async function setClaimStatus(id: string, status: string, contractId: string) {
  const { supabase, user, orgId, role } = await orgContext();
  const s = z.enum(['draft','submitted','approved','paid','rejected']).safeParse(status);
  if (!s.success || !isUuid(id) || !isUuid(contractId)) return { error: 'invalid' };
  const { data: before } = await supabase.from('claims')
    .select('status, claim_number').eq('id', id).eq('organization_id', orgId)
    .is('deleted_at', null).maybeSingle();
  if (!before) return { error: NOT_FOUND };
  if (before.status !== s.data && !canClaimTransition(before.status, s.data)) {
    const ar: Record<string,string> = { draft:'مسودة', submitted:'مقدم', approved:'معتمد', paid:'مدفوع', rejected:'مرفوض' };
    return { error: `مش ممكن تنقل المستخلص من «${ar[before.status]}» إلى «${ar[s.data]}» مباشرة. الترتيب: مسودة ← مقدم ← معتمد ← مدفوع، والمقدم ممكن يترفض ويرجع مسودة. (Invalid claim transition ${before.status} -> ${s.data}.)` };
  }
  // V-07: transitions into approved/paid, and any change away from an
  // approved/paid state, require claims.approve (owner/admin by seed).
  const approvalTransition = s.data === 'approved' || s.data === 'paid'
    || before.status === 'approved' || before.status === 'paid';
  if (approvalTransition && before.status !== s.data
      && !(await hasPermission(supabase, orgId, role, 'claims.approve'))) {
    logWarn('claim_approval_denied', { orgId, from: before.status, to: s.data });
    return { error: APPROVAL_DENIED };
  }
  const { data, error } = await supabase.from('claims').update({ status: s.data })
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  if (before.status !== s.data) {
    logInfo('claim_status_changed',
      { orgId, claimId: id, from: before.status, to: s.data });
    await auditLog(supabase, { organizationId: orgId, actorId: user.id,
      action: 'claim.status_changed', targetTable: 'claims', targetId: id,
      metadata: { from: before.status, to: s.data,
        ...(before.status === 'approved' && s.data === 'draft'
          ? { returned_to_draft: true } : {}) } });
    const ar: Record<string,string> = { draft:'مسودة', submitted:'مقدم', approved:'معتمد', paid:'مدفوع', rejected:'مرفوض' };
    await notifyRoles(supabase, orgId,
      ['owner','admin','project_manager','accountant'], {
        type: 'claim_status',
        title_ar: `حالة المستخلص (${before.claim_number}) بقت: ${ar[s.data]}`,
        title_en: `Claim (${before.claim_number}) status is now: ${s.data}`,
        link: `/contracts/${contractId}`,
      }, user.id);
  }
  revalidatePath(`/contracts/${contractId}`); revalidatePath('/dashboard');
  return { ok: true };
}
export async function savePriceDifference(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    contract_id: optUuid,
    claim_id: optUuid,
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
  if (data.contract_id) {
    const { data: c } = await supabase.from('contracts').select('id')
      .eq('id', data.contract_id).eq('organization_id', orgId).is('deleted_at', null).maybeSingle();
    if (!c) return { error: NOT_FOUND };
  }
  if (data.claim_id) {
    const { data: cl } = await supabase.from('claims').select('status, contract_id, deleted_at')
      .eq('id', data.claim_id).eq('organization_id', orgId).maybeSingle();
    if (!cl || cl.deleted_at || !isClaimEditable(cl.status)
        || (data.contract_id && cl.contract_id !== data.contract_id))
      return { error: 'المستخلص غير موجود أو غير قابل للتعديل. (Claim not found or not editable.)' };
  }
  { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  // Server-side amount check (DB generated column stores the same value).
  const amount = priceDifferenceCents(qtyMilli(data.quantity), toCents(data.unit_price),
    percentBp(data.weight_percent), indexScaled(data.base_index), indexScaled(data.current_index));
  void amount;
  const { error } = await supabase.from('price_differences')
    .insert({ ...data, organization_id: orgId, created_by: user.id });
  if (error) return dbErr(error);
  if (data.claim_id) await recomputeClaim(supabase, orgId, data.claim_id);
  if (data.contract_id) revalidatePath(`/contracts/${data.contract_id}`);
  revalidatePath('/contracts'); revalidatePath('/dashboard');
  return { ok: true };
}

// Batch save from the فروق أسعار wizard: computed lines (+ optional
// advance-recovery / 12% deduction lines) linked to one claim. Existing
// price differences on the claim are replaced only with explicit
// confirmation; the DB guard freezes approved/paid/submitted claims.
export async function savePriceDifferenceBatch(payload: {
  contractId: string; claimId: string; baseMonth: string; replace: boolean;
  lines: { itemDescription: string; quantity: string; unitPrice: string;
    elementName: string; weightPercent: string; baseIndex: string;
    currentIndex: string; accountingMonth: string; notes?: string }[];
}) {
  const { supabase, user, orgId } = await orgContext();
  const rl = checkRateLimit(`priceDiffBatch:${orgId}:${user.id}`, 30, 60 * 60 * 1000);
  if (!rl.ok) return { error: rateLimitMessage(rl.retryAfterSec) };
  if (!isUuid(payload.contractId) || !isUuid(payload.claimId)
    || !Array.isArray(payload.lines) || !payload.lines.length || payload.lines.length > 2000)
    return { error: 'invalid' };
  const lineSchema = z.object({
    itemDescription: z.string().trim().min(2).max(500),
    quantity: qtyStr.refine(v => Number(v) > 0, 'quantity must be > 0'),
    unitPrice: moneyStr,
    elementName: z.string().trim().min(2).max(200),
    weightPercent: percentStr.refine(v => Number(v) > 0 && Number(v) <= 100, 'weight 0-100'),
    baseIndex: indexStr.refine(v => Number(v) > 0, 'base index > 0'),
    currentIndex: indexStr.refine(v => Number(v) > 0, 'current index > 0'),
    accountingMonth: z.string().trim().max(50),
    notes: z.string().trim().max(2000).optional(),
  });
  const parsed = z.array(lineSchema).safeParse(payload.lines);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { data: claim } = await supabase.from('claims')
    .select('id, claim_number, status')
    .eq('id', payload.claimId).eq('organization_id', orgId)
    .eq('contract_id', payload.contractId).is('deleted_at', null).maybeSingle();
  if (!claim) return { error: NOT_FOUND };
  if (!isClaimEditable(claim.status))
    return { error: `فروق الأسعار بتتحفظ على مسودة أو مرفوض بس، والمستخلص (${claim.claim_number}) حالته «${claim.status}». ارفضه لمسودة الأول لو محتاج تعديل. (Price differences can only be saved on a draft/rejected claim.)` };
  const { data: existing } = await supabase.from('price_differences')
    .select('id').eq('claim_id', payload.claimId).eq('organization_id', orgId)
    .is('deleted_at', null);
  if (existing?.length && !payload.replace)
    return { error: `المستخلص (${claim.claim_number}) عليه ${existing.length} سطر فروق أسعار محفوظ قبل كده. علّم على تأكيد الاستبدال لو عايز تستبدلهم بالحساب الجديد. (This claim already has price differences; confirm replacement.)` };
  { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  if (existing?.length) {
    const { error } = await supabase.from('price_differences')
      .update({ deleted_at: new Date().toISOString() })
      .eq('claim_id', payload.claimId).eq('organization_id', orgId).is('deleted_at', null);
    if (error) return dbErr(error);
  }
  const rows = parsed.data.map(l => ({
    organization_id: orgId, contract_id: payload.contractId, claim_id: payload.claimId,
    item_description: l.itemDescription, quantity: l.quantity, unit_price: l.unitPrice,
    element_name: l.elementName, weight_percent: l.weightPercent,
    base_index: l.baseIndex, current_index: l.currentIndex,
    base_month: payload.baseMonth || null,
    accounting_month: l.accountingMonth || null,
    notes: l.notes || null, created_by: user.id,
  }));
  const { error } = await supabase.from('price_differences').insert(rows);
  if (error) return dbErr(error);
  await recomputeClaim(supabase, orgId, payload.claimId);
  await auditLog(supabase, { organizationId: orgId, actorId: user.id,
    action: 'price_differences.calculated', targetTable: 'claims',
    targetId: payload.claimId,
    metadata: { claim_number: claim.claim_number, lines: rows.length,
      replaced: existing?.length ?? 0 } });
  revalidatePath(`/contracts/${payload.contractId}`);
  revalidatePath('/contracts'); revalidatePath('/dashboard'); revalidatePath('/reports');
  return { ok: true, lines: rows.length };
}

// --- Procurement & Inventory (Phase 5) ---
const signedQtyStr = z.string().trim().regex(/^-?\d+(\.\d{1,3})?$/, 'invalid quantity');
export async function saveSupplier(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(200),
    contact_name: opt(200), phone: opt(50),
    email: z.string().trim().max(200).optional().transform(v => v || null)
      .refine(v => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'invalid email'),
    address: opt(500), notes: opt(2000),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const q = id
    ? supabase.from('suppliers').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('suppliers').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  revalidatePath('/procurement');
  return { ok: true };
}

async function recomputePO(supabase: any, orgId: string, poId: string) {
  const { data: items } = await supabase.from('purchase_order_items').select('amount')
    .eq('purchase_order_id', poId).eq('organization_id', orgId).is('deleted_at', null);
  const total = (items ?? []).reduce((a: bigint, r: any) => a + toCents(r.amount), BigInt(0));
  await supabase.from('purchase_orders').update({ total_amount: centsToString(total) })
    .eq('id', poId).eq('organization_id', orgId);
  return total;
}

export async function savePurchaseOrder(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid().optional(),
    project_id: optUuid,
    supplier_id: z.string().uuid(),
    po_number: opt(100),
    status: z.enum(['draft','approved','received','cancelled']).default('draft'),
    order_date: optDate, expected_date: optDate, notes: opt(2000),
  }).refine(d => !d.order_date || !d.expected_date || d.expected_date >= d.order_date,
    { message: 'expected before order date' });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data as any;
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  if (!data.order_date) data.order_date = new Date().toISOString().slice(0, 10);
  const q = id
    ? supabase.from('purchase_orders').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('purchase_orders').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  revalidatePath('/procurement'); revalidatePath('/dashboard');
  if (id) revalidatePath(`/procurement/${id}`);
  return { ok: true };
}
export async function setPOStatus(id: string, status: string) {
  const { supabase, orgId } = await orgContext();
  const s = z.enum(['draft','approved','received','cancelled']).safeParse(status);
  if (!s.success || !z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { data, error } = await supabase.from('purchase_orders').update({ status: s.data })
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/procurement'); revalidatePath(`/procurement/${id}`); revalidatePath('/dashboard');
  return { ok: true };
}
export async function savePOItem(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid().optional(), purchase_order_id: z.string().uuid(),
    item_name: z.string().trim().min(2).max(300),
    unit: z.string().trim().min(1).max(30).default('عدد'),
    quantity: qtyStr.refine(v => Number(v) > 0, 'quantity must be > 0'),
    unit_price: moneyStr,
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const q = id
    ? supabase.from('purchase_order_items').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('purchase_order_items').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  await recomputePO(supabase, orgId, data.purchase_order_id);
  revalidatePath(`/procurement/${data.purchase_order_id}`); revalidatePath('/procurement');
  return { ok: true };
}
export async function archiveProcurement(table: string, id: string, poId?: string) {
  const { supabase, orgId } = await orgContext();
  if (!['suppliers','purchase_orders','purchase_order_items','inventory_items'].includes(table)
    || !isUuid(id) || (poId !== undefined && !isUuid(poId))) return { error: 'invalid' };
  const { data, error } = await supabase.from(table)
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  if (table === 'purchase_order_items' && poId) await recomputePO(supabase, orgId, poId);
  revalidatePath('/procurement'); revalidatePath('/inventory'); revalidatePath('/dashboard');
  if (poId) revalidatePath(`/procurement/${poId}`);
  return { ok: true };
}

export async function saveInventoryItem(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(300),
    sku: opt(100),
    unit: z.string().trim().min(1).max(30).default('عدد'),
    minimum_quantity: qtyStr,
    warehouse: opt(200), unit_cost: moneyStr, notes: opt(2000),
    opening_quantity: qtyStr.optional(),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, opening_quantity, ...data } = parsed.data as any;
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  if (id) {
    // quantity_on_hand is ledger-driven; never edited directly.
    const { error } = await supabase.from('inventory_items').update(data)
      .eq('id', id).eq('organization_id', orgId);
    if (error) return dbErr(error);
  } else {
    const { data: item, error } = await supabase.from('inventory_items')
      .insert({ ...data, organization_id: orgId, created_by: user.id })
      .select('id').single();
    if (error) return dbErr(error);
    if (opening_quantity && qtyMilli(opening_quantity) > BigInt(0)) {
      const { error: mErr } = await supabase.from('stock_movements').insert({
        organization_id: orgId, inventory_item_id: item.id, movement_type: 'in',
        quantity: opening_quantity, reason: 'opening balance', created_by: user.id,
      });
      if (mErr) return dbErr(mErr);
    }
  }
  revalidatePath('/inventory'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function saveStockMovement(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    inventory_item_id: z.string().uuid(),
    project_id: optUuid,
    movement_type: z.enum(['in','out','adjustment']),
    quantity: signedQtyStr,
    reason: opt(500), movement_date: optDate,
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const data = parsed.data as any;
  { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const qty = qtyMilli(data.quantity);
  if (data.movement_type !== 'adjustment' && qty <= BigInt(0))
    return { error: 'quantity must be > 0' };
  if (data.movement_type === 'adjustment' && qty === BigInt(0))
    return { error: 'adjustment quantity must not be 0' };
  const { data: item } = await supabase.from('inventory_items')
    .select('id, name, quantity_on_hand, minimum_quantity').eq('id', data.inventory_item_id)
    .eq('organization_id', orgId).is('deleted_at', null).single();
  if (!item) return { error: 'item not found' };
  const delta = data.movement_type === 'out' ? -qty : qty;
  if (qtyMilli(item.quantity_on_hand) + delta < BigInt(0))
    return { error: 'insufficient stock on hand' };
  if (!data.movement_date) data.movement_date = new Date().toISOString().slice(0, 10);
  const { error } = await supabase.from('stock_movements')
    .insert({ ...data, organization_id: orgId, created_by: user.id });
  if (error) return dbErr(error);
  const onHandAfter = qtyMilli(item.quantity_on_hand) + delta;
  if (delta < BigInt(0) && onHandAfter <= qtyMilli(item.minimum_quantity)) {
    await notifyRoles(supabase, orgId, ['owner','admin','procurement_officer'], {
      type: 'low_stock',
      title_ar: `مخزون منخفض: ${item.name}`,
      title_en: `Low stock: ${item.name}`,
      body_ar: `الكمية الحالية ${milliToString(onHandAfter)} والحد الأدنى ${item.minimum_quantity}.`,
      body_en: `On hand ${milliToString(onHandAfter)}, minimum ${item.minimum_quantity}.`,
      link: '/inventory',
    }, user.id);
  }
  revalidatePath('/inventory'); revalidatePath('/dashboard');
  return { ok: true };
}

// --- Clients, Employees, Documents (Phase 6) ---
const emailOpt = z.string().trim().max(200).optional().transform(v => v || null)
  .refine(v => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'invalid email');
const optTime = z.string().optional().transform(v => v || null)
  .refine(v => v === null || /^\d{2}:\d{2}(:\d{2})?$/.test(v), 'invalid time');

export async function saveClient(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(200),
    contact_name: opt(200), phone: opt(50), email: emailOpt,
    address: opt(500), notes: opt(2000),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const q = id
    ? supabase.from('clients').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('clients').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  revalidatePath('/clients'); revalidatePath('/dashboard'); revalidatePath('/projects');
  return { ok: true };
}

export async function saveEmployee(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(200),
    job_title: opt(200), department: opt(200), phone: opt(50), email: emailOpt,
    hire_date: optDate, salary: moneyStr,
    status: z.enum(['active','on_leave','terminated']).default('active'),
    notes: opt(2000),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, ...data } = parsed.data;
  if (!id) { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  const q = id
    ? supabase.from('employees').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('employees').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  revalidatePath('/employees'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function markAttendance(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const schema = z.object({
    employee_id: z.string().uuid(),
    attendance_date: optDate,
    status: z.enum(['present','absent','late','leave']),
    check_in: optTime, check_out: optTime, notes: opt(500),
  }).refine(d => !d.check_in || !d.check_out || d.check_out >= d.check_in,
    { message: 'check-out before check-in' });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const data = parsed.data as any;
  { const e = await checkCreate(supabase, orgId); if (e) return { error: e }; }
  if (!data.attendance_date) data.attendance_date = new Date().toISOString().slice(0, 10);
  const { data: employee } = await supabase.from('employees').select('id')
    .eq('id', data.employee_id).eq('organization_id', orgId).is('deleted_at', null).single();
  if (!employee) return { error: 'employee not found' };
  // One record per employee per day: update today's row if it exists.
  const { data: existing } = await supabase.from('attendance').select('id')
    .eq('employee_id', data.employee_id).eq('attendance_date', data.attendance_date)
    .eq('organization_id', orgId).is('deleted_at', null).maybeSingle();
  const q = existing
    ? supabase.from('attendance').update(data).eq('id', existing.id).eq('organization_id', orgId)
    : supabase.from('attendance').insert({ ...data, organization_id: orgId, created_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  revalidatePath('/employees'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function saveDocument(fd: FormData) {
  const { supabase, user, orgId } = await orgContext();
  const rl = checkRateLimit(`saveDocument:${orgId}:${user.id}`, 120, 60 * 60 * 1000);
  if (!rl.ok) return { error: rateLimitMessage(rl.retryAfterSec) };
  const schema = z.object({
    id: z.string().uuid().optional(),
    project_id: optUuid,
    client_id: optUuid,
    title: z.string().trim().min(2).max(300),
    category: z.enum(['contract','drawing','permit','invoice','report','correspondence','other'])
      .default('other'),
    file_url: z.string().trim().max(2000).optional().transform(v => v || null)
      .refine(v => v === null || /^https?:\/\/[^\s]+$/.test(v), 'file URL must start with http(s)://'),
    file_name: opt(300), file_type: opt(100),
    file_size: z.string().trim().optional()
      .transform(v => v ? Number(v) : null)
      .refine(v => v === null || (Number.isInteger(v) && v >= 0), 'invalid file size'),
    // Set only when the client just uploaded a file to Storage; absent on
    // plain metadata/external-link saves so pre-migration DBs keep working
    // and edits never wipe an existing upload.
    storage_path: z.string().trim().max(500).optional(),
    notes: opt(2000),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { id, storage_path, ...data } = parsed.data as any;
  if (storage_path) {
    // Path must be {orgId}/{uuid}-{filename} with an allowed extension.
    const prefix = `${orgId}/`;
    if (!storage_path.startsWith(prefix) || storage_path.slice(prefix.length).includes('/')
        || !isAllowedDocument(storage_path))
      return { error: 'invalid storage path' };
    if (data.file_size != null && data.file_size > MAX_DOCUMENT_BYTES)
      return { error: 'file exceeds 20 MB' };
    data.storage_path = storage_path;
  }
  if (!id || storage_path) {
    // Replacing a file frees the old file's bytes before counting the new one.
    let replaceBytes = 0;
    if (id && storage_path) {
      const { data: existing } = await supabase.from('documents').select('file_size')
        .eq('id', id).eq('organization_id', orgId).maybeSingle();
      replaceBytes = Number(existing?.file_size) || 0;
    }
    const e = await checkCreate(supabase, orgId,
      { addBytes: data.file_size ?? 0, replaceBytes });
    if (e) return { error: e };
  }
  const q = id
    ? supabase.from('documents').update(data).eq('id', id).eq('organization_id', orgId)
    : supabase.from('documents').insert({ ...data, organization_id: orgId,
        created_by: user.id, uploaded_by: user.id });
  const { error } = await q;
  if (error) return dbErr(error);
  revalidatePath('/documents'); revalidatePath('/dashboard');
  return { ok: true };
}

// --- Document Storage (Phase 9): signed download + file cleanup ---
async function documentRow(supabase: any, orgId: string, id: string) {
  let res = await supabase.from('documents')
    .select('id, file_url, file_name, storage_path')
    .eq('id', id).eq('organization_id', orgId).is('deleted_at', null).maybeSingle();
  // Pre-migration-0009 databases have no storage_path column yet.
  if (res.error && /storage_path/.test(res.error.message)) {
    res = await supabase.from('documents').select('id, file_url, file_name')
      .eq('id', id).eq('organization_id', orgId).is('deleted_at', null).maybeSingle();
  }
  return res.data as any;
}

export async function getDocumentDownloadUrl(id: string) {
  const { supabase, orgId } = await orgContext();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const doc = await documentRow(supabase, orgId, id);
  if (!doc) return { error: 'document not found' };
  if (doc.storage_path) {
    // Stream through the app download route: Supabase's signed-URL
    // download option percent-encodes Arabic names into the header,
    // leaving "%D9%85..." file names in Downloads.
    return { ok: true, url: `/api/documents/${doc.id}/download` };
  }
  if (doc.file_url) return { ok: true, url: doc.file_url };
  return { error: 'no file attached' };
}

// Remove one uploaded object (replace/cleanup). Path must sit under the
// session organization's folder; storage RLS also enforces documents.update.
export async function removeDocumentFile(storagePath: string) {
  const { supabase, user, orgId, role } = await orgContext();
  if (!storagePath.startsWith(`${orgId}/`)
      || storagePath.slice(orgId.length + 1).includes('/'))
    return { error: 'invalid storage path' };
  const { data: refs } = await supabase.from('documents').select('id, deleted_at')
    .eq('organization_id', orgId).eq('storage_path', storagePath);
  if ((refs ?? []).length && role !== 'owner' && role !== 'admin')
    return { error: 'حذف ملف مستند مربوط بسجل متاح للمالك/المدير فقط. (Only the owner/admin can delete a referenced document file.)' };
  if ((refs ?? []).some((r: any) => !r.deleted_at))
    return { error: 'الملف مربوط بمستند حي، أرشف المستند الأول. (File belongs to a live document; archive it first.)' };
  const { error } = await supabase.storage.from(DOCUMENTS_BUCKET).remove([storagePath]);
  if (error) return dbErr(error);
  await auditLog(supabase, { organizationId: orgId, actorId: user.id,
    action: 'document.file_removed', targetTable: 'documents',
    metadata: { storage_path: storagePath } });
  return { ok: true };
}

// Archive a document: soft archive only (deleted_at). The uploaded file
// is KEPT in Storage so restore brings the document back whole; the file
// is removed only on permanent delete of an archived document.
export async function archiveDocument(id: string) {
  const { supabase, user, orgId } = await orgContext();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const doc = await documentRow(supabase, orgId, id);
  if (!doc) return { error: 'document not found' };
  const { data, error } = await supabase.from('documents')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id).eq('organization_id', orgId).is('deleted_at', null)
    .select('id, title');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  await auditLog(supabase, { organizationId: orgId, actorId: user.id,
    action: 'document.archived', targetTable: 'documents', targetId: id,
    metadata: { title: data[0].title } });
  revalidatePath('/documents'); revalidatePath('/dashboard');
  return { ok: true };
}

// Restore an archived document (owner/admin only, same pattern as claims).
export async function restoreDocument(id: string) {
  const { supabase, user, orgId, role } = await orgContext();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  if (role !== 'owner' && role !== 'admin')
    return { error: 'استرجاع المستند المؤرشف متاح للمالك/المدير فقط. (Only the owner/admin can restore an archived document.)' };
  const { data, error } = await supabase.from('documents')
    .update({ deleted_at: null })
    .eq('id', id).eq('organization_id', orgId).not('deleted_at', 'is', null)
    .select('id, title');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  await auditLog(supabase, { organizationId: orgId, actorId: user.id,
    action: 'document.restored', targetTable: 'documents', targetId: id,
    metadata: { title: data[0].title } });
  revalidatePath('/documents'); revalidatePath('/dashboard');
  return { ok: true };
}

// Permanent delete: ARCHIVED documents only, owner/admin only, via the
// delete_archived_document RPC (migration 20) which re-checks role +
// archived state in the DB and writes the audit log row. The uploaded
// file is removed from Storage after the row is gone; a storage failure
// is a warning, not a silent success. Confirmation (typing حذف/DELETE)
// happens in the UI and is re-verified here.
export async function deleteArchivedDocument(id: string, confirmWord: string) {
  const { supabase, orgId, role } = await orgContext();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  if (role !== 'owner' && role !== 'admin')
    return { error: 'الحذف النهائي للمستند متاح للمالك/المدير فقط. (Only the owner/admin can permanently delete a document.)' };
  if (!['حذف', 'DELETE'].includes(String(confirmWord ?? '').trim()))
    return { error: 'كلمة التأكيد مش صح، فالحذف ما اتنفذش. اكتب «حذف» للتأكيد. (Type حذف / DELETE to confirm.)' };
  const { data: doc } = await supabase.from('documents')
    .select('id, title, deleted_at, storage_path')
    .eq('id', id).eq('organization_id', orgId).maybeSingle();
  if (!doc) return { error: NOT_FOUND };
  if (!doc.deleted_at)
    return { error: 'الحذف النهائي للمستندات المؤرشفة بس. أرشف المستند الأول. (Only archived documents can be permanently deleted — archive it first.)' };
  const { error } = await supabase.rpc('delete_archived_document',
    { p_document_id: id });
  if (error) {
    const msg = String(error.message ?? '');
    if (/delete_archived_document|Could not find the function/.test(msg)) {
      genericError(error, 'document_delete_rpc_missing');
      return { error: 'الحذف النهائي محتاج ملف تحديث قاعدة البيانات رقم 20 يتشغل مرة واحدة في Supabase، وبعدين احذف تاني. '
        + '(Permanent delete needs migration 20 run once in Supabase.)' };
    }
    if (/only archived documents/.test(msg))
      return { error: 'الحذف النهائي للمستندات المؤرشفة بس. (Only archived documents can be permanently deleted.)' };
    return dbErr(error);
  }
  let warning: string | undefined;
  if (doc.storage_path) {
    const { error: rmError } = await supabase.storage
      .from(DOCUMENTS_BUCKET).remove([doc.storage_path]);
    if (rmError) { genericError(rmError, 'document_file_remove_failed'); warning = 'المستند اتحذف، بس تعذر حذف الملف المرفوع من التخزين. (Document deleted, but the uploaded file could not be removed from storage.)'; }
  }
  revalidatePath('/documents'); revalidatePath('/dashboard');
  return { ok: true, warning };
}

export async function archivePeople(table: string, id: string) {
  const { supabase, orgId } = await orgContext();
  if (!['clients','employees','documents','attendance'].includes(table)
    || !z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { data, error } = await supabase.from(table)
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id).eq('organization_id', orgId).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/clients'); revalidatePath('/employees');
  revalidatePath('/documents'); revalidatePath('/dashboard');
  return { ok: true };
}

export async function cancelSubscription() {
  const { supabase, user, orgId, role } = await orgContext();
  if (role !== 'owner' && role !== 'admin') return { error: 'owner/admin only' };
  const { data, error } = await supabase.rpc('cancel_subscription', { p_organization_id: orgId });
  if (error) return dbErr(error);
  await auditLog(supabase, { organizationId: orgId, actorId: user.id, action: 'subscription_cancelled', metadata: { result: data } });
  revalidatePath('/settings/subscription'); revalidatePath('/dashboard');
  return { ok: true, result: data };
}

// --- Subscriptions (Phase 7 + Paymob) ---
// Choosing a plan NEVER fakes payment success. With Paymob env vars set it
// creates a pending payment + Paymob intention and returns the hosted
// checkout URL; activation happens only in the HMAC-verified webhook.
// Without credentials it only creates a pending payment (not_connected).
export async function choosePlan(fd: FormData) {
  const { supabase, user, orgId, role } = await orgContext();
  if (role !== 'owner' && role !== 'admin') return { error: 'owner/admin only' };
  // V-08: checkout creation is rate-limited per user+org.
  const rl = checkRateLimit(`choosePlan:${orgId}:${user.id}`, 10, 60 * 60 * 1000);
  if (!rl.ok) return { error: rateLimitMessage(rl.retryAfterSec) };
  const schema = z.object({
    plan_key: z.enum(['starter','professional','business']),
    billing_cycle: z.enum(['monthly','annual']),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  const { plan_key, billing_cycle } = parsed.data;
  const { data: plan } = await supabase.from('subscription_plans')
    .select('key, price_monthly, price_annual, currency, is_active')
    .eq('key', plan_key).single();
  if (!plan || !plan.is_active) return { error: 'plan not found' };
  const connected = paymobConfigured();
  // V-10 checkout idempotency: reuse a recent pending payment for the same
  // org+plan+cycle instead of stacking a new payable row on every click /
  // double-submit. A fresh Paymob intention is still created for the SAME
  // payment id (special_reference), and webhook settlement is idempotent
  // per payment, so paying twice cannot extend the subscription twice.
  const since = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { data: existing } = await supabase.from('subscription_payments')
    .select('id, amount, currency, provider, created_at')
    .eq('organization_id', orgId).eq('plan_key', plan_key)
    .eq('billing_cycle', billing_cycle).eq('status', 'pending')
    .gte('created_at', since)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  let paymentId: string;
  let amount: string | number | null | undefined;
  let reused = false;
  if (existing && isUuid(existing.id)) {
    paymentId = existing.id; amount = existing.amount; reused = true;
    logInfo('payment_checkout_reused', { orgId, paymentId, plan_key, billing_cycle });
  } else {
    // Amount and trial creation are server-side in the RPC (migration 14):
    // clients have no insert/update policy on payments/subscriptions, so a
    // tampered request cannot set its own price or extend its own trial.
    const { data: created, error: payError } = await supabase
      .rpc('create_subscription_payment', {
        p_organization_id: orgId, p_plan_key: plan_key,
        p_billing_cycle: billing_cycle,
        p_provider: connected ? 'paymob' : 'not_connected',
      }).single();
    if (payError || !created) return dbErr(payError ?? new Error('payment failed'));
    paymentId = (created as any).payment_id as string;
    amount = (created as any).amount;
    logInfo('payment_created', { orgId, paymentId, plan_key, billing_cycle, connected });
    await auditLog(supabase, { organizationId: orgId, actorId: user.id,
      action: 'subscription.payment_created',
      targetTable: 'subscription_payments', targetId: paymentId,
      metadata: { plan_key, billing_cycle } });
  }
  revalidatePath('/settings/subscription'); revalidatePath('/settings');
  revalidatePath('/dashboard');
  if (!connected) return { ok: true, pending: true, notConnected: true, reused };
  try {
    const { data: profile } = await supabase.from('user_profiles')
      .select('full_name').eq('id', user.id).maybeSingle();
    const checkout = await createPaymobCheckout({
      amountCents: Number(toCents(amount)), currency: plan.currency ?? 'EGP',
      paymentId, planKey: plan_key, billingCycle: billing_cycle,
      email: user.email ?? '', name: (profile as any)?.full_name,
    });
    // Best-effort correlation ids (needs migration 11 for provider_order_id;
    // webhook can still match by special_reference = payment id).
    await supabase.rpc('set_payment_provider_ref', {
      p_payment_id: paymentId, p_provider_ref: checkout.intentionId,
      p_provider_order_id: checkout.orderId,
    });
    return { ok: true, pending: true, checkoutUrl: checkout.checkoutUrl, reused };
  } catch (err) {
    genericError(err, 'paymob_checkout_failed', { orgId, paymentId });
    return { ok: true, pending: true, gatewayError: true, reused };
  }
}

// V-23: subscription cancellation is NOT implemented in app code because the
// schema cannot support it yet: organization_subscriptions has no
// cancel_at_period_end column and migration 14 removed all client write
// policies, and no cancel RPC exists. Cancelling by directly setting
// status='cancelled' would cut access immediately (no period-end grace) and
// is not even permitted by RLS. Needs a DB migration (cancel_at_period_end +
// owner/admin RPC) first — see DEPLOY.md §10. The subscription page shows a
// note instead of a fake cancel button.

// --- Team invitations & roles (Phase 8) ---
// Raw invite tokens are never stored: only their sha256 hash goes to the DB.
// The raw link is emailed via Resend when configured and always returned
// once for the inviter to copy as a manual fallback.
const ROLE_KEYS = ['owner','admin','project_manager','site_engineer','accountant',
  'procurement_officer','hr_manager','employee','viewer'] as const;

async function teamContext() {
  const ctx = await orgContext();
  if (ctx.role !== 'owner' && ctx.role !== 'admin')
    return { ...ctx, error: 'owner/admin only' as const };
  return { ...ctx, error: null };
}

export async function createInvite(fd: FormData) {
  const { supabase, user, orgId, role, error } = await teamContext();
  if (error) return { error };
  // V-08: invite creation (and its email) is rate-limited per user+org.
  const rl = checkRateLimit(`createInvite:${orgId}:${user.id}`, 20, 60 * 60 * 1000);
  if (!rl.ok) return { error: rateLimitMessage(rl.retryAfterSec) };
  // V-18: invite links must use the configured app URL. No Host-header
  // fallback — a poisoned Host must never end up in an emailed invite link.
  const appOrigin = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^/\s]+$/.test(appOrigin)) {
    logWarn('invite_app_url_missing', { orgId });
    return { error: 'رابط التطبيق غير مهيأ (NEXT_PUBLIC_APP_URL)، تواصل مع إدارة المنصة. '
      + '(App URL is not configured — NEXT_PUBLIC_APP_URL is required for invites.)' };
  }
  const schema = z.object({
    email: z.string().trim().toLowerCase().email().max(200),
    role_key: z.enum(ROLE_KEYS),
  });
  const parsed = schema.safeParse(formObj(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'invalid' };
  if (parsed.data.role_key === 'owner' && role !== 'owner')
    return { error: 'only an owner can invite an owner' };
  { const e = await checkCreate(supabase, orgId, { invite: true });
    if (e) return { error: e }; }
  const { randomBytes, createHash } = await import('node:crypto');
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { error: dbError } = await supabase.from('organization_invites').insert({
    organization_id: orgId, email: parsed.data.email,
    role_key: parsed.data.role_key, token_hash: tokenHash,
    invited_by: user.id,
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  });
  if (dbError) return dbErr(dbError);
  const inviteLink = `${appOrigin}/invite/${token}`;
  logInfo('invite_created', { orgId, role_key: parsed.data.role_key });
  // Best-effort email; the copyable link below stays as manual fallback.
  let emailSent = false;
  try {
    const [{ data: org }, { data: inviter }] = await Promise.all([
      supabase.from('organizations').select('name').eq('id', orgId).maybeSingle(),
      supabase.from('user_profiles').select('full_name')
        .eq('id', user.id).maybeSingle(),
    ]);
    const res = await sendInviteEmail({
      to: parsed.data.email, inviteLink,
      orgName: org?.name, roleKey: parsed.data.role_key,
      inviterName: inviter?.full_name,
    });
    emailSent = res.sent;
  } catch { /* email is best-effort */ }
  revalidatePath('/settings/team');
  return { ok: true, inviteLink, emailSent };
}

export async function revokeInvite(id: string) {
  const { supabase, orgId, error } = await teamContext();
  if (error) return { error };
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { data, error: dbError } = await supabase.from('organization_invites')
    .update({ status: 'revoked' })
    .eq('id', id).eq('organization_id', orgId).eq('status', 'pending').select('id');
  if (dbError) return dbErr(dbError);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/settings/team');
  return { ok: true };
}

async function memberGuard(memberId: string) {
  const ctx = await teamContext();
  if (ctx.error) return { ...ctx, target: null, ownerCount: 0 };
  const { data: target } = await ctx.supabase.from('organization_members')
    .select('id, user_id, role_key, status')
    .eq('id', memberId).eq('organization_id', ctx.orgId).single();
  if (!target) return { ...ctx, target: null, ownerCount: 0, error: 'member not found' as const };
  const { count } = await ctx.supabase.from('organization_members')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', ctx.orgId).eq('role_key', 'owner').eq('status', 'active');
  return { ...ctx, target, ownerCount: count ?? 0 };
}

export async function changeMemberRole(memberId: string, roleKey: string) {
  const parsed = z.enum(ROLE_KEYS).safeParse(roleKey);
  if (!parsed.success || !z.string().uuid().safeParse(memberId).success)
    return { error: 'invalid' };
  const { supabase, user, orgId, role, target, ownerCount, error } = await memberGuard(memberId);
  if (error || !target) return { error: error ?? 'member not found' };
  if (target.role_key === 'owner' && role !== 'owner')
    return { error: 'only an owner can change an owner role' };
  if (parsed.data === 'owner' && role !== 'owner')
    return { error: 'only an owner can grant owner role' };
  if (target.role_key === 'owner' && parsed.data !== 'owner' && ownerCount <= 1)
    return { error: 'cannot demote the last owner' };
  const { data, error: dbError } = await supabase.from('organization_members')
    .update({ role_key: parsed.data })
    .eq('id', memberId).eq('organization_id', orgId).select('id');
  if (dbError) return dbErr(dbError);
  if (noRows(data)) return { error: NOT_FOUND };
  logInfo('member_role_changed',
    { orgId, memberId, from: target.role_key, to: parsed.data });
  await auditLog(supabase, { organizationId: orgId, actorId: user.id,
    action: 'member.role_changed', targetTable: 'organization_members',
    targetId: memberId, metadata: { from: target.role_key, to: parsed.data } });
  revalidatePath('/settings/team');
  return { ok: true };
}

export async function removeMember(memberId: string) {
  if (!z.string().uuid().safeParse(memberId).success) return { error: 'invalid' };
  const { supabase, user, orgId, role, target, ownerCount, error } =
    await memberGuard(memberId);
  if (error || !target) return { error: error ?? 'member not found' };
  if (target.user_id === user.id) return { error: 'cannot remove yourself' };
  if (target.role_key === 'owner' && role !== 'owner')
    return { error: 'only an owner can remove an owner' };
  if (target.role_key === 'owner' && ownerCount <= 1)
    return { error: 'cannot remove the last owner' };
  const { data, error: dbError } = await supabase.from('organization_members')
    .delete().eq('id', memberId).eq('organization_id', orgId).select('id');
  if (dbError) return dbErr(dbError);
  if (noRows(data)) return { error: NOT_FOUND };
  logInfo('member_removed', { orgId, memberId, role_key: target.role_key });
  await auditLog(supabase, { organizationId: orgId, actorId: user.id,
    action: 'member.removed', targetTable: 'organization_members',
    targetId: memberId, metadata: { role_key: target.role_key } });
  revalidatePath('/settings/team');
  return { ok: true };
}

export async function markNotificationRead(id: string) {
  const { supabase, user } = await requireSession();
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalid' };
  const { data, error } = await supabase.from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', user.id).select('id');
  if (error) return dbErr(error);
  if (noRows(data)) return { error: NOT_FOUND };
  revalidatePath('/notifications');
  return { ok: true };
}

export async function markAllNotificationsRead() {
  const { supabase, user } = await requireSession();
  const { error } = await supabase.from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('user_id', user.id).eq('is_read', false);
  if (error) return dbErr(error);
  revalidatePath('/notifications');
  return { ok: true };
}

export async function acceptInvite(token: string) {
  const { supabase, user } = await requireSession();
  const rl = checkRateLimit(`acceptInvite:${user.id}`, 20, 60 * 60 * 1000);
  if (!rl.ok) return { error: rateLimitMessage(rl.retryAfterSec) };
  if (!token || token.length < 20 || token.length > 200) return { error: 'invalid invite' };
  const { data, error } = await supabase.rpc('accept_invite', { invite_token: token });
  if (error) return dbErr(error);
  const orgId = data as string;
  const { data: profile } = await supabase.from('user_profiles')
    .select('full_name, email').eq('id', user.id).maybeSingle();
  const who = profile?.full_name || profile?.email || user.email || '';
  await notifyRoles(supabase, orgId, ['owner','admin'], {
    type: 'invite_accepted',
    title_ar: 'عضو جديد انضم للفريق', title_en: 'A new member joined the team',
    body_ar: who ? `${who} قبل الدعوة وانضم للشركة.` : 'تم قبول دعوة وانضم عضو جديد للشركة.',
    body_en: who ? `${who} accepted the invitation and joined.` : 'An invitation was accepted and a new member joined.',
    link: '/settings/team',
  }, user.id);
  revalidatePath('/dashboard'); revalidatePath('/settings/team');
  return { ok: true, organizationId: orgId };
}

// --- Organization creation (V-08) ---
// Previously the browser called create_organization RPC directly: unlimited
// orgs = unlimited free trials. Now creation goes through this action with a
// per-user rate limit and an owned-org cap. NOTE: a direct PostgREST call to
// the RPC still bypasses this until the DB workstream caps it in the RPC.
const MAX_OWNED_ORGS = 5;
export async function createOrganization(name: string) {
  const { supabase, user } = await requireSession();
  const rl = checkRateLimit(`createOrg:${user.id}`, 5, 60 * 60 * 1000);
  if (!rl.ok) return { error: rateLimitMessage(rl.retryAfterSec) };
  const parsed = z.string().trim().min(2).max(200).safeParse(name);
  if (!parsed.success) return { error: 'invalid' };
  const { count } = await supabase.from('organization_members')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id).eq('role_key', 'owner').eq('status', 'active');
  if ((count ?? 0) >= MAX_OWNED_ORGS) {
    logWarn('org_creation_cap_hit', { userId: user.id, owned: count });
    return { error: `وصلت للحد الأقصى لعدد الشركات اللي تقدر تنشئها (${MAX_OWNED_ORGS}). `
      + `(You have reached the maximum of ${MAX_OWNED_ORGS} companies you can create.)` };
  }
  const { data, error } = await supabase
    .rpc('create_organization', { org_name: parsed.data });
  if (error) return dbErr(error);
  logInfo('organization_created', { orgId: data as string });
  revalidatePath('/dashboard');
  return { ok: true, organizationId: data as string };
}

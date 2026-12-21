'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/lib/session';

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

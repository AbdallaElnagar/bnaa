import { requireSession } from '@/lib/session';
export async function orgData() {
  const s = await requireSession();
  const org = s.memberships[0] as any;
  return { ...s, org, orgId: org?.organization_id as string | undefined };
}
export async function memberOptions(supabase: any, orgId: string): Promise<{id:string;name:string}[]> {
  const { data } = await supabase.from('organization_members')
    .select('id, user_id').eq('organization_id', orgId).eq('status', 'active');
  const ids = (data ?? []).map((m: any) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from('user_profiles').select('id, full_name').in('id', ids)
    : { data: [] };
  const nameById = new Map((profiles ?? []).map((p: any) => [p.id, p.full_name]));
  return (data ?? []).map((m: any) => ({ id: m.id, name: nameById.get(m.user_id) || m.user_id.slice(0, 8) }));
}

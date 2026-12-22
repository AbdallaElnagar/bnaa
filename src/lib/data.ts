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
import { sumCents, toCents } from '@/lib/money';
// EGP totals (summary currency); other currencies shown per-record in lists.
export async function financeTotals(supabase: any, orgId: string, projectId?: string) {
  const monthStart = new Date(); monthStart.setDate(1);
  const ms = monthStart.toISOString().slice(0, 10);
  let eq = supabase.from('expenses').select('amount, expense_date')
    .eq('organization_id', orgId).eq('currency', 'EGP').is('deleted_at', null);
  let rq = supabase.from('revenues').select('amount, revenue_date')
    .eq('organization_id', orgId).eq('currency', 'EGP').is('deleted_at', null);
  if (projectId) { eq = eq.eq('project_id', projectId); rq = rq.eq('project_id', projectId); }
  const [{ data: exps }, { data: revs }] = await Promise.all([eq, rq]);
  const e = exps ?? [], r = revs ?? [];
  const totalExpenses = sumCents(e), totalRevenues = sumCents(r);
  const monthExpenses = sumCents(e.filter((x: any) => x.expense_date >= ms));
  const monthRevenues = sumCents(r.filter((x: any) => x.revenue_date >= ms));
  return { totalExpenses, totalRevenues, net: totalRevenues - totalExpenses,
    monthExpenses, monthRevenues, monthNet: monthRevenues - monthExpenses };
}
export async function contractTotals(supabase: any, orgId: string) {
  const [{ data: contracts }, { data: claims }, { data: diffs }] = await Promise.all([
    supabase.from('contracts').select('value').eq('organization_id', orgId).is('deleted_at', null),
    supabase.from('claims').select('net_amount, retention_amount, status')
      .eq('organization_id', orgId).is('deleted_at', null),
    supabase.from('price_differences').select('amount')
      .eq('organization_id', orgId).is('deleted_at', null),
  ]);
  const sum = (rows: any[] | null, key: string) =>
    (rows ?? []).reduce((a: bigint, r: any) => a + toCents(r[key]), BigInt(0));
  return {
    contractCount: contracts?.length ?? 0,
    totalValue: sum(contracts, 'value'),
    claimsNet: sum(claims, 'net_amount'),
    retentionHeld: sum(claims, 'retention_amount'),
    priceDifferences: sum(diffs, 'amount'),
  };
}
import { qtyMilli, lineAmountCents } from '@/lib/decimal';
export async function procurementTotals(supabase: any, orgId: string) {
  const [{ data: pos }, { data: items }] = await Promise.all([
    supabase.from('purchase_orders').select('status, total_amount')
      .eq('organization_id', orgId).is('deleted_at', null),
    supabase.from('inventory_items').select('quantity_on_hand, minimum_quantity, unit_cost')
      .eq('organization_id', orgId).is('deleted_at', null),
  ]);
  const open = (pos ?? []).filter((p: any) => p.status === 'draft' || p.status === 'approved');
  const low = (items ?? []).filter((i: any) =>
    qtyMilli(i.quantity_on_hand) <= qtyMilli(i.minimum_quantity));
  const stockValue = (items ?? []).reduce((a: bigint, i: any) =>
    a + lineAmountCents(qtyMilli(i.quantity_on_hand), toCents(i.unit_cost)), BigInt(0));
  return {
    openPOCount: open.length,
    openPOTotal: open.reduce((a: bigint, p: any) => a + toCents(p.total_amount), BigInt(0)),
    lowStockCount: low.length,
    itemCount: items?.length ?? 0,
    stockValue,
  };
}

export async function peopleTotals(supabase: any, orgId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const count = (table: string) => supabase.from(table)
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', orgId).is('deleted_at', null);
  const [clients, employees, documents, present] = await Promise.all([
    count('clients'), count('employees'), count('documents'),
    supabase.from('attendance').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('attendance_date', today)
      .in('status', ['present','late']).is('deleted_at', null),
  ]);
  return { clientCount: clients.count ?? 0, employeeCount: employees.count ?? 0,
    documentCount: documents.count ?? 0, presentToday: present.count ?? 0 };
}

export async function subscriptionData(supabase: any, orgId: string) {
  const [{ data: plans }, { data: subscription }, { data: payments }] = await Promise.all([
    supabase.from('subscription_plans').select('*').eq('is_active', true).order('sort_order'),
    supabase.from('organization_subscriptions').select('*')
      .eq('organization_id', orgId).maybeSingle(),
    supabase.from('subscription_payments').select('*')
      .eq('organization_id', orgId).order('created_at', { ascending: false }).limit(50),
  ]);
  return { plans: plans ?? [], subscription: subscription ?? null, payments: payments ?? [] };
}

import { requireSession } from '@/lib/session';
import { logWarn } from '@/lib/logger';

// V-20: PostgREST silently caps a single response (default 1000 rows), which
// used to truncate JS-side totals without any sign. fetchAllPages pages with
// range() up to a hard cap and logs if the cap is hit. This is a stopgap:
// SQL aggregation (RPC/views) is still the right long-term fix (DEPLOY §10).
// Queries passed in must have a stable order (order by id) for paging.
export const PAGE_SIZE = 1000;
export const MAX_AGGREGATE_ROWS = 20000;
export async function fetchAllPages(makeQuery: () => any,
  maxRows = MAX_AGGREGATE_ROWS): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; from < maxRows; from += PAGE_SIZE) {
    const { data, error } = await makeQuery()
      .range(from, Math.min(from + PAGE_SIZE, maxRows) - 1);
    if (error || !data?.length) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    if (rows.length >= maxRows)
      logWarn('aggregate_row_cap_hit', { maxRows });
  }
  return rows;
}
export async function orgData() {
  const s = await requireSession();
  const org = s.memberships[0] as any;
  return { ...s, org, orgId: org?.organization_id as string | undefined };
}
export async function memberOptions(supabase: any, orgId: string): Promise<{id:string;name:string}[]> {
  const { data } = await supabase.from('organization_members')
    .select('id, user_id').eq('organization_id', orgId).eq('status', 'active')
    .order('created_at', { ascending: true }).limit(500);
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
  const make = (table: string, dateCol: string) => () => {
    let q = supabase.from(table).select(`id, amount, ${dateCol}`)
      .eq('organization_id', orgId).eq('currency', 'EGP').is('deleted_at', null)
      .order('id', { ascending: true });
    if (projectId) q = q.eq('project_id', projectId);
    return q;
  };
  const [e, r] = await Promise.all([
    fetchAllPages(make('expenses', 'expense_date')),
    fetchAllPages(make('revenues', 'revenue_date')),
  ]);
  const totalExpenses = sumCents(e), totalRevenues = sumCents(r);
  const monthExpenses = sumCents(e.filter((x: any) => x.expense_date >= ms));
  const monthRevenues = sumCents(r.filter((x: any) => x.revenue_date >= ms));
  return { totalExpenses, totalRevenues, net: totalRevenues - totalExpenses,
    monthExpenses, monthRevenues, monthNet: monthRevenues - monthExpenses };
}
export async function contractTotals(supabase: any, orgId: string) {
  const paged = (table: string, cols: string) => fetchAllPages(() =>
    supabase.from(table).select(`id, ${cols}`)
      .eq('organization_id', orgId).is('deleted_at', null)
      .order('id', { ascending: true }));
  const [contracts, claims, diffs] = await Promise.all([
    paged('contracts', 'value'),
    paged('claims', 'net_amount, retention_amount, status'),
    paged('price_differences', 'amount'),
  ]);
  const sum = (rows: any[] | null, key: string) =>
    (rows ?? []).reduce((a: bigint, r: any) => a + toCents(r[key]), BigInt(0));
  return {
    contractCount: contracts.length,
    totalValue: sum(contracts, 'value'),
    claimsNet: sum(claims, 'net_amount'),
    retentionHeld: sum(claims, 'retention_amount'),
    priceDifferences: sum(diffs, 'amount'),
  };
}
import { qtyMilli, lineAmountCents } from '@/lib/decimal';
export async function procurementTotals(supabase: any, orgId: string) {
  const paged = (table: string, cols: string) => fetchAllPages(() =>
    supabase.from(table).select(`id, ${cols}`)
      .eq('organization_id', orgId).is('deleted_at', null)
      .order('id', { ascending: true }));
  const [pos, items] = await Promise.all([
    paged('purchase_orders', 'status, total_amount'),
    paged('inventory_items', 'quantity_on_hand, minimum_quantity, unit_cost'),
  ]);
  const open = pos.filter((p: any) => p.status === 'draft' || p.status === 'approved');
  const low = items.filter((i: any) =>
    qtyMilli(i.quantity_on_hand) <= qtyMilli(i.minimum_quantity));
  const stockValue = items.reduce((a: bigint, i: any) =>
    a + lineAmountCents(qtyMilli(i.quantity_on_hand), toCents(i.unit_cost)), BigInt(0));
  return {
    openPOCount: open.length,
    openPOTotal: open.reduce((a: bigint, p: any) => a + toCents(p.total_amount), BigInt(0)),
    lowStockCount: low.length,
    itemCount: items.length,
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

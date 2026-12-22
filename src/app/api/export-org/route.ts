import { NextResponse } from 'next/server';
import { orgData, fetchAllPages } from '@/lib/data';
import { checkRateLimit } from '@/lib/rate-limit';
import { logInfo, logWarn, genericError } from '@/lib/logger';

export const dynamic = 'force-dynamic';

// V-23: full organization data export (JSON). Owner/admin only, rate-limited,
// org derived from the session (never from the request). Each table is paged
// up to a hard cap; `truncated: true` flags any table that hit the cap so a
// partial export is never mistaken for a complete one. Provider references
// and invite token hashes are excluded. Document *files* are not included —
// only their metadata rows (storage_path) — see DEPLOY.md §10.
const MAX_ROWS_PER_TABLE = 20000;

const TABLES: { table: string; columns: string }[] = [
  { table: 'projects', columns: '*' },
  { table: 'project_phases', columns: '*' },
  { table: 'tasks', columns: '*' },
  { table: 'financial_categories', columns: '*' },
  { table: 'expenses', columns: '*' },
  { table: 'revenues', columns: '*' },
  { table: 'contracts', columns: '*' },
  { table: 'contract_items', columns: '*' },
  { table: 'claims', columns: '*' },
  { table: 'claim_items', columns: '*' },
  { table: 'price_differences', columns: '*' },
  { table: 'suppliers', columns: '*' },
  { table: 'purchase_orders', columns: '*' },
  { table: 'purchase_order_items', columns: '*' },
  { table: 'inventory_items', columns: '*' },
  { table: 'stock_movements', columns: '*' },
  { table: 'clients', columns: '*' },
  { table: 'employees', columns: '*' },
  { table: 'attendance', columns: '*' },
  { table: 'documents', columns: '*' },
  { table: 'organization_members',
    columns: 'id, organization_id, user_id, role_key, status, created_at, updated_at' },
  { table: 'organization_subscriptions', columns: '*' },
  { table: 'subscription_payments',
    columns: 'id, organization_id, plan_key, billing_cycle, amount, currency, status, provider, paid_at, created_at, updated_at' },
];

export async function GET() {
  const { supabase, user, org, orgId } = await orgData();
  if (!orgId) return NextResponse.json({ error: 'no organization' }, { status: 403 });
  const role = (org as any)?.role_key as string | undefined;
  if (role !== 'owner' && role !== 'admin') {
    logWarn('org_export_denied', { orgId, role: role ?? 'none' });
    return NextResponse.json({ error: 'owner/admin only' }, { status: 403 });
  }
  const rl = checkRateLimit(`exportOrg:${orgId}:${user.id}`, 5, 60 * 60 * 1000);
  if (!rl.ok) {
    return NextResponse.json({ error: 'too many requests' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }
  try {
    const { data: organization } = await supabase.from('organizations')
      .select('id, name, slug, status, settings, created_at, updated_at')
      .eq('id', orgId).maybeSingle();
    const tables: Record<string, { rows: any[]; truncated: boolean }> = {};
    for (const { table, columns } of TABLES) {
      const rows = await fetchAllPages(() => supabase.from(table)
        .select(columns).eq('organization_id', orgId)
        .order('id', { ascending: true }), MAX_ROWS_PER_TABLE);
      tables[table] = { rows, truncated: rows.length >= MAX_ROWS_PER_TABLE };
    }
    logInfo('org_export_downloaded', { orgId });
    const body = JSON.stringify({
      exported_at: new Date().toISOString(),
      organization: organization ?? { id: orgId },
      note: 'Document files are not included; documents rows contain metadata/storage_path only.',
      tables,
    });
    return new NextResponse(body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="benaa-org-export.json"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: genericError(err, 'org_export_failed', { orgId }) },
      { status: 500 });
  }
}

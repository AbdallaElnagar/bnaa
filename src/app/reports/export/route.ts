import { NextResponse } from 'next/server';
import { orgData } from '@/lib/data';

function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  // Neutralize spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(request: Request) {
  const { supabase, orgId } = await orgData();
  if (!orgId) return NextResponse.json({ error: 'no organization' }, { status: 403 });
  const type = new URL(request.url).searchParams.get('type');
  const configs: Record<string, { table: string; columns: string[]; order: string }> = {
    expenses: {
      table: 'expenses', order: 'expense_date',
      columns: ['expense_date', 'amount', 'currency', 'vendor', 'payment_method', 'description', 'project_id', 'category_id'],
    },
    revenues: {
      table: 'revenues', order: 'revenue_date',
      columns: ['revenue_date', 'amount', 'currency', 'client_name', 'source', 'payment_method', 'description', 'project_id', 'category_id'],
    },
    projects: {
      table: 'projects', order: 'name',
      columns: ['name', 'code', 'client_name', 'location', 'status', 'start_date', 'end_date', 'budget', 'description'],
    },
  };
  const cfg = type ? configs[type] : undefined;
  if (!cfg) return NextResponse.json({ error: 'invalid type' }, { status: 400 });
  const { data, error } = await supabase.from(cfg.table)
    .select(cfg.columns.join(','))
    .eq('organization_id', orgId).is('deleted_at', null)
    .order(cfg.order, { ascending: type === 'projects' })
    .limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const lines = [cfg.columns.join(',')];
  for (const row of data ?? []) {
    lines.push(cfg.columns.map(c => csvCell((row as any)[c])).join(','));
  }
  // BOM so Excel opens Arabic text correctly.
  return new NextResponse('\uFEFF' + lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="benaa-${type}.csv"`,
    },
  });
}

import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { orgData } from '@/lib/data';
import { formatCents, toCents } from '@/lib/money';
import { qtyMilli } from '@/lib/decimal';
import { dict } from '@/lib/i18n';

export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const today = new Date().toISOString().slice(0, 10);
  const [projectsQ, tasksQ, expensesQ, revenuesQ, claimsQ, inventoryQ, attendanceQ, employeesQ] =
    await Promise.all([
      supabase.from('projects').select('id,name,status,budget')
        .eq('organization_id', orgId).is('deleted_at', null).order('name'),
      supabase.from('tasks').select('id,project_id,status,progress,due_date')
        .eq('organization_id', orgId).is('deleted_at', null),
      supabase.from('expenses').select('amount,expense_date,currency')
        .eq('organization_id', orgId).eq('currency', 'EGP').is('deleted_at', null),
      supabase.from('revenues').select('amount,revenue_date,currency')
        .eq('organization_id', orgId).eq('currency', 'EGP').is('deleted_at', null),
      supabase.from('claims').select('status,gross_amount,net_amount,retention_amount')
        .eq('organization_id', orgId).is('deleted_at', null),
      supabase.from('inventory_items')
        .select('id,name,sku,unit,quantity_on_hand,minimum_quantity,warehouse')
        .eq('organization_id', orgId).is('deleted_at', null).order('name'),
      supabase.from('attendance').select('employee_id,status,check_in,check_out')
        .eq('organization_id', orgId).eq('attendance_date', today).is('deleted_at', null),
      supabase.from('employees').select('id,name,status')
        .eq('organization_id', orgId).is('deleted_at', null),
    ]);
  const projects = projectsQ.data ?? [], tasks = tasksQ.data ?? [];
  const expenses = expensesQ.data ?? [], revenues = revenuesQ.data ?? [];
  const claims = claimsQ.data ?? [], inventory = inventoryQ.data ?? [];
  const attendance = attendanceQ.data ?? [], employees = employeesQ.data ?? [];
  const employeeName = new Map(employees.map((e: any) => [e.id, e.name]));

  const projectRows = projects.map((p: any) => {
    const pt = tasks.filter((x: any) => x.project_id === p.id);
    const done = pt.filter((x: any) => x.status === 'done').length;
    const pct = pt.length
      ? Math.round(pt.reduce((a: number, x: any) => a + (x.progress ?? 0), 0) / pt.length)
      : 0;
    return { ...p, total: pt.length, done, pct };
  });

  // Last 6 calendar months, EGP only (summary currency).
  const months: { key: string; exp: bigint; rev: bigint }[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const sum = (rows: any[], dateKey: string) => rows
      .filter((r: any) => String(r[dateKey]).startsWith(key))
      .reduce((a: bigint, r: any) => a + toCents(r.amount), BigInt(0));
    months.push({ key, exp: sum(expenses, 'expense_date'), rev: sum(revenues, 'revenue_date') });
  }
  const maxMonth = months.reduce((m, x) => {
    const v = x.exp > x.rev ? x.exp : x.rev; return v > m ? v : m;
  }, BigInt(0));
  const barPct = (v: bigint) => maxMonth === BigInt(0)
    ? 0 : Math.max(2, Math.round(Number((v * BigInt(100)) / maxMonth)));

  const taskStatuses = ['todo', 'in_progress', 'done', 'blocked'] as const;
  const claimStatuses = ['draft', 'submitted', 'approved', 'paid'] as const;
  const claimRows = claimStatuses.map(s => {
    const rows = claims.filter((c: any) => c.status === s);
    const sum = (k: string) => rows.reduce((a: bigint, c: any) => a + toCents(c[k]), BigInt(0));
    return { status: s, count: rows.length, gross: sum('gross_amount'),
      net: sum('net_amount'), retention: sum('retention_amount') };
  });
  const lowStock = inventory.filter((i: any) =>
    qtyMilli(i.quantity_on_hand) <= qtyMilli(i.minimum_quantity));
  const attStatuses = ['present', 'late', 'absent', 'leave'] as const;

  const section = 'mb-8 rounded-2xl bg-surface p-5 shadow-sm';
  const h2 = 'mb-4 text-lg font-bold text-navy';
  const empty = <p className="text-sm text-muted">{t.empty}</p>;
  const money = (c: bigint) => `${formatCents(c, locale)} ${t.egp}`;

  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold text-navy">{t.reports}</h1>
      <div className="flex flex-wrap gap-2">
        {([['expenses', t.expenses], ['revenues', t.revenues], ['projects', t.projects]] as const)
          .map(([type, label]) => (
            <a key={type} href={`/reports/export?type=${type}`}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-navy hover:bg-slate-50">
              {t.exportCsv}: {label}
            </a>))}
      </div>
    </div>

    <section className={section}>
      <h2 className={h2}>{t.projectProgress}</h2>
      {!projectRows.length ? empty : <div className="space-y-4">
        {projectRows.map((p: any) => <div key={p.id}>
          <div className="mb-1 flex flex-wrap justify-between gap-2 text-sm">
            <span className="font-semibold text-navy">{p.name}</span>
            <span className="text-muted">
              {(t as any)[p.status] ?? p.status} · {p.done}/{p.total} {t.tasks} · {p.pct}%
            </span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-emerald2" style={{ width: `${p.pct}%` }} />
          </div>
        </div>)}
      </div>}
    </section>

    <section className={section}>
      <h2 className={h2}>{t.financeMonthly}</h2>
      <div className="space-y-4">
        {months.map(m => <div key={m.key}>
          <div className="mb-1 text-sm font-semibold text-navy">{t.month}: {m.key}</div>
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="w-24 shrink-0">{t.revenues}</span>
            <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${barPct(m.rev)}%` }} />
            </div>
            <span className="w-32 shrink-0">{money(m.rev)}</span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted">
            <span className="w-24 shrink-0">{t.expenses}</span>
            <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-red-400" style={{ width: `${barPct(m.exp)}%` }} />
            </div>
            <span className="w-32 shrink-0">{money(m.exp)}</span>
          </div>
          <div className="mt-1 text-xs text-muted">{t.net}: {money(m.rev - m.exp)}</div>
        </div>)}
      </div>
    </section>

    <div className="grid gap-4 lg:grid-cols-2">
      <section className={section}>
        <h2 className={h2}>{t.tasksByStatus}</h2>
        <div className="grid grid-cols-2 gap-3">
          {taskStatuses.map(s => <div key={s} className="rounded-xl bg-slate-50 p-4 text-center">
            <div className="text-2xl font-bold text-navy">
              {tasks.filter((x: any) => x.status === s).length}
            </div>
            <div className="text-sm text-muted">{(t as any)[s]}</div>
          </div>)}
        </div>
      </section>

      <section className={section}>
        <h2 className={h2}>{t.attendanceToday} · {today}</h2>
        <div className="mb-3 grid grid-cols-4 gap-2">
          {attStatuses.map(s => <div key={s} className="rounded-xl bg-slate-50 p-3 text-center">
            <div className="text-xl font-bold text-navy">
              {attendance.filter((a: any) => a.status === s).length}
            </div>
            <div className="text-xs text-muted">{(t as any)[s]}</div>
          </div>)}
        </div>
        {!attendance.length ? empty : <ul className="space-y-1 text-sm text-muted">
          {attendance.map((a: any) => <li key={a.employee_id}>
            {employeeName.get(a.employee_id) ?? a.employee_id.slice(0, 8)}
            {' · '}{(t as any)[a.status] ?? a.status}
            {a.check_in ? ` · ${t.checkIn}: ${String(a.check_in).slice(0, 5)}` : ''}
            {a.check_out ? ` · ${t.checkOut}: ${String(a.check_out).slice(0, 5)}` : ''}
          </li>)}
        </ul>}
      </section>
    </div>

    <section className={section}>
      <h2 className={h2}>{t.claimsSummary}</h2>
      {!claims.length ? empty : <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-muted">
            <th className="p-2 text-start">{t.status}</th>
            <th className="p-2 text-start">{t.claimsCount}</th>
            <th className="p-2 text-start">{t.gross}</th>
            <th className="p-2 text-start">{t.retentionAmount}</th>
            <th className="p-2 text-start">{t.netClaim}</th>
          </tr></thead>
          <tbody>{claimRows.map(r => <tr key={r.status} className="border-t border-slate-100">
            <td className="p-2 font-semibold text-navy">{(t as any)[r.status]}</td>
            <td className="p-2">{r.count}</td>
            <td className="p-2">{money(r.gross)}</td>
            <td className="p-2">{money(r.retention)}</td>
            <td className="p-2">{money(r.net)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>

    <section className={section}>
      <h2 className={h2}>{t.lowStock}</h2>
      {!lowStock.length ? empty : <ul className="space-y-2 text-sm">
        {lowStock.map((i: any) => <li key={i.id}
          className="flex flex-wrap justify-between gap-2 rounded-xl bg-red-50 px-4 py-2">
          <span className="font-semibold text-navy">{i.name}{i.sku ? ` · ${i.sku}` : ''}</span>
          <span className="text-red-700">
            {t.quantityOnHand}: {i.quantity_on_hand} {i.unit}
            {' · '}{t.minimumQuantity}: {i.minimum_quantity}
            {i.warehouse ? ` · ${i.warehouse}` : ''}
          </span>
        </li>)}
      </ul>}
    </section>
  </Shell>;
}

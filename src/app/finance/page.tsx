import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { FinanceForm, CategoryForm, ArchiveFinanceButton } from '@/components/Forms';
import { orgData, financeTotals } from '@/lib/data';
import { formatCents, formatMoney } from '@/lib/money';
import { dict } from '@/lib/i18n';

export default async function Page({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams;
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: projects }, { data: categories }, totals] = await Promise.all([
    supabase.from('projects').select('id,name').eq('organization_id', orgId).is('deleted_at', null).order('name'),
    supabase.from('financial_categories').select('id,name,type').eq('organization_id', orgId).is('deleted_at', null).order('name'),
    financeTotals(supabase, orgId),
  ]);
  let eq = supabase.from('expenses').select('*').eq('organization_id', orgId).is('deleted_at', null)
    .order('expense_date', { ascending: false }).limit(200);
  let rq = supabase.from('revenues').select('*').eq('organization_id', orgId).is('deleted_at', null)
    .order('revenue_date', { ascending: false }).limit(200);
  if (sp.project) { eq = eq.eq('project_id', sp.project); rq = rq.eq('project_id', sp.project); }
  if (sp.category) { eq = eq.eq('category_id', sp.category); rq = rq.eq('category_id', sp.category); }
  if (sp.from) { eq = eq.gte('expense_date', sp.from); rq = rq.gte('revenue_date', sp.from); }
  if (sp.to) { eq = eq.lte('expense_date', sp.to); rq = rq.lte('revenue_date', sp.to); }
  const [{ data: expenses }, { data: revenues }] = await Promise.all([eq, rq]);
  const projectName = new Map((projects ?? []).map((p: any) => [p.id, p.name]));
  const categoryName = new Map((categories ?? []).map((c: any) => [c.id, c.name]));
  const sel = 'rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white';
  const cards = [
    [t.totalExpenses, totals.totalExpenses],
    [t.totalRevenues, totals.totalRevenues],
    [t.net, totals.net],
    [`${t.thisMonth} · ${t.net}`, totals.monthNet],
  ] as const;
  const row = (r: any, kind: 'expense' | 'revenue') => (
    <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
      <div className="min-w-40 flex-1">
        <div className={`font-bold ${kind === 'expense' ? 'text-red-600' : 'text-emerald-600'}`}>
          {kind === 'expense' ? '-' : '+'}{formatMoney(r.amount, locale)} {r.currency === 'EGP' ? t.egp : r.currency}
        </div>
        <div className="text-xs text-muted">
          {r[kind === 'expense' ? 'expense_date' : 'revenue_date']}
          {r.category_id ? ` · ${categoryName.get(r.category_id) ?? ''}` : ''}
          {r.project_id ? ` · ${projectName.get(r.project_id) ?? ''}` : ` · ${t.general}`}
          {` · ${(t as any)[r.payment_method] ?? r.payment_method}`}
          {r.vendor ? ` · ${r.vendor}` : ''}{r.client_name ? ` · ${r.client_name}` : ''}
          {r.source ? ` · ${r.source}` : ''}{r.description ? ` · ${r.description}` : ''}
        </div>
      </div>
      <FinanceForm locale={locale} kind={kind} projects={projects ?? []} categories={categories ?? []} record={r} />
      <ArchiveFinanceButton locale={locale} table={kind === 'expense' ? 'expenses' : 'revenues'} id={r.id} />
    </div>
  );
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold text-navy">{t.finance}</h1>
      <div className="flex flex-wrap gap-2">
        <CategoryForm locale={locale} />
        <FinanceForm locale={locale} kind="expense" projects={projects ?? []} categories={categories ?? []} />
        <FinanceForm locale={locale} kind="revenue" projects={projects ?? []} categories={categories ?? []} />
      </div>
    </div>
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([label, cents]) => (
      <div key={label} className="rounded-2xl bg-surface p-5 shadow-sm">
        <div className="text-2xl font-bold text-navy">{formatCents(cents, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </div>))}</div>
    <form className="mb-6 flex flex-wrap gap-2">
      <select name="project" defaultValue={sp.project ?? ''} className={sel}>
        <option value="">{t.project}: {t.all}</option>
        {(projects ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select name="category" defaultValue={sp.category ?? ''} className={sel}>
        <option value="">{t.category}: {t.all}</option>
        {(categories ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name} ({(t as any)[c.type]})</option>)}
      </select>
      <input name="from" type="date" defaultValue={sp.from ?? ''} className={sel} aria-label={t.fromDate} />
      <input name="to" type="date" defaultValue={sp.to ?? ''} className={sel} aria-label={t.toDate} />
      <button className="rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white">{t.filter}</button>
    </form>
    <h2 className="mb-3 text-lg font-bold text-navy">{t.expenses}</h2>
    {!expenses?.length
      ? <div className="mb-8 rounded-2xl border border-dashed border-slate-300 bg-surface p-8 text-center text-muted">{t.noExpenses}</div>
      : <div className="mb-8 space-y-3">{expenses.map((r: any) => row(r, 'expense'))}</div>}
    <h2 className="mb-3 text-lg font-bold text-navy">{t.revenues}</h2>
    {!revenues?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-8 text-center text-muted">{t.noRevenues}</div>
      : <div className="space-y-3">{revenues.map((r: any) => row(r, 'revenue'))}</div>}
  </Shell>;
}

import Link from 'next/link';
import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { orgData, financeTotals, contractTotals, procurementTotals, peopleTotals, subscriptionData } from '@/lib/data';
import { formatCents } from '@/lib/money';
import { dict } from '@/lib/i18n';
import { ensureTrialEndingNotice } from '@/lib/notify';
export default async function Dashboard() {
  const { locale, supabase, user, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><h1 className="mb-6 text-2xl font-bold text-navy">{t.welcome}</h1><CreateOrg locale={locale} /></Shell>;
  const today = new Date().toISOString().slice(0, 10);
  const [projects, open, overdue] = await Promise.all([
    supabase.from('projects').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).is('deleted_at', null),
    supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).is('deleted_at', null).neq('status', 'done'),
    supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).is('deleted_at', null).neq('status', 'done').lt('due_date', today),
  ]);
  const fin = await financeTotals(supabase, orgId);
  const con = await contractTotals(supabase, orgId);
  const proc = await procurementTotals(supabase, orgId);
  const people = await peopleTotals(supabase, orgId);
  const sub = await subscriptionData(supabase, orgId);
  await ensureTrialEndingNotice(supabase, orgId, user.id, sub.subscription);
  const subPlan = sub.plans.find((p: any) => p.key === sub.subscription?.plan_key);
  const conCards = [
    [t.totalContractValue, con.totalValue],
    [t.totalClaimsNet, con.claimsNet],
    [t.retentionHeld, con.retentionHeld],
    [t.pdTotal, con.priceDifferences],
  ] as const;
  const finCards = [
    [t.totalExpenses, fin.totalExpenses],
    [t.totalRevenues, fin.totalRevenues],
    [t.net, fin.net],
    [`${t.thisMonth} · ${t.net}`, fin.monthNet],
  ] as const;
  const cards = [
    [t.totalProjects, projects.count ?? 0, '/projects'],
    [t.openTasks, open.count ?? 0, '/tasks'],
    [t.overdue, overdue.count ?? 0, '/tasks'],
  ] as const;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-2 text-2xl font-bold text-navy">{t.welcome}</h1>
    <p className="mb-6 text-sm text-muted">{org?.organizations?.name}</p>
    <div className="grid gap-4 sm:grid-cols-3">{cards.map(([label, value, href]) => (
      <Link key={label} href={href} className="rounded-2xl bg-surface p-6 shadow-sm hover:shadow">
        <div className="text-3xl font-bold text-navy">{value}</div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </Link>))}</div>
    <h2 className="mb-3 mt-8 text-lg font-bold text-navy">{t.subscriptionSummary}</h2>
    <Link href="/settings/subscription" className="block rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
      <div className="text-xl font-bold text-navy">
        {sub.subscription
          ? `${subPlan ? (locale === 'ar' ? subPlan.name_ar : subPlan.name_en) : sub.subscription.plan_key} · ${(t as any)[sub.subscription.status] ?? sub.subscription.status}`
          : t.noSubscription}
      </div>
      <div className="mt-1 text-sm text-muted">
        {sub.subscription?.trial_ends_at
          ? `${t.freeTrialMonth} · ${t.trialEnds}: ${String(sub.subscription.trial_ends_at).slice(0, 10)}`
          : t.viewSubscription}
      </div>
    </Link>
    <h2 className="mb-3 mt-8 text-lg font-bold text-navy">{t.procurementSummary}</h2>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Link href="/procurement" className="rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
        <div className="text-xl font-bold text-navy">{proc.openPOCount}</div>
        <div className="mt-1 text-sm text-muted">{t.openPOs}</div></Link>
      <Link href="/procurement" className="rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
        <div className="text-xl font-bold text-navy">{formatCents(proc.openPOTotal, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
        <div className="mt-1 text-sm text-muted">{t.openPOs} · {t.poTotal}</div></Link>
      <Link href="/inventory" className="rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
        <div className="text-xl font-bold text-navy">{proc.lowStockCount}</div>
        <div className="mt-1 text-sm text-muted">{t.lowStock}</div></Link>
      <Link href="/inventory" className="rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
        <div className="text-xl font-bold text-navy">{formatCents(proc.stockValue, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
        <div className="mt-1 text-sm text-muted">{t.stockValue}</div></Link>
    </div>
    <h2 className="mb-3 mt-8 text-lg font-bold text-navy">{t.peopleSummary}</h2>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {([[t.totalClients, people.clientCount, '/clients'],
         [t.totalEmployees, people.employeeCount, '/employees'],
         [t.presentToday, people.presentToday, '/employees'],
         [t.totalDocuments, people.documentCount, '/documents']] as const)
        .map(([label, value, href]) => (
        <Link key={label} href={href} className="rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
          <div className="text-xl font-bold text-navy">{value}</div>
          <div className="mt-1 text-sm text-muted">{label}</div></Link>))}
    </div>
    <h2 className="mb-3 mt-8 text-lg font-bold text-navy">{t.contractsSummary}</h2>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{conCards.map(([label, cents]) => (
      <Link key={label} href="/contracts" className="rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
        <div className="text-xl font-bold text-navy">{formatCents(cents, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </Link>))}</div>
    <h2 className="mb-3 mt-8 text-lg font-bold text-navy">{t.financeSummary}</h2>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{finCards.map(([label, cents]) => (
      <Link key={label} href="/finance" className="rounded-2xl bg-surface p-5 shadow-sm hover:shadow">
        <div className="text-xl font-bold text-navy">{formatCents(cents, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </Link>))}</div>
  </Shell>;
}

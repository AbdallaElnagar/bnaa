import { notFound } from 'next/navigation';
import Shell from '@/components/Shell';
import { requireSession } from '@/lib/session';
import { dict } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';

// Platform Super Admin only. Access is enforced in the database:
// is_platform_admin() + admin_* RPCs raise for anyone not in
// platform_admins; non-admins (and pre-migration databases) get a 404 so
// the page's existence is not advertised.
export default async function AdminPage() {
  const { locale, supabase, memberships } = await requireSession();
  const t = dict[locale];
  const org = memberships[0] as any;

  const { data: isAdmin, error: adminError } =
    await supabase.rpc('is_platform_admin');
  if (adminError || isAdmin !== true) notFound();

  const [{ data: overview }, { data: orgs }, { data: payments }] =
    await Promise.all([
      supabase.rpc('admin_overview'),
      supabase.rpc('admin_organizations'),
      supabase.rpc('admin_payments', { p_limit: 50 }),
    ]);
  const o: any = overview ?? {};
  const orgRows: any[] = Array.isArray(orgs) ? orgs : [];
  const paymentRows: any[] = Array.isArray(payments) ? payments : [];

  const num = (v: any) =>
    new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-GB')
      .format(Number(v ?? 0));
  const fmtDate = (iso: string | null) => iso
    ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB',
        { dateStyle: 'medium' }).format(new Date(iso))
    : '—';
  const statusLabel = (s: string | null) =>
    s ? ((t as any)[s] ?? s) : '—';
  const planLabel = (k: string | null) => {
    if (!k) return '—';
    const names: Record<string, [string, string]> = {
      starter: ['الأساسية', 'Starter'],
      professional: ['الاحترافية', 'Professional'],
      business: ['الأعمال', 'Business'],
    };
    const n = names[k];
    return n ? n[locale === 'ar' ? 0 : 1] : k;
  };
  const breakdown = (obj: any) => Object.entries(obj ?? {})
    .map(([k, v]) => `${statusLabel(k)}: ${num(v)}`).join(' · ') || '—';

  const cards: [string, string][] = [
    [t.adminOrgs, num(o.organizations)],
    [t.adminNewOrgs30, num(o.organizations_last_30d)],
    [t.adminUsers, num(o.users)],
    [t.adminMembers, num(o.active_members)],
    [t.totalProjects, num(o.projects)],
    [t.adminPaidTotal, formatMoney(o.paid_total_egp ?? 0, locale)],
    [t.adminPendingPayments, num(o.pending_payments)],
  ];

  return (
    <Shell locale={locale} orgName={org?.organizations?.name}>
      <h1 className="mb-1 text-2xl font-bold text-navy">{t.adminPanel}</h1>
      <p className="mb-6 text-sm text-muted">{t.adminOnlyNote}</p>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded-2xl bg-surface p-4 shadow-sm">
            <div className="text-sm text-muted">{label}</div>
            <div className="mt-1 text-2xl font-bold text-navy">{value}</div>
          </div>
        ))}
        <div className="rounded-2xl bg-surface p-4 shadow-sm">
          <div className="text-sm text-muted">{t.adminSubsByStatus}</div>
          <div className="mt-1 text-sm font-semibold text-navy">
            {breakdown(o.subscriptions_by_status)}</div>
          <div className="mt-2 text-sm text-muted">{t.adminPaymentsByStatus}</div>
          <div className="mt-1 text-sm font-semibold text-navy">
            {breakdown(o.payments_by_status)}</div>
        </div>
      </div>

      <h2 className="mb-3 text-lg font-bold text-navy">{t.adminOrgTable}</h2>
      {!orgRows.length
        ? <p className="mb-6 rounded-2xl bg-surface p-6 text-muted shadow-sm">
            {t.adminNoOrgs}</p>
        : <div className="mb-6 overflow-x-auto rounded-2xl bg-surface shadow-sm">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-start text-muted">
                  <th className="px-4 py-3 text-start font-semibold">{t.orgName}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.adminPlan}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.adminSubStatus}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.billingCycle}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.adminMembersCount}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.adminProjectsCount}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.trialEnds}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.adminCreatedAt}</th>
                </tr>
              </thead>
              <tbody>
                {orgRows.map((r: any) => (
                  <tr key={r.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-3 font-semibold text-navy">{r.name}</td>
                    <td className="px-4 py-3">{planLabel(r.plan_key)}</td>
                    <td className="px-4 py-3">{statusLabel(r.subscription_status)}</td>
                    <td className="px-4 py-3">
                      {r.billing_cycle ? statusLabel(r.billing_cycle) : '—'}</td>
                    <td className="px-4 py-3">{num(r.members_count)}</td>
                    <td className="px-4 py-3">{num(r.projects_count)}</td>
                    <td className="px-4 py-3">{fmtDate(r.trial_ends_at)}</td>
                    <td className="px-4 py-3">{fmtDate(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}

      <h2 className="mb-3 text-lg font-bold text-navy">{t.adminPaymentsTable}</h2>
      {!paymentRows.length
        ? <p className="rounded-2xl bg-surface p-6 text-muted shadow-sm">
            {t.noPayments}</p>
        : <div className="overflow-x-auto rounded-2xl bg-surface shadow-sm">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-muted">
                  <th className="px-4 py-3 text-start font-semibold">{t.orgName}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.adminPlan}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.amount}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.status}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.billingCycle}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.date}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t.paid}</th>
                </tr>
              </thead>
              <tbody>
                {paymentRows.map((r: any) => (
                  <tr key={r.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-3 font-semibold text-navy">
                      {r.organization_name}</td>
                    <td className="px-4 py-3">{planLabel(r.plan_key)}</td>
                    <td className="px-4 py-3">
                      {formatMoney(r.amount, locale)} {r.currency}</td>
                    <td className="px-4 py-3">{statusLabel(r.payment_status)}</td>
                    <td className="px-4 py-3">
                      {r.billing_cycle ? statusLabel(r.billing_cycle) : '—'}</td>
                    <td className="px-4 py-3">{fmtDate(r.created_at)}</td>
                    <td className="px-4 py-3">{fmtDate(r.paid_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
    </Shell>
  );
}

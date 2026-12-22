import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { ChoosePlanForm } from '@/components/Forms';
import { orgData, subscriptionData } from '@/lib/data';
import { formatMoney } from '@/lib/money';
import { dict } from '@/lib/i18n';
import { paymobConfigured } from '@/lib/paymob';
import { cancelSubscription } from '@/lib/actions';

export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const role = (org as any)?.role_key as string | undefined;
  const canManage = role === 'owner' || role === 'admin';
  const { plans, subscription, payments } = await subscriptionData(supabase, orgId);
  // Current usage vs plan limits (members + pending invites, projects, storage).
  const nowIso = new Date().toISOString();
  const [membersQ, invitesQ, projectsQ, docsQ] = await Promise.all([
    supabase.from('organization_members').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('status', 'active'),
    supabase.from('organization_invites').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('status', 'pending').gt('expires_at', nowIso),
    supabase.from('projects').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).is('deleted_at', null).neq('status', 'archived'),
    supabase.from('documents').select('file_size')
      .eq('organization_id', orgId).is('deleted_at', null),
  ]);
  const usage = {
    users: (membersQ.count ?? 0) + (invitesQ.count ?? 0),
    projects: projectsQ.count ?? 0,
    storageMb: Math.round(((docsQ.data ?? [])
      .reduce((a: number, d: any) => a + (Number(d.file_size) || 0), 0) / 1048576) * 10) / 10,
  };
  const currentLimits = plans.find((x: any) => x.key === subscription?.plan_key)?.limits ?? {};
  const planName = (key?: string) => {
    const p = plans.find((x: any) => x.key === key);
    return p ? (locale === 'ar' ? p.name_ar : p.name_en) : (key ?? '—');
  };
  const statusLabel = (s?: string) => (t as any)[s ?? ''] ?? s ?? '—';
  const fmtDate = (v?: string | null) => v ? String(v).slice(0, 10) : '—';
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-2 text-2xl font-bold text-navy">{t.subscription}</h1>
    <p className="mb-2 text-sm text-muted">{t.placeholderPrices}</p>
    <p className="mb-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{t.freeTrialMonth} — {t.freeTrialMonthHint}</p>
    {paymobConfigured()
      ? <p className="mb-6 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{t.paymobConnected}</p>
      : <p className="mb-6 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{t.gatewayNotConnected}</p>}

    <div className="mb-8 rounded-2xl bg-surface p-5 shadow-sm">
      <div className="text-sm text-muted">{t.currentPlan}</div>
      {subscription ? <>
        <div className="mt-1 text-2xl font-bold text-navy">
          {planName(subscription.plan_key)}
          <span className="ms-3 rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-navy">
            {statusLabel(subscription.status)}
          </span>
        </div>
        <div className="mt-2 text-sm text-muted">
          {t.billingCycle}: {(t as any)[subscription.billing_cycle] ?? subscription.billing_cycle}
          {subscription.trial_ends_at ? ` · ${t.trialEnds}: ${fmtDate(subscription.trial_ends_at)}` : ''}
          {subscription.current_period_end ? ` · ${t.periodEnds}: ${fmtDate(subscription.current_period_end)}` : ''}
        </div>
      </> : <p className="mt-1 text-muted">{t.noSubscription}</p>}
      <div className="mt-3 text-sm text-muted">
        <span className="font-semibold text-navy">{t.currentUsage}:</span>{' '}
        {usage.users}{currentLimits.users != null ? ` / ${currentLimits.users}` : ''} {t.limitUsers}
        {' · '}{usage.projects}{currentLimits.projects != null ? ` / ${currentLimits.projects}` : ''} {t.limitProjects}
        {' · '}{usage.storageMb}{currentLimits.storage_mb != null ? ` / ${currentLimits.storage_mb}` : ''} {t.limitStorage}
      </div>
      {!canManage && <p className="mt-2 text-sm text-muted">{t.ownerAdminOnly}</p>}
      {canManage && subscription && subscription.status !== 'cancelled' && (
        <form action={async () => { await cancelSubscription(); }} className="mt-2"><button className="rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-700">{locale === 'ar' ? 'إلغاء الاشتراك' : 'Cancel subscription'}</button></form>)}
    </div>

    <div className="mb-8 grid gap-4 md:grid-cols-3">
      {plans.map((p: any) => {
        const limits = p.limits ?? {};
        const isCurrent = subscription?.plan_key === p.key;
        return <div key={p.key} className={`rounded-2xl bg-surface p-5 shadow-sm ${isCurrent ? 'ring-2 ring-brand' : ''}`}>
          <div className="text-lg font-bold text-navy">{locale === 'ar' ? p.name_ar : p.name_en}</div>
          <div className="mt-3 text-sm text-muted">
            <div className="font-semibold text-navy">{t.planLimits}</div>
            {limits.users != null && <div>{limits.users} {t.limitUsers}</div>}
            {limits.projects != null && <div>{limits.projects} {t.limitProjects}</div>}
            {limits.storage_mb != null && <div>{limits.storage_mb} {t.limitStorage}</div>}
          </div>
          <ChoosePlanForm locale={locale} planKey={p.key} disabled={!canManage}
            priceMonthly={p.price_monthly} priceAnnual={p.price_annual} />
        </div>;
      })}
    </div>

    <h2 className="mb-3 text-lg font-bold text-navy">{t.paymentHistory}</h2>
    {!payments.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-8 text-center text-muted">{t.noPayments}</div>
      : <div className="space-y-3">{payments.map((pay: any) => (
        <div key={pay.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <div className="min-w-40 flex-1">
            <div className="font-bold text-navy">
              {formatMoney(pay.amount, locale)} {pay.currency === 'EGP' ? t.egp : pay.currency}
              <span className="ms-2 text-sm font-semibold text-muted">
                {pay.status === 'pending' ? t.paymentPending : statusLabel(pay.status)}
              </span>
            </div>
            <div className="text-xs text-muted">
              {planName(pay.plan_key)}
              {pay.billing_cycle ? ` · ${(t as any)[pay.billing_cycle] ?? pay.billing_cycle}` : ''}
              {` · ${fmtDate(pay.created_at)}`}
              {pay.provider ? ` · ${pay.provider}` : ''}
              {pay.provider_ref ? ` · ${pay.provider_ref}` : ''}
            </div>
          </div>
        </div>))}</div>}
  </Shell>;
}

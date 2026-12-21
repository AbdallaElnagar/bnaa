import Link from 'next/link';
import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { ContractForm, ArchiveContractButton } from '@/components/Forms';
import { orgData, contractTotals } from '@/lib/data';
import { formatCents, formatMoney } from '@/lib/money';
import { dict } from '@/lib/i18n';

export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: contracts }, { data: projects }, totals] = await Promise.all([
    supabase.from('contracts').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('created_at', { ascending: false }),
    supabase.from('projects').select('id,name').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    contractTotals(supabase, orgId),
  ]);
  const projectName = new Map((projects ?? []).map((p: any) => [p.id, p.name]));
  const cards = [
    [t.totalContractValue, totals.totalValue],
    [t.totalClaimsNet, totals.claimsNet],
    [t.retentionHeld, totals.retentionHeld],
    [t.pdTotal, totals.priceDifferences],
  ] as const;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold text-navy">{t.contracts}</h1>
      <ContractForm locale={locale} projects={projects ?? []} />
    </div>
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([label, cents]) => (
      <div key={label} className="rounded-2xl bg-surface p-5 shadow-sm">
        <div className="text-2xl font-bold text-navy">{formatCents(cents, locale)} <span className="text-sm text-muted">{t.egp}</span></div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </div>))}</div>
    {!contracts?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noContracts}</div>
      : <div className="space-y-3">{contracts.map((c: any) => (
        <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <div className="min-w-48 flex-1">
            <Link href={`/contracts/${c.id}`} className="font-bold text-navy hover:text-brand">{c.title}</Link>
            <div className="text-xs text-muted">
              {(t as any)[c.status] ?? c.status}
              {c.contract_number ? ` · ${t.contractNumber}: ${c.contract_number}` : ''}
              {c.client_name ? ` · ${c.client_name}` : ''}
              {c.project_id ? ` · ${projectName.get(c.project_id) ?? ''}` : ''}
              {` · ${t.retention} ${c.retention_percent}% · ${t.advance} ${c.advance_percent}%`}
            </div>
          </div>
          <div className="font-bold text-navy">{formatMoney(c.value, locale)} {t.egp}</div>
          <ContractForm locale={locale} projects={projects ?? []} contract={c} />
          <ArchiveContractButton locale={locale} table="contracts" id={c.id} />
        </div>))}</div>}
  </Shell>;
}

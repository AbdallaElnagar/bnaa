import Link from 'next/link';
import { notFound } from 'next/navigation';
import Shell from '@/components/Shell';
import { ContractItemForm, ClaimForm, ClaimStatusSelect,
  PriceDifferenceForm, ArchiveContractButton } from '@/components/Forms';
import { orgData } from '@/lib/data';
import { formatCents, formatMoney, toCents } from '@/lib/money';
import { qtyMilli, milliToString } from '@/lib/decimal';
import { dict } from '@/lib/i18n';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) notFound();
  const { data: contract } = await supabase.from('contracts').select('*')
    .eq('id', id).eq('organization_id', orgId).is('deleted_at', null).single();
  if (!contract) notFound();
  const [{ data: items }, { data: claims }, { data: diffs }] = await Promise.all([
    supabase.from('contract_items').select('*').eq('contract_id', id)
      .is('deleted_at', null).order('sort_order').order('created_at'),
    supabase.from('claims').select('*').eq('contract_id', id)
      .is('deleted_at', null).order('claim_number'),
    supabase.from('price_differences').select('*').eq('contract_id', id)
      .is('deleted_at', null).order('created_at', { ascending: false }),
  ]);
  const claimIds = (claims ?? []).map((c: any) => c.id);
  const { data: claimItems } = claimIds.length
    ? await supabase.from('claim_items').select('*').in('claim_id', claimIds).is('deleted_at', null)
    : { data: [] as any[] };
  const itemName = new Map((items ?? []).map((i: any) => [i.id, i]));
  const previous: Record<string, string> = {};
  for (const ci of claimItems ?? []) {
    const prev = qtyMilli(previous[ci.contract_item_id] ?? '0') + qtyMilli(ci.quantity_current);
    previous[ci.contract_item_id] = milliToString(prev);
  }
  const itemsTotal = (items ?? []).reduce((a: bigint, i: any) => a + toCents(i.amount), BigInt(0));
  const pdTotal = (diffs ?? []).reduce((a: bigint, d: any) => a + toCents(d.amount), BigInt(0));
  const nextNumber = (claims?.length ? Math.max(...claims.map((c: any) => c.claim_number)) : 0) + 1;
  const money = (v: any) => `${formatMoney(v, locale)} ${t.egp}`;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <Link href="/contracts" className="text-sm text-brand">← {t.backToContracts}</Link>
    <h1 className="mb-2 mt-2 text-2xl font-bold text-navy">{contract.title}</h1>
    <div className="mb-6 flex flex-wrap gap-4 text-sm text-muted">
      <span>{t.status}: {(t as any)[contract.status] ?? contract.status}</span>
      {contract.contract_number && <span>{t.contractNumber}: {contract.contract_number}</span>}
      {contract.client_name && <span>{t.client}: {contract.client_name}</span>}
      <span>{t.contractValue}: {money(contract.value)}</span>
      <span>{t.retention}: {contract.retention_percent}%</span>
      <span>{t.advance}: {contract.advance_percent}%</span>
      {contract.start_date && <span>{t.startDate}: {contract.start_date}</span>}
      {contract.end_date && <span>{t.endDate}: {contract.end_date}</span>}
    </div>

    <div className="mb-4 flex items-center justify-between">
      <h2 className="text-lg font-bold text-navy">{t.claims}</h2>
      {!!items?.length && <ClaimForm locale={locale} contract={contract} items={items}
        previous={previous} nextNumber={nextNumber} />}
    </div>
    {!claims?.length
      ? <p className="mb-8 text-sm text-muted">{t.noClaims}</p>
      : <div className="mb-8 space-y-3">{claims.map((cl: any) => {
        const lines = (claimItems ?? []).filter((ci: any) => ci.claim_id === cl.id);
        const claimDiffs = (diffs ?? []).filter((d: any) => d.claim_id === cl.id);
        return (
        <div key={cl.id} className="rounded-2xl bg-surface p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <details className="group min-w-48 flex-1">
              <summary className="cursor-pointer list-none font-bold text-navy [&::-webkit-details-marker]:hidden">
                <span className="me-2 inline-block transition-transform group-open:rotate-90">◀</span>
                {t.claimNumber} ({cl.claim_number})
                <span className="ms-2 text-xs font-normal text-muted">
                  {cl.period_start ?? ''}{cl.period_end ? ` → ${cl.period_end}` : ''}
                </span>
                <span className="ms-2 text-xs font-normal text-brand">
                  {locale === 'ar' ? 'اضغط لعرض بنود المستخلص' : 'Click to show claim items'}
                </span>
              </summary>
              <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                {!lines.length
                  ? <p className="text-xs text-muted">{locale === 'ar' ? 'لا توجد بنود مفصلة لهذا المستخلص بعد.' : 'No detailed items for this claim yet.'}</p>
                  : lines.map((ci: any) => { const it = itemName.get(ci.contract_item_id); return (
                    <div key={ci.id} className="flex flex-wrap justify-between gap-2 text-xs text-muted">
                      <span className="min-w-48 flex-1 text-navy">{it?.item_code ? `${it.item_code} · ` : ''}{it?.description ?? ''}</span>
                      <span>{t.qtyCurrent}: {ci.quantity_current} {it?.unit ?? ''}</span>
                      <span>{t.qtyCumulative}: {ci.quantity_cumulative}</span>
                      <span>{t.unitPrice}: {money(it?.unit_price ?? ci.unit_price ?? 0)}</span>
                      <span className="font-bold text-navy">{money(ci.amount)}</span>
                    </div>); })}
                {!!claimDiffs.length && <div className="space-y-2 border-t border-slate-100 pt-3">
                  <div className="text-xs font-bold text-navy">{t.priceDifferences}</div>
                  {claimDiffs.map((d: any) => (
                    <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <span className="min-w-48 flex-1 text-navy">{d.item_description} · {d.element_name} {d.weight_percent}%</span>
                      <span>{t.quantity}: {d.quantity} × {t.unitPrice}: {money(d.unit_price)} × {d.weight_percent}% × ({d.current_index} ÷ {d.base_index} − 1)</span>
                      <span className={`font-bold ${toCents(d.amount) < BigInt(0) ? 'text-red-600' : 'text-emerald-600'}`}>{money(d.amount)}</span>
                      <ArchiveContractButton locale={locale} table="price_differences" id={d.id} contractId={id} />
                    </div>))}
                </div>}
                <div className="grid gap-1 border-t border-slate-100 pt-3 text-sm sm:grid-cols-2">
                  <span>{t.gross}: <b>{money(cl.gross_amount)}</b></span>
                  <span>{t.retentionAmount}: <b>-{money(cl.retention_amount)}</b></span>
                  <span>{t.advanceRecovery}: <b>-{money(cl.advance_recovery)}</b></span>
                  <span>{t.deductions}: <b>-{money(cl.deductions)}</b></span>
                  <span>{t.pdTotal}: <b>+{money(cl.price_differences_total)}</b></span>
                  <span className="text-navy">{t.netClaim}: <b>{money(cl.net_amount)}</b></span>
                </div>
              </div>
            </details>
            <div className="font-bold text-navy">{t.netClaim}: {money(cl.net_amount)}</div>
            <ClaimStatusSelect locale={locale} id={cl.id} status={cl.status} contractId={id} />
            <ArchiveContractButton locale={locale} table="claims" id={cl.id} contractId={id} />
          </div>
        </div>); })}</div>}

    <div className="mb-4 flex items-center justify-between">
      <h2 className="text-lg font-bold text-navy">{t.contractItems}</h2>
      <ContractItemForm locale={locale} contractId={id} />
    </div>
    {!items?.length
      ? <p className="mb-8 text-sm text-muted">{t.noItems}</p>
      : <div className="mb-8 space-y-3">
          {items.map((it: any) => (
            <div key={it.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
              <div className="min-w-48 flex-1">
                <div className="font-bold text-navy">{it.item_code ? `${it.item_code} · ` : ''}{it.description}</div>
                <div className="text-xs text-muted">
                  {t.quantity}: {it.quantity} {it.unit} · {t.unitPrice}: {money(it.unit_price)}
                  {previous[it.id] ? ` · ${t.qtyCumulative}: ${previous[it.id]}` : ''}
                </div>
              </div>
              <div className="font-bold text-navy">{money(it.amount)}</div>
              <ContractItemForm locale={locale} contractId={id} item={it} />
              <ArchiveContractButton locale={locale} table="contract_items" id={it.id} contractId={id} />
            </div>))}
          <div className="flex justify-between rounded-2xl bg-slate-50 p-4 font-bold text-navy">
            <span>{t.itemsTotal}</span><span>{formatCents(itemsTotal, locale)} {t.egp}</span>
          </div>
        </div>}

    <div className="mb-4 flex items-center justify-between">
      <h2 className="text-lg font-bold text-navy">{t.priceDifferences}</h2>
      <PriceDifferenceForm locale={locale} contractId={id} claims={claims ?? []} />
    </div>
    <p className="mb-4 text-xs text-muted">{t.pdFormula}</p>
    {!diffs?.length
      ? <p className="text-sm text-muted">{t.noPriceDifferences}</p>
      : <div className="space-y-3">
          {diffs.map((d: any) => (
            <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
              <div className="min-w-48 flex-1">
                <div className="font-bold text-navy">{d.item_description} · {d.element_name} {d.weight_percent}%</div>
                <div className="text-xs text-muted">
                  {t.quantity}: {d.quantity} × {t.unitPrice}: {money(d.unit_price)}
                  {` × ${d.weight_percent}% × (${d.current_index} ÷ ${d.base_index} − 1)`}
                  {d.base_month ? ` · ${t.baseMonth}: ${d.base_month}` : ''}
                  {d.accounting_month ? ` · ${t.accountingMonth}: ${d.accounting_month}` : ''}
                </div>
              </div>
              <div className={`font-bold ${toCents(d.amount) < BigInt(0) ? 'text-red-600' : 'text-emerald-600'}`}>
                {money(d.amount)}</div>
              <ArchiveContractButton locale={locale} table="price_differences" id={d.id} contractId={id} />
            </div>))}
          <div className="flex justify-between rounded-2xl bg-slate-50 p-4 font-bold text-navy">
            <span>{t.pdTotal}</span><span>{formatCents(pdTotal, locale)} {t.egp}</span>
          </div>
        </div>}
  </Shell>;
}

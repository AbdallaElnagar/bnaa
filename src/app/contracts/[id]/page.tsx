import Link from 'next/link';
import { Fragment } from 'react';
import { notFound } from 'next/navigation';
import Shell from '@/components/Shell';
import { ContractItemForm, ClaimForm, ClaimStatusSelect, ArchiveClaimButton,
  RestoreClaimButton, DeleteArchivedClaimButton, PriceDifferenceForm, ArchiveContractButton } from '@/components/Forms';
import { isClaimEditable } from '@/lib/claims';
import { orgData } from '@/lib/data';
import { ClaimImport } from '@/components/ClaimImport';
import { PriceDifferenceWizard } from '@/components/PriceDifferenceWizard';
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
  const [{ data: items }, { data: claims }, { data: archivedClaims }, { data: diffs }] = await Promise.all([
    supabase.from('contract_items').select('*').eq('contract_id', id)
      .is('deleted_at', null).order('sort_order').order('created_at'),
    supabase.from('claims').select('*').eq('contract_id', id)
      .is('deleted_at', null).order('claim_number'),
    supabase.from('claims').select('*').eq('contract_id', id)
      .not('deleted_at', 'is', null).order('claim_number'),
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
  const previousExcluding = (claimId: string) => {
    const out: Record<string, string> = {};
    for (const ci of claimItems ?? []) {
      if (ci.claim_id === claimId) continue;
      out[ci.contract_item_id] = milliToString(
        qtyMilli(out[ci.contract_item_id] ?? '0') + qtyMilli(ci.quantity_current));
    }
    return out;
  };
  const itemsTotal = (items ?? []).reduce((a: bigint, i: any) => a + toCents(i.amount), BigInt(0));
  const archivedClaimIds = new Set((archivedClaims ?? []).map((c: any) => c.id));
  const activeDiffs = (diffs ?? []).filter((d: any) => !d.claim_id || !archivedClaimIds.has(d.claim_id));
  const pdTotal = activeDiffs.reduce((a: bigint, d: any) => a + toCents(d.amount), BigInt(0));
  const nextNumber = (claims?.length ? Math.max(...claims.map((c: any) => c.claim_number)) : 0) + 1;
  const money = (v: any) => `${formatMoney(v, locale)} ${t.egp}`;
  const sectionOf = (desc: string) => { const m = /^\[(.+?)\]\s*/.exec(desc ?? ''); return m ? m[1] : ''; };
  const cleanDesc = (desc: string) => (desc ?? '').replace(/^\[.+?\]\s*/, '');
  const th = 'sticky top-0 z-10 whitespace-nowrap bg-navy px-3 py-2 text-start text-xs font-bold text-white';
  const td = 'whitespace-nowrap px-3 py-2 text-xs text-muted';
  const tdNum = td + ' text-start tabular-nums';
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
      {!!items?.length && <div className="flex flex-wrap gap-2">
        <ClaimImport locale={locale} contract={contract} items={items}
          previous={previous} nextNumber={nextNumber} />
        <ClaimForm locale={locale} contract={contract} items={items}
          previous={previous} nextNumber={nextNumber} />
      </div>}
    </div>
    {!claims?.length
      ? <p className="mb-8 text-sm text-muted">{t.noClaims}</p>
      : <div className="mb-8 space-y-3">{claims.map((cl: any) => {
        const lines = (claimItems ?? []).filter((ci: any) => ci.claim_id === cl.id)
          .sort((a: any, b: any) => String(itemName.get(a.contract_item_id)?.item_code ?? '')
            .localeCompare(String(itemName.get(b.contract_item_id)?.item_code ?? ''), undefined, { numeric: true }));
        const claimDiffs = (diffs ?? []).filter((d: any) => d.claim_id === cl.id);
        const linesTotal = lines.reduce((a: bigint, ci: any) => a + toCents(ci.amount), BigInt(0));
        const diffsTotal = claimDiffs.reduce((a: bigint, d: any) => a + toCents(d.amount), BigInt(0));
        let lastSection = '__none__';
        return (
        <div key={cl.id} className="rounded-2xl bg-surface p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-navy">
                {t.claimNumber} ({cl.claim_number})
                <span className="ms-2 text-xs font-normal text-muted">
                  {cl.period_start ?? ''}{cl.period_end ? ` → ${cl.period_end}` : ''}
                </span>
              </span>
              <span className="ms-auto font-bold text-navy">{t.netClaim}: {money(cl.net_amount)}</span>
            </div>
          <div className="mt-3 grid gap-1 border-t border-slate-100 pt-3 text-sm sm:grid-cols-2">
            <span>{t.gross}: <b>{money(cl.gross_amount)}</b></span>
            <span>{t.retentionAmount}: <b>-{money(cl.retention_amount)}</b></span>
            <span>{t.advanceRecovery}: <b>-{money(cl.advance_recovery)}</b></span>
            <span>{t.deductions}: <b>-{money(cl.deductions)}</b></span>
            <span>{t.pdTotal}: <b>+{money(cl.price_differences_total)}</b></span>
            <span className="text-navy">{t.netClaim}: <b>{money(cl.net_amount)}</b></span>
          </div>
          <details className="group mt-3">
            <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-lg bg-brand/10 px-3 py-1.5 text-xs font-bold text-brand [&::-webkit-details-marker]:hidden">
              <span className="inline-block transition-transform group-open:-rotate-90">◀</span>
              <span className="group-open:hidden">{locale === 'ar' ? 'اضغط لعرض بنود المستخلص' : 'Click to show claim items'}</span>
              <span className="hidden group-open:inline">{locale === 'ar' ? 'اضغط لإخفاء بنود المستخلص' : 'Click to hide claim items'}</span>
            </summary>
            <div className="mt-3 space-y-4 border-t border-slate-100 pt-3">
              {!lines.length
                ? <p className="text-xs text-muted">{locale === 'ar' ? 'لا توجد بنود مفصلة لهذا المستخلص بعد.' : 'No detailed items for this claim yet.'}</p>
                : <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[820px] border-collapse">
                    <thead><tr>
                      <th className={th}>{locale === 'ar' ? 'كود البند' : 'Item code'}</th>
                      <th className={th}>{t.itemDescription}</th>
                      <th className={th}>{t.unit}</th>
                      <th className={th}>{t.qtyCurrent}</th>
                      <th className={th}>{t.qtyCumulative}</th>
                      <th className={th}>{t.unitPrice}</th>
                      <th className={th}>{locale === 'ar' ? 'القيمة' : 'Value'}</th>
                    </tr></thead>
                    <tbody>
                      {lines.map((ci: any) => { const it = itemName.get(ci.contract_item_id);
                        const sec = sectionOf(it?.description ?? '');
                        const showSec = sec && sec !== lastSection; lastSection = sec;
                        return <Fragment key={ci.id}>
                          {showSec && <tr key={`sec-${ci.id}`} className="bg-slate-100">
                            <td colSpan={7} className="px-3 py-2 text-xs font-bold text-navy">{sec}</td></tr>}
                          <tr key={ci.id} className="border-t border-slate-100 odd:bg-slate-50/60">
                            <td className={td + ' font-bold text-navy'}>{it?.item_code ?? '—'}</td>
                            <td className="min-w-64 px-3 py-2 text-xs text-navy">{cleanDesc(it?.description ?? '')}</td>
                            <td className={td}>{it?.unit ?? ''}</td>
                            <td className={tdNum}>{ci.quantity_current}</td>
                            <td className={tdNum}>{ci.quantity_cumulative}</td>
                            <td className={tdNum}>{money(it?.unit_price ?? ci.unit_price ?? 0)}</td>
                            <td className={tdNum + ' font-bold text-navy'}>{money(ci.amount)}</td>
                          </tr></Fragment>; })}
                    </tbody>
                    <tfoot><tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-navy">
                      <td colSpan={6} className="px-3 py-2 text-xs">{locale === 'ar' ? 'إجمالي بنود المستخلص' : 'Claim items total'}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">{formatCents(linesTotal, locale)} {t.egp}</td>
                    </tr></tfoot>
                  </table>
                </div>}
              {!!claimDiffs.length && <div>
                <div className="mb-2 text-sm font-bold text-navy">{t.priceDifferences}</div>
                <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[900px] border-collapse">
                    <thead><tr>
                      <th className={th}>{t.itemDescription}</th>
                      <th className={th}>{t.element}</th>
                      <th className={th}>{t.quantity}</th>
                      <th className={th}>{t.unitPrice}</th>
                      <th className={th}>{t.weight}</th>
                      <th className={th}>{t.baseIndex}</th>
                      <th className={th}>{t.currentIndex}</th>
                      <th className={th}>{t.pdAmount}</th>
                      <th className={th}></th>
                    </tr></thead>
                    <tbody>
                      {claimDiffs.map((d: any) => (
                        <tr key={d.id} className="border-t border-slate-100 odd:bg-slate-50/60">
                          <td className="min-w-56 px-3 py-2 text-xs text-navy">{d.item_description}</td>
                          <td className={td}>{d.element_name}</td>
                          <td className={tdNum}>{d.quantity}</td>
                          <td className={tdNum}>{money(d.unit_price)}</td>
                          <td className={tdNum}>{d.weight_percent}%</td>
                          <td className={tdNum}>{d.base_index}</td>
                          <td className={tdNum}>{d.current_index}</td>
                          <td className={tdNum + ` font-bold ${toCents(d.amount) < BigInt(0) ? 'text-red-600' : 'text-emerald-600'}`}>{money(d.amount)}</td>
                          <td className={td}><ArchiveContractButton locale={locale} table="price_differences" id={d.id} contractId={id} /></td>
                        </tr>))}
                    </tbody>
                    <tfoot><tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-navy">
                      <td colSpan={7} className="px-3 py-2 text-xs">{t.pdTotal}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">{formatCents(diffsTotal, locale)} {t.egp}</td>
                      <td></td>
                    </tr></tfoot>
                  </table>
                </div>
              </div>}
            </div>
          </details>
          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
            <ClaimStatusSelect locale={locale} id={cl.id} status={cl.status} contractId={id} />
            {isClaimEditable(cl.status)
              ? <ClaimForm locale={locale} contract={contract} items={items ?? []}
                  previous={previousExcluding(cl.id)} nextNumber={cl.claim_number}
                  claim={cl} claimLines={lines} />
              : <span className="max-w-72 text-xs text-muted">{locale === 'ar'
                  ? (cl.status === 'submitted'
                    ? 'التعديل مقفول وهو مقدم؛ ارفضه ليرجع مسودة وبعدين عدّل.'
                    : 'المعتمد/المدفوع متجمد ومش قابل للتعديل.')
                  : (cl.status === 'submitted'
                    ? 'Editing is locked while submitted; reject it back to draft to edit.'
                    : 'Approved/paid claims are frozen and cannot be edited.')}</span>}
            <ArchiveClaimButton locale={locale} id={cl.id} contractId={id}
              claimNumber={cl.claim_number} />
          </div>
        </div>); })}</div>}

    {!!archivedClaims?.length && <div className="mb-8">
      <h2 className="mb-3 text-lg font-bold text-navy">
        {locale === 'ar' ? 'المستخلصات المؤرشفة' : 'Archived claims'}</h2>
      <p className="mb-3 text-xs text-muted">{locale === 'ar'
        ? 'المؤرشف مش بيتحسب في الإجماليات، وتقدر تسترجعه في أي وقت، أو تحذفه نهائيًا (حذف لا يتراجع، للمالك/المدير فقط).'
        : 'Archived claims are excluded from totals and can be restored anytime, or permanently deleted (owner/admin only, cannot be undone).'}</p>
      <div className="space-y-3 opacity-80">{archivedClaims.map((cl: any) => (
        <div key={cl.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <span className="font-bold text-navy">{t.claimNumber} ({cl.claim_number})</span>
          <span className="text-sm text-muted">{(t as any)[cl.status] ?? cl.status}
            {cl.period_end ? ` · ${cl.period_end}` : ''}</span>
          <span className="ms-auto font-bold text-navy">{t.netClaim}: {money(cl.net_amount)}</span>
          <RestoreClaimButton locale={locale} id={cl.id} contractId={id} />
          <DeleteArchivedClaimButton locale={locale} id={cl.id} contractId={id}
            claimNumber={cl.claim_number} />
        </div>))}</div>
    </div>}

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
      <div className="flex flex-wrap gap-2">
        <PriceDifferenceWizard locale={locale} contract={contract} items={items ?? []}
          previous={previous}
          claims={(claims ?? []).map((cl: any) => ({
            id: cl.id, claim_number: cl.claim_number, status: cl.status,
            existingDiffs: (diffs ?? []).filter((d: any) => d.claim_id === cl.id).length,
            lines: (claimItems ?? []).filter((ci: any) => ci.claim_id === cl.id)
              .map((ci: any) => { const it = itemName.get(ci.contract_item_id); return {
                code: it?.item_code ?? '', description: cleanDesc(it?.description ?? ''),
                quantity: String(ci.quantity_current),
                unitPrice: String(it?.unit_price ?? ci.unit_price ?? 0) }; })
              .filter((l: any) => l.code),
          }))} />
        <PriceDifferenceForm locale={locale} contractId={id} claims={claims ?? []} />
      </div>
    </div>
    <p className="mb-4 text-xs text-muted">{t.pdFormula}</p>
    {!activeDiffs.length
      ? <p className="text-sm text-muted">{t.noPriceDifferences}</p>
      : <div className="space-y-3">
          {activeDiffs.map((d: any) => (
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

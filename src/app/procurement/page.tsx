import Link from 'next/link';
import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { SupplierForm, PurchaseOrderForm, POStatusSelect, ArchiveProcurementButton } from '@/components/Forms';
import { orgData, procurementTotals } from '@/lib/data';
import { formatCents, formatMoney } from '@/lib/money';
import { dict } from '@/lib/i18n';

export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: suppliers }, { data: pos }, { data: projects }, totals] = await Promise.all([
    supabase.from('suppliers').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    supabase.from('purchase_orders').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('created_at', { ascending: false }),
    supabase.from('projects').select('id,name').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    procurementTotals(supabase, orgId),
  ]);
  const supplierName = new Map((suppliers ?? []).map((s: any) => [s.id, s.name]));
  const projectName = new Map((projects ?? []).map((p: any) => [p.id, p.name]));
  const cards = [
    [t.openPOs, String(totals.openPOCount)],
    [`${t.openPOs} · ${t.poTotal}`, `${formatCents(totals.openPOTotal, locale)} ${t.egp}`],
    [t.suppliers, String(suppliers?.length ?? 0)],
    [t.lowStock, String(totals.lowStockCount)],
  ] as const;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-6 text-2xl font-bold text-navy">{t.procurement}</h1>
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([label, value]) => (
      <div key={label} className="rounded-2xl bg-surface p-5 shadow-sm">
        <div className="text-2xl font-bold text-navy">{value}</div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </div>))}</div>

    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-navy">{t.purchaseOrders}</h2>
      <PurchaseOrderForm locale={locale} suppliers={suppliers ?? []} projects={projects ?? []} />
    </div>
    {!pos?.length
      ? <div className="mb-8 rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noPOs}</div>
      : <div className="mb-8 space-y-3">{pos.map((po: any) => (
        <div key={po.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <div className="min-w-48 flex-1">
            <Link href={`/procurement/${po.id}`} className="font-bold text-navy hover:text-brand">
              {po.po_number ? `${t.poNumber}: ${po.po_number}` : t.newPO}</Link>
            <div className="text-xs text-muted">
              {supplierName.get(po.supplier_id) ?? ''}
              {po.project_id ? ` · ${projectName.get(po.project_id) ?? ''}` : ''}
              {` · ${t.orderDate}: ${po.order_date}`}
              {po.expected_date ? ` · ${t.expectedDate}: ${po.expected_date}` : ''}
            </div>
          </div>
          <div className="font-bold text-navy">{formatMoney(po.total_amount, locale)} {t.egp}</div>
          <POStatusSelect locale={locale} id={po.id} status={po.status} />
          <PurchaseOrderForm locale={locale} suppliers={suppliers ?? []} projects={projects ?? []} po={po} />
          <ArchiveProcurementButton locale={locale} table="purchase_orders" id={po.id} />
        </div>))}</div>}

    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-navy">{t.suppliers}</h2>
      <SupplierForm locale={locale} />
    </div>
    {!suppliers?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noSuppliers}</div>
      : <div className="space-y-3">{suppliers.map((s: any) => (
        <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <div className="min-w-48 flex-1">
            <div className="font-bold text-navy">{s.name}</div>
            <div className="text-xs text-muted">
              {[s.contact_name, s.phone, s.email, s.address].filter(Boolean).join(' · ')}
            </div>
          </div>
          <SupplierForm locale={locale} supplier={s} />
          <ArchiveProcurementButton locale={locale} table="suppliers" id={s.id} />
        </div>))}</div>}
  </Shell>;
}

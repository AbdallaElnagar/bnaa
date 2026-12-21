import Link from 'next/link';
import { notFound } from 'next/navigation';
import Shell from '@/components/Shell';
import { POItemForm, POStatusSelect, ArchiveProcurementButton } from '@/components/Forms';
import { orgData } from '@/lib/data';
import { formatMoney } from '@/lib/money';
import { dict } from '@/lib/i18n';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) notFound();
  const { data: po } = await supabase.from('purchase_orders').select('*')
    .eq('id', id).eq('organization_id', orgId).is('deleted_at', null).single();
  if (!po) notFound();
  const [{ data: items }, { data: supplier }, { data: project }] = await Promise.all([
    supabase.from('purchase_order_items').select('*').eq('purchase_order_id', id)
      .eq('organization_id', orgId).is('deleted_at', null).order('created_at'),
    supabase.from('suppliers').select('name').eq('id', po.supplier_id).single(),
    po.project_id
      ? supabase.from('projects').select('name').eq('id', po.project_id).single()
      : Promise.resolve({ data: null }),
  ]);
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <Link href="/procurement" className="text-sm text-brand">← {t.backToProcurement}</Link>
    <div className="mb-6 mt-2 flex flex-wrap items-center gap-3">
      <h1 className="text-2xl font-bold text-navy">
        {po.po_number ? `${t.poNumber}: ${po.po_number}` : t.newPO}</h1>
      <POStatusSelect locale={locale} id={po.id} status={po.status} />
      <div className="ms-auto text-xl font-bold text-navy">
        {formatMoney(po.total_amount, locale)} {t.egp}</div>
    </div>
    <p className="mb-6 text-sm text-muted">
      {t.supplier}: {supplier?.name ?? ''}
      {project?.name ? ` · ${t.project}: ${project.name}` : ''}
      {` · ${t.orderDate}: ${po.order_date}`}
      {po.expected_date ? ` · ${t.expectedDate}: ${po.expected_date}` : ''}
      {po.notes ? ` · ${po.notes}` : ''}
    </p>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-navy">{t.poItems}</h2>
      <POItemForm locale={locale} poId={po.id} />
    </div>
    {!items?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noItems}</div>
      : <div className="space-y-3">{items.map((it: any) => (
        <div key={it.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <div className="min-w-48 flex-1">
            <div className="font-bold text-navy">{it.item_name}</div>
            <div className="text-xs text-muted">
              {t.quantity}: {it.quantity} {it.unit} · {t.unitPrice}: {formatMoney(it.unit_price, locale)} {t.egp}
            </div>
          </div>
          <div className="font-bold text-navy">{formatMoney(it.amount, locale)} {t.egp}</div>
          <POItemForm locale={locale} poId={po.id} item={it} />
          <ArchiveProcurementButton locale={locale} table="purchase_order_items" id={it.id} poId={po.id} />
        </div>))}</div>}
  </Shell>;
}

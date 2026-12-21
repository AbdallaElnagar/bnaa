import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { InventoryItemForm, StockMovementForm, ArchiveProcurementButton } from '@/components/Forms';
import { orgData, procurementTotals } from '@/lib/data';
import { formatCents, formatMoney } from '@/lib/money';
import { qtyMilli, milliToString } from '@/lib/decimal';
import { dict } from '@/lib/i18n';

export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const [{ data: items }, { data: movements }, { data: projects }, totals] = await Promise.all([
    supabase.from('inventory_items').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    supabase.from('stock_movements').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('movement_date', { ascending: false })
      .order('created_at', { ascending: false }).limit(100),
    supabase.from('projects').select('id,name').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    procurementTotals(supabase, orgId),
  ]);
  const itemName = new Map((items ?? []).map((i: any) => [i.id, i.name]));
  const projectName = new Map((projects ?? []).map((p: any) => [p.id, p.name]));
  const typeLabel: Record<string, string> = { in: t.movementIn, out: t.movementOut, adjustment: t.adjustment };
  const cards = [
    [t.inventoryItems, String(totals.itemCount)],
    [t.lowStock, String(totals.lowStockCount)],
    [t.stockValue, `${formatCents(totals.stockValue, locale)} ${t.egp}`],
    [t.openPOs, String(totals.openPOCount)],
  ] as const;
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-6 text-2xl font-bold text-navy">{t.inventory}</h1>
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([label, value]) => (
      <div key={label} className="rounded-2xl bg-surface p-5 shadow-sm">
        <div className="text-2xl font-bold text-navy">{value}</div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </div>))}</div>

    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-navy">{t.inventoryItems}</h2>
      <InventoryItemForm locale={locale} />
    </div>
    {!items?.length
      ? <div className="mb-8 rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noInventory}</div>
      : <div className="mb-8 space-y-3">{items.map((it: any) => {
        const low = qtyMilli(it.quantity_on_hand) <= qtyMilli(it.minimum_quantity);
        return <div key={it.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <div className="min-w-48 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-navy">{it.name}</span>
              {low && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{t.lowStock}</span>}
            </div>
            <div className="text-xs text-muted">
              {[it.sku ? `${t.sku}: ${it.sku}` : '', it.warehouse ?? '',
                `${t.minimumQuantity}: ${milliToString(qtyMilli(it.minimum_quantity))} ${it.unit}`,
                `${t.unitCost}: ${formatMoney(it.unit_cost, locale)} ${t.egp}`]
                .filter(Boolean).join(' · ')}
            </div>
          </div>
          <div className="text-lg font-bold text-navy">
            {milliToString(qtyMilli(it.quantity_on_hand))} <span className="text-sm text-muted">{it.unit}</span></div>
          <InventoryItemForm locale={locale} item={it} />
          <ArchiveProcurementButton locale={locale} table="inventory_items" id={it.id} />
        </div>;
      })}</div>}

    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-navy">{t.stockMovements}</h2>
      <StockMovementForm locale={locale} items={items ?? []} projects={projects ?? []} />
    </div>
    {!movements?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noMovements}</div>
      : <div className="space-y-3">{movements.map((m: any) => (
        <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
            m.movement_type === 'in' ? 'bg-emerald-100 text-emerald-700'
            : m.movement_type === 'out' ? 'bg-red-100 text-red-700'
            : 'bg-amber-100 text-amber-700'}`}>{typeLabel[m.movement_type]}</span>
          <div className="min-w-48 flex-1">
            <div className="font-bold text-navy">{itemName.get(m.inventory_item_id) ?? ''}</div>
            <div className="text-xs text-muted">
              {m.movement_date}
              {m.project_id ? ` · ${projectName.get(m.project_id) ?? ''}` : ''}
              {m.reason ? ` · ${m.reason}` : ''}
            </div>
          </div>
          <div className="font-bold text-navy">
            {m.movement_type === 'out' ? '-' : '+'}{milliToString(qtyMilli(m.quantity))}</div>
        </div>))}</div>}
  </Shell>;
}

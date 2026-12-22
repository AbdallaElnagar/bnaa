import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyPaymobHmac } from '@/lib/paymob';
import { toCents } from '@/lib/money';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Paymob processed callback. Source of truth for activation: HMAC-verified,
// amount/currency checked against our pending payment, idempotent.
// Requires PAYMOB_HMAC_SECRET + SUPABASE_SERVICE_ROLE_KEY (server-only);
// without them returns 503 so Paymob retries — never fakes success.
export async function POST(request: Request) {
  const hmac = new URL(request.url).searchParams.get('hmac');
  const body: any = await request.json().catch(() => null);
  const obj = body?.obj;
  if (!obj) return NextResponse.json({ error: 'bad payload' }, { status: 400 });
  if (!process.env.PAYMOB_HMAC_SECRET)
    return NextResponse.json({ error: 'webhook not configured' }, { status: 503 });
  if (!(await verifyPaymobHmac(obj, hmac)))
    return NextResponse.json({ error: 'invalid hmac' }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey)
    return NextResponse.json({ error: 'service role not configured' }, { status: 503 });
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });

  const paymentId = obj.merchant_order_id || obj.order?.merchant_order_id
    || obj.payment_key_claims?.extra?.payment_id || obj.claims?.extra?.payment_id;
  let payment: any = null;
  if (paymentId && /^[0-9a-f-]{36}$/i.test(String(paymentId))) {
    ({ data: payment } = await supabase.from('subscription_payments')
      .select('*').eq('id', paymentId).maybeSingle());
  }
  if (!payment && obj.order?.id != null) {
    ({ data: payment } = await supabase.from('subscription_payments')
      .select('*').eq('provider', 'paymob')
      .eq('provider_order_id', String(obj.order.id)).maybeSingle());
  }
  if (!payment) return NextResponse.json({ error: 'payment not found' }, { status: 404 });
  if (payment.status === 'paid') return NextResponse.json({ ok: true, duplicate: true });
  if (BigInt(obj.amount_cents ?? -1) !== toCents(payment.amount)
      || String(obj.currency) !== payment.currency)
    return NextResponse.json({ error: 'amount/currency mismatch' }, { status: 400 });

  const txnId = obj.id != null ? String(obj.id) : null;
  if (obj.success !== true || obj.pending === true) {
    if (obj.pending !== true)
      await supabase.from('subscription_payments')
        .update({ status: 'failed', provider_transaction_id: txnId })
        .eq('id', payment.id).eq('status', 'pending');
    return NextResponse.json({ ok: true, success: false });
  }
  const { error: payErr } = await supabase.from('subscription_payments')
    .update({ status: 'paid', paid_at: new Date().toISOString(),
      provider: 'paymob', provider_transaction_id: txnId,
      provider_order_id: obj.order?.id != null ? String(obj.order.id) : payment.provider_order_id })
    .eq('id', payment.id).eq('status', 'pending');
  if (payErr) return NextResponse.json({ error: payErr.message }, { status: 500 });

  // Activate / renew: extend from current period end if still in the future.
  const { data: sub } = await supabase.from('organization_subscriptions')
    .select('*').eq('organization_id', payment.organization_id).maybeSingle();
  const now = new Date();
  const base = sub?.current_period_end && new Date(sub.current_period_end) > now
    ? new Date(sub.current_period_end) : now;
  const end = new Date(base);
  if (payment.billing_cycle === 'annual') end.setFullYear(end.getFullYear() + 1);
  else end.setMonth(end.getMonth() + 1);
  const { error: subErr } = await supabase.from('organization_subscriptions').upsert({
    organization_id: payment.organization_id, plan_key: payment.plan_key,
    status: 'active', billing_cycle: payment.billing_cycle ?? 'monthly',
    current_period_start: base.toISOString(), current_period_end: end.toISOString(),
  }, { onConflict: 'organization_id' });
  if (subErr) return NextResponse.json({ error: subErr.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

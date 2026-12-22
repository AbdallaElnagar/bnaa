import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyPaymobHmac, paymobConfig } from '@/lib/paymob';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Paymob processed callback. Source of truth for activation: HMAC-verified,
// integration/amount/currency checked, then settled atomically by the
// service-role-only process_paymob_payment RPC (migration 14), which row-
// locks the payment so duplicate/concurrent callbacks cannot extend a
// subscription twice and a failed payment can never later activate.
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
  const cfg = paymobConfig();
  if (cfg && Number(obj.integration_id) !== cfg.integrationId)
    return NextResponse.json({ error: 'integration mismatch' }, { status: 400 });
  if (!Number.isInteger(obj.amount_cents) || obj.amount_cents < 0)
    return NextResponse.json({ error: 'bad amount' }, { status: 400 });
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
      .select('id').eq('id', paymentId).maybeSingle());
  }
  if (!payment && obj.order?.id != null) {
    ({ data: payment } = await supabase.from('subscription_payments')
      .select('id').eq('provider', 'paymob')
      .eq('provider_order_id', String(obj.order.id)).maybeSingle());
  }
  if (!payment) return NextResponse.json({ error: 'payment not found' }, { status: 404 });

  const refunded = obj.is_refunded === true;
  const voided = obj.is_voided === true;
  // Auth-only / capture-pending transactions are not settled money.
  const settled = obj.success === true && obj.pending !== true
    && !refunded && !voided && obj.is_auth !== true;
  const { data: result, error } = await supabase.rpc('process_paymob_payment', {
    p_payment_id: payment.id,
    p_provider_order_id: obj.order?.id != null ? String(obj.order.id) : null,
    p_transaction_id: obj.id != null ? String(obj.id) : null,
    p_amount_cents: obj.amount_cents,
    p_currency: String(obj.currency ?? ''),
    p_success: settled,
    p_pending: obj.pending === true || obj.is_auth === true,
    p_refunded: refunded,
    p_voided: voided,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (result === 'amount_mismatch')
    return NextResponse.json({ error: 'amount/currency mismatch' }, { status: 400 });
  if (result === 'not_found')
    return NextResponse.json({ error: 'payment not found' }, { status: 404 });
  return NextResponse.json({ ok: true, result });
}

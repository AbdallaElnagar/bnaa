// Paymob (Egypt) — SERVER ONLY. Never import this from a client component:
// it reads secret env vars. Env-gated: without PAYMOB_SECRET_KEY,
// PAYMOB_PUBLIC_KEY and PAYMOB_INTEGRATION_ID, checkout stays disabled and
// choosePlan only creates a pending payment (no fake success).
const BASE = 'https://accept.paymob.com';

export function paymobConfig() {
  const secretKey = process.env.PAYMOB_SECRET_KEY?.trim();
  const publicKey = process.env.PAYMOB_PUBLIC_KEY?.trim();
  const integrationId = Number(process.env.PAYMOB_INTEGRATION_ID);
  if (!secretKey || !publicKey || !Number.isInteger(integrationId) || integrationId <= 0)
    return null;
  return { secretKey, publicKey, integrationId };
}
export function paymobConfigured() { return paymobConfig() !== null; }

export async function createPaymobCheckout(opts: {
  amountCents: number; currency: string; paymentId: string;
  planKey: string; billingCycle: string; email: string; name?: string | null;
}): Promise<{ checkoutUrl: string; intentionId: string; orderId: string | null }> {
  const cfg = paymobConfig();
  if (!cfg) throw new Error('paymob not configured');
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  const [first, ...rest] = (opts.name || 'Benaa Customer').trim().split(/\s+/);
  const res = await fetch(`${BASE}/v1/intention/`, {
    method: 'POST',
    headers: { Authorization: `Token ${cfg.secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: opts.amountCents,
      currency: opts.currency,
      payment_methods: [cfg.integrationId],
      items: [{ name: `Benaa ${opts.planKey} (${opts.billingCycle})`,
        amount: opts.amountCents, description: 'Benaa subscription', quantity: 1 }],
      billing_data: {
        first_name: first || 'Benaa', last_name: rest.join(' ') || 'Customer',
        email: opts.email, phone_number: 'NA', street: 'NA', building: 'NA',
        floor: 'NA', apartment: 'NA', city: 'Cairo', country: 'EGY', state: 'NA',
      },
      customer: { first_name: first || 'Benaa', last_name: rest.join(' ') || 'Customer', email: opts.email },
      special_reference: opts.paymentId,
      extras: { payment_id: opts.paymentId },
      ...(appUrl ? {
        notification_url: `${appUrl}/api/webhooks/paymob`,
        redirection_url: `${appUrl}/settings/subscription`,
      } : {}),
    }),
    cache: 'no-store',
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data?.client_secret)
    throw new Error(`paymob intention failed (${res.status})`);
  return {
    checkoutUrl: `${BASE}/unifiedcheckout/?publicKey=${encodeURIComponent(cfg.publicKey)}&clientSecret=${encodeURIComponent(data.client_secret)}`,
    intentionId: String(data.id ?? ''),
    orderId: data.intention_order_id != null ? String(data.intention_order_id) : null,
  };
}

// Paymob processed-callback HMAC: SHA-512 over 20 fields of `obj`, fixed order.
export async function verifyPaymobHmac(obj: any, received: string | null): Promise<boolean> {
  const secret = process.env.PAYMOB_HMAC_SECRET?.trim();
  if (!secret || !received || !obj) return false;
  const v = (x: any) => x == null ? '' : String(x);
  const signed = [
    obj.amount_cents, obj.created_at, obj.currency, obj.error_occured,
    obj.has_parent_transaction, obj.id, obj.integration_id, obj.is_3d_secure,
    obj.is_auth, obj.is_capture, obj.is_refunded, obj.is_standalone_payment,
    obj.is_voided, obj.order?.id, obj.owner, obj.pending,
    obj.source_data?.pan, obj.source_data?.sub_type, obj.source_data?.type,
    obj.success,
  ].map(v).join('');
  const { createHmac, timingSafeEqual } = await import('node:crypto');
  const expected = createHmac('sha512', secret).update(signed).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(received.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

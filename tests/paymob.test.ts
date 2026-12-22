import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyPaymobHmac } from '../src/lib/paymob.ts';

const obj = {
  amount_cents: 49900, created_at: '2026-12-22T10:00:00', currency: 'EGP',
  error_occured: false, has_parent_transaction: false, id: 123,
  integration_id: 456, is_3d_secure: true, is_auth: false, is_capture: false,
  is_refunded: false, is_standalone_payment: true, is_voided: false,
  order: { id: 789 }, owner: 111, pending: false,
  source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' },
  success: true,
};

test('Paymob HMAC accepts the exact signed field order and rejects tampering', async () => {
  process.env.PAYMOB_HMAC_SECRET = 'test-secret';
  const signed = [
    obj.amount_cents, obj.created_at, obj.currency, obj.error_occured,
    obj.has_parent_transaction, obj.id, obj.integration_id, obj.is_3d_secure,
    obj.is_auth, obj.is_capture, obj.is_refunded, obj.is_standalone_payment,
    obj.is_voided, obj.order.id, obj.owner, obj.pending,
    obj.source_data.pan, obj.source_data.sub_type, obj.source_data.type,
    obj.success,
  ].map(String).join('');
  const hmac = createHmac('sha512', 'test-secret').update(signed).digest('hex');
  assert.equal(await verifyPaymobHmac(obj, hmac), true);
  assert.equal(await verifyPaymobHmac({ ...obj, amount_cents: 1 }, hmac), false);
  assert.equal(await verifyPaymobHmac(obj, null), false);
});

-- Benaa: Paymob payment provider fields (idempotent; safe to rerun).
-- Activation still happens ONLY via the HMAC-verified webhook using the
-- service role: client RLS from migration 7 still forbids marking a
-- payment paid/failed or a subscription active from the browser.
alter table public.subscription_payments
  add column if not exists provider_order_id text,
  add column if not exists provider_transaction_id text;
create index if not exists idx_sub_payments_provider_order
  on public.subscription_payments(provider, provider_order_id)
  where provider_order_id is not null;
create unique index if not exists uq_sub_payments_provider_txn
  on public.subscription_payments(provider, provider_transaction_id)
  where provider_transaction_id is not null;

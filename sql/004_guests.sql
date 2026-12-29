-- Ordering on the website without an account. Run once in the Supabase SQL editor, before deploying the
-- server that uses it. Nothing changes for the apps.

-- A guest is a customer without a login: a name and a phone number, for one order. The server erases
-- them a month later.
alter table public.customers add column if not exists is_guest boolean not null default false;

-- A guest's card order, until it's paid for. Then it's placed, and removed from here. (It can't wait in
-- the orders table: tills only ring for a number that's higher than the last one.)
create table if not exists public.unpaid_orders (
    payment_id text primary key,                                -- Stripe's PaymentIntent
    details jsonb not null,                                     -- the order, and who it's for
    created_at timestamptz not null default now()
);

-- Only the server (service role) uses this table, so no policies: everyone else is denied.
alter table public.unpaid_orders enable row level security;

-- One payment is only good for one order, even when it's asked for twice at the same moment.
create unique index if not exists orders_payment_id_idx on public.orders ((other -> 'Payment' ->> 'id'));

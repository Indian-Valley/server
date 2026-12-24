-- Devices that can receive push notifications. Run once in the Supabase SQL editor.
create table if not exists public.push_tokens (
    token text primary key,                                                      -- Expo push token
    customer_id bigint not null references public.customers (id) on delete cascade,
    platform text,
    order_updates boolean not null default true,
    offers boolean not null default false,                                       -- promotions: opt-in only
    other boolean not null default false,
    updated_at timestamptz not null default now()
);

create index if not exists push_tokens_customer_id_idx on public.push_tokens (customer_id);

-- Only the server (service role) uses this table, so no policies: everyone else is denied.
alter table public.push_tokens enable row level security;

-- What customers want to be emailed and texted about. Run once in the Supabase SQL editor.
-- A customer has no row until they change something in the app, and then the defaults apply.
-- (Push notifications are chosen for each device instead: see push_tokens.)
create table if not exists public.notification_preferences (
    customer_id bigint primary key references public.customers (id) on delete cascade,
    email_orders boolean not null default true,
    email_offers boolean not null default false,                -- marketing: opt-in only
    sms_orders boolean not null default false,                  -- off at first, as every text costs money
    sms_offers boolean not null default false,                  -- marketing: opt-in only
    unsubscribe_code text not null unique
        default substr(md5(gen_random_uuid()::text), 1, 12),    -- for the link in each offer that stops them
    updated_at timestamptz not null default now()
);

-- Only the server (service role) uses this table, so no policies: everyone else is denied.
alter table public.notification_preferences enable row level security;

-- Stops customers from reading or changing each other's details. Run once in the Supabase SQL editor.
-- The table's old rules let anyone with an account do anything to any row, by going to the database
-- directly. The apps only ever go through the server, which these rules don't apply to, so the table
-- needs none: without any, everyone else is denied.
do $$
declare rule record;
begin
    for rule in select policyname from pg_policies where schemaname = 'public' and tablename = 'customers' loop
        execute format('drop policy %I on public.customers', rule.policyname);
    end loop;
end $$;

alter table public.customers enable row level security;

-- Milestone 3, schema part: BAC CSV profile, cash wallet, cash counts, starting point, manual entries.

insert into public.import_profiles (institution_id, key, doc_type, format, parser_version)
select id, 'bac_savings_csv_v1', 'savings_movements', 'csv', 1 from public.institutions where key = 'bac';

-- A cash withdrawal from a bank account appears in the cash wallet as its mirror: the same money,
-- moved, linked by transfer_group. Deleting the withdrawal deletes the mirror.
alter table public.transactions add column mirror_of uuid references public.transactions (id) on delete cascade;
create unique index transactions_mirror_idx on public.transactions (mirror_of) where mirror_of is not null;

-- Starting point (UC2): 'history' builds the ledger from imported statements; 'balance' starts from a
-- balance the user entered, and statement rows before that start are ignored (R16).
alter table public.accounts add column start_mode text not null default 'history'
  check (start_mode in ('history', 'balance'));

-- Cash wallets and savings hold no spending of their own that a statement closes, so they never
-- decide month completeness (R9).
create or replace function public.default_gates_completeness() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.gates_completeness is null then
    new.gates_completeness := new.type not in ('savings', 'cash');
  end if;
  return new;
end;
$$;

-- A cash count: what the wallet should hold, what the user counted, and the gap.
create table public.cash_counts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  date date not null,
  expected numeric(14, 2) not null,
  counted numeric(14, 2) not null check (counted >= 0),
  difference numeric(14, 2) not null,
  created_at timestamptz not null default now()
);
create index cash_counts_account_idx on public.cash_counts (account_id, date);
alter table public.cash_counts enable row level security;
create policy "own rows" on public.cash_counts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.accounts a where a.id = account_id and a.user_id = (select auth.uid()))
  );

-- Balances: a cash wallet is always current (no statement closes it), so it runs through today.
create or replace view public.account_balances with (security_invoker = on) as
select
  a.id as account_id,
  case when a.type = 'cash' then current_date else a.data_through end as data_through,
  a.opening_balance + coalesce((
    select sum(t.amount)
    from public.transactions t
    where t.account_id = a.id
      and t.status in ('confirmed', 'waivable')
      and coalesce(t.posting_date, t.date) >= a.opening_date
      and coalesce(t.posting_date, t.date) <= case when a.type = 'cash' then current_date else a.data_through end
  ), 0) as balance
from public.accounts a;

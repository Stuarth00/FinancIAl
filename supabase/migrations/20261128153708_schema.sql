-- Personal Finance Tracker: ledger schema (SDD section 6).
-- Every table holding personal data has user_id and Row Level Security.
-- Shared reference data (institutions, exchange rates, coded import profiles, seed rules,
-- default categories) has an empty user_id and is read-only to users.

create type public.account_type as enum ('checking', 'savings', 'credit_card', 'cash');
create type public.currency_code as enum ('GTQ', 'USD');
create type public.app_language as enum ('es', 'en');
create type public.import_status as enum ('ok', 'unverified', 'needs_review');
create type public.txn_kind as enum ('expense', 'income', 'transfer', 'fee', 'pending_pairing');
create type public.txn_status as enum ('confirmed', 'provisional', 'merged', 'held', 'waivable');
create type public.txn_source as enum ('file', 'manual');
create type public.category_group as enum ('essential', 'discretionary', 'income', 'transfer');
create type public.category_source as enum ('rule', 'ai', 'user');
create type public.review_reason as enum ('near_miss', 'unpaired_transfer', 'unmatched_manual', 'unexpected_debit', 'unknown_ach');
create type public.review_state as enum ('open', 'resolved');

-- ---------------------------------------------------------------- settings
create table public.settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  language public.app_language not null default 'es',
  base_currency public.currency_code not null default 'GTQ',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- shared reference data
create table public.institutions (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  name text not null
);

create table public.exchange_rates (
  date date not null,
  currency public.currency_code not null,
  rate numeric(12, 6) not null check (rate > 0), -- GTQ per unit of `currency` (Banguat reference rate)
  source text not null default 'banguat',
  primary key (date, currency)
);

-- ---------------------------------------------------------------- accounts and files
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  institution_id uuid not null references public.institutions (id),
  type public.account_type not null,
  currency public.currency_code not null,
  last4 text check (last4 ~ '^\d{4}$'),
  alias text not null check (length(trim(alias)) > 0),
  opening_balance numeric(14, 2),
  opening_date date,
  data_through date,
  gates_completeness boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, institution_id, type, currency, last4)
);
create index accounts_user_idx on public.accounts (user_id);

create table public.import_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade, -- empty for coded adapters
  institution_id uuid not null references public.institutions (id),
  key text not null,
  doc_type text not null,
  format text not null check (format in ('pdf', 'csv')),
  parser_version int not null default 1,
  column_mapping jsonb,
  unique nulls not distinct (user_id, key)
);

create table public.imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  profile_id uuid not null references public.import_profiles (id),
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  opening_balance numeric(14, 2) not null,
  closing_balance numeric(14, 2) not null,
  pay_in_full numeric(14, 2),
  due_date date,
  status public.import_status not null,
  difference numeric(14, 2) not null default 0,
  problems text[] not null default '{}',
  rows_in_file int not null default 0,
  rows_added int not null default 0,
  rows_duplicate int not null default 0,
  rows_held int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, file_hash)
);
create index imports_account_idx on public.imports (account_id, period_start);

-- ---------------------------------------------------------------- categorization
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade, -- empty for the default list
  key text not null,
  name_es text not null,
  name_en text not null,
  "group" public.category_group not null,
  hidden boolean not null default false,
  sort int not null default 0,
  unique nulls not distinct (user_id, key)
);

create table public.merchants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  display_name text not null,
  default_category_id uuid references public.categories (id) on delete set null,
  unique (user_id, key)
);

create table public.rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade, -- empty for seed rules
  pattern text not null,
  category_id uuid not null references public.categories (id) on delete cascade,
  created_from text not null check (created_from in ('user', 'seed')),
  check ((created_from = 'seed') = (user_id is null))
);

-- ---------------------------------------------------------------- the ledger
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  import_id uuid references public.imports (id) on delete cascade, -- empty for manual entries
  date date not null, -- purchase date on cards
  posting_date date,
  amount numeric(14, 2) not null, -- account currency, expenses negative
  currency public.currency_code not null,
  amount_base numeric(14, 2), -- base currency at the transaction date's rate
  running_balance numeric(14, 2),
  raw_description text not null,
  bank_ref text,
  merchant_id uuid references public.merchants (id) on delete set null,
  category_id uuid references public.categories (id) on delete set null,
  category_source public.category_source,
  kind public.txn_kind not null,
  source public.txn_source not null,
  status public.txn_status not null,
  merged_into uuid references public.transactions (id) on delete set null,
  transfer_group uuid,
  offset_of uuid references public.transactions (id) on delete set null,
  installment_n smallint,
  installment_total smallint,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  check ((source = 'file') = (import_id is not null)),
  check ((installment_n is null) = (installment_total is null))
);
create index transactions_user_date_idx on public.transactions (user_id, date);
create index transactions_account_fp_idx on public.transactions (account_id, fingerprint);
create index transactions_account_date_idx on public.transactions (account_id, date);
create index transactions_import_idx on public.transactions (import_id);

create table public.review_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  reason public.review_reason not null,
  state public.review_state not null default 'open',
  detail jsonb,
  resolution jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index review_items_user_state_idx on public.review_items (user_id, state);

create table public.insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  period date not null,
  base_currency public.currency_code not null,
  type text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index insights_user_period_idx on public.insights (user_id, period);

-- ---------------------------------------------------------------- Row Level Security
alter table public.settings enable row level security;
alter table public.institutions enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.accounts enable row level security;
alter table public.import_profiles enable row level security;
alter table public.imports enable row level security;
alter table public.categories enable row level security;
alter table public.merchants enable row level security;
alter table public.rules enable row level security;
alter table public.transactions enable row level security;
alter table public.review_items enable row level security;
alter table public.insights enable row level security;

-- Shared, read-only.
create policy "read shared" on public.institutions for select to authenticated using (true);
create policy "read shared" on public.exchange_rates for select to authenticated using (true);

-- Shared defaults plus the user's own rows.
create policy "read shared and own" on public.import_profiles for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));
create policy "write own" on public.import_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "read shared and own" on public.categories for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));
create policy "write own" on public.categories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "read shared and own" on public.rules for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));
create policy "write own" on public.rules for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Own rows only.
create policy "own rows" on public.settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows" on public.accounts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows" on public.merchants for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows" on public.insights for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Own rows, and anything they point to must be the user's too.
create policy "own rows" on public.imports for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.accounts a where a.id = account_id and a.user_id = (select auth.uid()))
  );
create policy "own rows" on public.transactions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.accounts a where a.id = account_id and a.user_id = (select auth.uid()))
  );
create policy "own rows" on public.review_items for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.transactions t where t.id = transaction_id and t.user_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------- new user: default settings
create function public.handle_new_user() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.settings (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- balances
-- Ledger balance of every account at its data-through date (file rows and confirmed manual rows).
create view public.account_balances with (security_invoker = on) as
select
  a.id as account_id,
  a.data_through,
  a.opening_balance + coalesce((
    select sum(t.amount)
    from public.transactions t
    where t.account_id = a.id
      and t.status in ('confirmed', 'waivable')
      and t.date >= a.opening_date
      and t.date <= a.data_through
  ), 0) as balance
from public.accounts a;

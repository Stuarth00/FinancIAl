-- Milestone 5: the numbers behind the dashboard (UC7, UC8). Code computes every number (SDD §1).
--
-- What counts, in the base currency (amount_base), by transaction date (the purchase date on cards):
--   confirmed  expense, income, and fee rows (a fee row is confirmed only when card interest was
--              really charged); waivable, held and merged rows never count; transfers and rows
--              waiting to be paired count nowhere.
--   provisional manual entries in bank accounts not yet confirmed by a statement, shown apart.
--   Rows waiting in the review queue count nowhere until answered.
-- Spending buckets: the category, or 'unitemized' (cash counted but not logged), or 'uncategorized'.

create or replace function public.monthly_totals(p_from date, p_to date)
returns table (
  month date,
  bucket text,
  category_id uuid,
  kind public.txn_kind,
  confirmed numeric,
  provisional numeric,
  movements int,
  missing_rate int
)
language sql stable security invoker
set search_path = ''
as $$
  select
    date_trunc('month', t.date)::date as month,
    coalesce(t.category_id::text, case when t.hint = 'cash_unitemized' then 'unitemized' else 'uncategorized' end) as bucket,
    t.category_id,
    case when t.kind = 'fee' then 'expense'::public.txn_kind else t.kind end as kind,
    coalesce(sum(t.amount_base) filter (where t.status = 'confirmed'), 0) as confirmed,
    coalesce(sum(t.amount_base) filter (where t.status = 'provisional'), 0) as provisional,
    count(*)::int as movements,
    count(*) filter (where t.amount_base is null)::int as missing_rate
  from public.transactions t
  where t.user_id = (select auth.uid())
    and t.date between p_from and p_to
    and (
      (t.status = 'confirmed' and t.kind in ('expense', 'income', 'fee'))
      or (t.status = 'provisional' and t.kind in ('expense', 'income'))
    )
    -- A row waiting in the review queue counts in no total until it is answered (as Review says).
    and not exists (select 1 from public.review_items r where r.transaction_id = t.id and r.state = 'open')
  group by 1, 2, 3, 4;
$$;

-- Each account's coverage of one month (SDD §5, coverage): its data runs from opening_date through
-- data_through (a cash wallet is always current). It covers the month when its history spans the
-- whole month. The month is complete when every account that gates completeness and has data
-- covers it; savings and cash never gate (R9).
create or replace function public.month_coverage(p_month date)
returns table (
  account_id uuid,
  alias text,
  type public.account_type,
  currency public.currency_code,
  gates boolean,
  opening_date date,
  data_through date,
  covers boolean
)
language sql stable security invoker
set search_path = ''
as $$
  select
    a.id,
    a.alias,
    a.type,
    a.currency,
    a.gates_completeness,
    a.opening_date,
    case when a.type = 'cash' then current_date else a.data_through end,
    a.opening_date is not null
      and a.opening_date <= date_trunc('month', p_month)::date
      and coalesce(case when a.type = 'cash' then current_date else a.data_through end, '-infinity'::date)
          >= (date_trunc('month', p_month) + interval '1 month - 1 day')::date
  from public.accounts a
  where a.user_id = (select auth.uid())
  order by a.created_at;
$$;

-- Counts the dashboard shows next to the numbers: what still waits on the user.
create or replace function public.ledger_attention() returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'review_open', (select count(*) from public.review_items where user_id = (select auth.uid()) and state = 'open'),
    'pending_pairing', (select count(*) from public.transactions where user_id = (select auth.uid()) and kind = 'pending_pairing' and status = 'confirmed'),
    'uncategorized', (
      select count(*) from public.transactions t
      where t.user_id = (select auth.uid()) and t.status = 'confirmed' and t.kind in ('expense', 'income')
        and t.category_id is null and t.hint is null
        and not exists (select 1 from public.review_items r where r.transaction_id = t.id and r.state = 'open')
    ),
    'missing_rate', (select count(*) from public.transactions where user_id = (select auth.uid()) and amount_base is null and status in ('confirmed', 'provisional'))
  );
$$;

revoke all on function public.monthly_totals(date, date) from public, anon;
grant execute on function public.monthly_totals(date, date) to authenticated;
revoke all on function public.month_coverage(date) from public, anon;
grant execute on function public.month_coverage(date) to authenticated;
revoke all on function public.ledger_attention() from public, anon;
grant execute on function public.ledger_attention() to authenticated;

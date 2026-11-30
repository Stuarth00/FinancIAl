-- import_statement: the single database function every file import goes through (SDD section 5).
-- Runs as the calling user (security invoker), so Row Level Security applies to every read and write.
-- In one transaction it re-checks the balances, checks continuity with the ledger, deduplicates by
-- counting row keys, holds near misses for review, saves the rows and moves data_through forward.
--
-- p_statement: {currency, period_start, period_end, opening, closing}   amounts as decimal strings
-- p_rows:      [{date, posting_date, description, merchant_key, amount, balance, bank_ref}]

create function public.import_statement(
  p_account_id uuid,
  p_profile_key text,
  p_file_hash text,
  p_statement jsonb,
  p_rows jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_account public.accounts%rowtype;
  v_profile_id uuid;
  v_base public.currency_code;
  v_prior public.imports%rowtype;
  v_period_start date := (p_statement ->> 'period_start')::date;
  v_period_end date := (p_statement ->> 'period_end')::date;
  v_opening numeric(14, 2) := (p_statement ->> 'opening')::numeric;
  v_closing numeric(14, 2) := (p_statement ->> 'closing')::numeric;
  v_sum numeric(14, 2);
  v_broken int;
  v_outside int;
  v_ledger numeric(14, 2);
  v_problems text[] := '{}';
  v_status public.import_status;
  v_import_id uuid;
  v_rows_in_file int;
  v_added int := 0;
  v_dupes int := 0;
  v_held int := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_account from public.accounts where id = p_account_id for update;
  if not found then
    raise exception 'account_not_found';
  end if;
  if v_account.currency::text <> (p_statement ->> 'currency') then
    raise exception 'currency_mismatch: account is %, file is %', v_account.currency, p_statement ->> 'currency';
  end if;

  select id into v_profile_id
  from public.import_profiles
  where key = p_profile_key and (user_id is null or user_id = v_uid)
  order by user_id nulls last
  limit 1;
  if v_profile_id is null then
    raise exception 'profile_not_found: %', p_profile_key;
  end if;

  select base_currency into v_base from public.settings where user_id = v_uid;
  v_base := coalesce(v_base, 'GTQ');

  -- 1. Fingerprint: the same file again stops here, unless its earlier import needs review.
  select * into v_prior from public.imports where user_id = v_uid and file_hash = p_file_hash;
  if found then
    if v_prior.status = 'needs_review' then
      delete from public.imports where id = v_prior.id; -- its held rows go with it
    else
      return jsonb_build_object('status', 'duplicate_file', 'import_id', v_prior.id);
    end if;
  end if;

  drop table if exists pg_temp._import_rows;
  create temp table _import_rows on commit drop as
  select
    t.ord,
    (t.r ->> 'date')::date as date,
    nullif(t.r ->> 'posting_date', '')::date as posting_date,
    t.r ->> 'description' as description,
    coalesce(t.r ->> 'merchant_key', '') as merchant_key,
    (t.r ->> 'amount')::numeric(14, 2) as amount,
    nullif(t.r ->> 'balance', '')::numeric(14, 2) as balance,
    nullif(trim(t.r ->> 'bank_ref'), '') as bank_ref,
    case
      when nullif(trim(t.r ->> 'bank_ref'), '') is not null then 'ref:' || trim(t.r ->> 'bank_ref')
      else 'k:' || (t.r ->> 'date') || '|' || ((t.r ->> 'amount')::numeric(14, 2))::text || '|' || coalesce(t.r ->> 'merchant_key', '')
    end as fingerprint
  from jsonb_array_elements(p_rows) with ordinality as t(r, ord);

  select count(*), coalesce(sum(amount), 0) into v_rows_in_file, v_sum from pg_temp._import_rows;

  -- 2. Validate: the statement must reconcile in the account's own currency.
  if v_opening + v_sum <> v_closing then
    v_problems := v_problems || format('Rows do not reconcile: opening %s + rows %s = %s, closing is %s', v_opening, v_sum, v_opening + v_sum, v_closing);
  end if;

  select count(*) into v_broken
  from (
    select balance, amount, lag(balance) over (order by ord) as prev, row_number() over (order by ord) as n
    from pg_temp._import_rows
    where balance is not null
  ) x
  where (case when x.n = 1 then v_opening else x.prev end) + x.amount <> x.balance;
  if v_broken > 0 then
    v_problems := v_problems || format('Running balance breaks on %s rows', v_broken);
  end if;

  select count(*) into v_outside from pg_temp._import_rows where date < v_period_start or date > v_period_end;
  if v_outside > 0 then
    v_problems := v_problems || format('%s rows are dated outside the statement period', v_outside);
  end if;

  -- 3. Continuity: a file that continues or precedes the ledger must meet its balance.
  if v_account.opening_date is not null then
    if v_period_start > v_account.data_through + 1 then
      v_problems := v_problems || format('Gap: the ledger runs through %s, this file starts %s', v_account.data_through, v_period_start);
    elsif v_period_end + 1 < v_account.opening_date then
      v_problems := v_problems || format('Gap: this file ends %s, the ledger starts %s', v_period_end, v_account.opening_date);
    elsif v_period_end + 1 = v_account.opening_date then
      if v_closing <> v_account.opening_balance then
        v_problems := v_problems || format('This file closes at %s but the ledger starts %s at %s', v_closing, v_account.opening_date, v_account.opening_balance);
      end if;
    elsif v_period_start >= v_account.opening_date then
      select v_account.opening_balance + coalesce(sum(t.amount), 0) into v_ledger
      from public.transactions t
      where t.account_id = p_account_id
        and t.status in ('confirmed', 'waivable')
        and t.date >= v_account.opening_date
        and t.date < v_period_start;
      if v_opening <> v_ledger then
        v_problems := v_problems || format('This file opens at %s but the ledger holds %s on %s', v_opening, v_ledger, v_period_start - 1);
      end if;
    else
      v_problems := v_problems || format('This file starts before the ledger (%s) and overlaps it', v_account.opening_date);
    end if;
  end if;

  v_status := case when cardinality(v_problems) = 0 then 'ok' else 'needs_review' end;

  insert into public.imports (
    user_id, account_id, profile_id, file_hash, period_start, period_end,
    opening_balance, closing_balance, status, difference, problems, rows_in_file
  ) values (
    v_uid, p_account_id, v_profile_id, p_file_hash, v_period_start, v_period_end,
    v_opening, v_closing, v_status, v_closing - (v_opening + v_sum), v_problems, v_rows_in_file
  ) returning id into v_import_id;

  insert into public.merchants (user_id, key, display_name)
  select distinct v_uid, merchant_key, merchant_key from pg_temp._import_rows where merchant_key <> ''
  on conflict (user_id, key) do nothing;

  -- 4. Deduplicate by counting: add only the rows of each key beyond what the ledger already holds.
  --    A file that needs review is kept whole, held, out of the ledger, for the user to look at.
  drop table if exists pg_temp._to_insert;
  create temp table _to_insert on commit drop as
  with keyed as (
    select r.*, row_number() over (partition by r.fingerprint order by r.ord) as nth
    from pg_temp._import_rows r
  ),
  existing as (
    select t.fingerprint, count(*) as n
    from public.transactions t
    join public.imports i on i.id = t.import_id
    where t.account_id = p_account_id and i.status <> 'needs_review' and t.status <> 'merged'
    group by t.fingerprint
  )
  select k.*
  from keyed k
  left join existing e on e.fingerprint = k.fingerprint
  where v_status = 'needs_review' or k.nth > coalesce(e.n, 0);

  v_dupes := v_rows_in_file - (select count(*) from pg_temp._to_insert);

  -- 5. Hold near misses: a row without a bank reference whose twin (same amount and merchant)
  --    sits 1 to 3 days away in the ledger, from a key this file does not contain.
  alter table pg_temp._to_insert add column near_miss_of uuid;
  if v_status = 'ok' then
    update pg_temp._to_insert n
    set near_miss_of = (
      select t.id
      from public.transactions t
      join public.merchants m on m.id = t.merchant_id
      join public.imports i on i.id = t.import_id
      where t.account_id = p_account_id
        and i.status <> 'needs_review'
        and t.amount = n.amount
        and m.key = n.merchant_key
        and t.date <> n.date
        and abs(t.date - n.date) <= 3
        and t.fingerprint not in (select fingerprint from pg_temp._import_rows)
      limit 1
    )
    where n.bank_ref is null;
  end if;

  with inserted as (
    insert into public.transactions (
      user_id, account_id, import_id, date, posting_date, amount, currency, amount_base,
      running_balance, raw_description, bank_ref, merchant_id, kind, source, status, fingerprint
    )
    select
      v_uid, p_account_id, v_import_id, n.date, n.posting_date, n.amount, v_account.currency,
      case when v_account.currency = v_base then n.amount end,
      n.balance, n.description, n.bank_ref, m.id,
      case when n.amount < 0 then 'expense'::public.txn_kind else 'income'::public.txn_kind end,
      'file',
      case when v_status = 'needs_review' or n.near_miss_of is not null then 'held'::public.txn_status else 'confirmed'::public.txn_status end,
      n.fingerprint
    from pg_temp._to_insert n
    left join public.merchants m on m.user_id = v_uid and m.key = n.merchant_key
    order by n.ord
    returning id, status, fingerprint, date, amount
  ),
  reviews as (
    insert into public.review_items (user_id, transaction_id, reason, detail)
    select v_uid, i.id, 'near_miss', jsonb_build_object('twin_transaction_id', n.near_miss_of)
    from inserted i
    join pg_temp._to_insert n on n.fingerprint = i.fingerprint and n.date = i.date and n.amount = i.amount
    where n.near_miss_of is not null and v_status = 'ok'
    returning 1
  )
  select count(*) filter (where status = 'confirmed'), count(*) filter (where status = 'held')
  into v_added, v_held
  from inserted;

  update public.imports
  set rows_added = v_added, rows_duplicate = v_dupes, rows_held = v_held
  where id = v_import_id;

  -- 6. Move the account's coverage forward (or backward, for an earlier statement).
  if v_status = 'ok' then
    update public.accounts
    set
      opening_balance = case when opening_date is null or v_period_start < opening_date then v_opening else opening_balance end,
      opening_date = case when opening_date is null or v_period_start < opening_date then v_period_start else opening_date end,
      data_through = greatest(coalesce(data_through, v_period_end), v_period_end)
    where id = p_account_id;
  end if;

  return jsonb_build_object(
    'status', v_status,
    'import_id', v_import_id,
    'rows_in_file', v_rows_in_file,
    'added', v_added,
    'duplicates', v_dupes,
    'held', v_held,
    'difference', v_closing - (v_opening + v_sum),
    'problems', to_jsonb(v_problems)
  );
end;
$$;

revoke all on function public.import_statement(uuid, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.import_statement(uuid, text, text, jsonb, jsonb) to authenticated;

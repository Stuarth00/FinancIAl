-- Milestone 2, logic part: classification by rules, transfer pairing, the review queue, waivable
-- card interest, and import_statement extended for cards (posting dates) and the fund.

-- ============================================================================ helpers
-- True when no other account of the user can still receive the counterpart of a row dated p_date:
-- every account considered has data past p_date + 3 days, or starts after that. Used for ambiguous
-- rows (own-name credits, DEBITO ACH), where waiting longer cannot help once this is true.
create or replace function public.counterpart_window_closed(p_account_id uuid, p_date date, p_gating_only boolean)
returns boolean
language sql stable security invoker
set search_path = ''
as $$
  select coalesce(bool_and(
    a.opening_date is not null
    and (p_date + 3 < a.opening_date or p_date + 3 <= a.data_through)
  ), true)
  from public.accounts a
  where a.user_id = (select auth.uid())
    and a.id <> p_account_id
    and a.type <> 'cash'
    and (not p_gating_only or a.gates_completeness);
$$;

-- For a row a rule calls a transfer: true when every account that could hold its counterpart has
-- history covering p_date ± 3 days. Only then is a missing counterpart worth asking about; a fund
-- deposit from before checking was tracked never is.
create or replace function public.transfer_counterpart_covered(p_account_id uuid, p_date date, p_category_id uuid)
returns boolean
language sql stable security invoker
set search_path = ''
as $$
  with me as (select type from public.accounts where id = p_account_id),
  cat as (select key from public.categories where id = p_category_id),
  target as (
    select a.opening_date, a.data_through
    from public.accounts a, me, cat
    where a.user_id = (select auth.uid()) and a.id <> p_account_id and a.type <> 'cash'
      and case cat.key
        when 'card_payment' then (a.type = 'credit_card') <> (me.type = 'credit_card')
        when 'savings' then case when me.type = 'savings' then a.type = 'checking' else a.type = 'savings' end
        else true
      end
  )
  select count(*) > 0 and coalesce(bool_and(opening_date <= p_date - 3 and data_through >= p_date + 3), false)
  from target;
$$;

-- ============================================================================ waivable card interest
-- Settles every waivable charge of a card account against the credits of the next statement
-- (SDD section 5). Order-independent and idempotent: statements may be imported in any order.
--   credits = charge      -> both stay `waivable` (waived; neither counts)
--   credits < charge      -> charge and credits become confirmed fees (the net is what was charged)
--   next statement absent -> the charge stays `waivable`
-- A credit with no charge in the ledger (it cancels one inside the opening balance) stays `waivable`.
create or replace function public.settle_waivable(p_account_id uuid) returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  w record;
  v_next_end date;
  v_credit numeric(14, 2);
  v_fees uuid;
begin
  select id into v_fees from public.categories where key = 'fees_interest' and user_id is null;

  update public.transactions
  set offset_of = null, status = 'waivable', category_id = null, category_source = null
  where account_id = p_account_id and hint = 'waivable_credit' and status <> 'held';

  for w in
    select t.id, t.amount, t.date from public.transactions t
    where t.account_id = p_account_id and t.hint = 'waivable_charge' and t.status <> 'held'
    order by t.date
  loop
    select max(i.period_end) into v_next_end from public.imports i
    where i.account_id = p_account_id and i.status = 'ok' and i.period_start = w.date + 1;

    if v_next_end is null then
      update public.transactions set status = 'waivable', category_id = null, category_source = null where id = w.id;
      continue;
    end if;

    update public.transactions
    set offset_of = w.id
    where account_id = p_account_id and hint = 'waivable_credit' and status <> 'held'
      and coalesce(posting_date, date) > w.date and coalesce(posting_date, date) <= v_next_end;

    select coalesce(sum(amount), 0) into v_credit from public.transactions where offset_of = w.id;
    if v_credit = -w.amount then
      update public.transactions set status = 'waivable', category_id = null, category_source = null
      where id = w.id or offset_of = w.id;
    else
      update public.transactions set status = 'confirmed', category_id = v_fees, category_source = 'rule'
      where id = w.id or offset_of = w.id;
    end if;
  end loop;
end;
$$;

-- ============================================================================ classify and pair
-- Re-derives kind and rule categories for every file row the user has not decided, pairs transfers
-- between the user's own accounts, and keeps the review queue in step. Idempotent: safe to run after
-- every import, review answer or settings change.
create or replace function public.reconcile_ledger() returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_patterns text[];
  o record;
  m record;
  v_rate numeric;
  v_paired int := 0;
  v_group uuid;
  v_cat_card uuid;
  v_cat_between uuid;
  v_cat_salary uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select own_name_patterns into v_patterns from public.settings where user_id = v_uid;
  v_patterns := coalesce(v_patterns, '{}');
  select id into v_cat_card from public.categories where key = 'card_payment' and user_id is null;
  select id into v_cat_between from public.categories where key = 'between_accounts' and user_id is null;
  select id into v_cat_salary from public.categories where key = 'salary' and user_id is null;

  -- 1. Reset what the app decided on its own (never what the user decided, never paired rows).
  update public.transactions t
  set kind = case when t.amount < 0 then 'expense'::public.txn_kind else 'income'::public.txn_kind end,
      category_id = null,
      category_source = null
  where t.user_id = v_uid
    and t.source = 'file'
    and t.status = 'confirmed'
    and t.hint is null
    and t.transfer_group is null
    and t.category_source is distinct from 'user';

  -- 2. Rules: the user's own first, then seed rules; a rule may be limited to one account type.
  update public.transactions t
  set category_id = r.category_id,
      category_source = 'rule',
      kind = case c."group" when 'transfer' then 'transfer'::public.txn_kind
                            when 'income' then 'income'::public.txn_kind
                            else 'expense'::public.txn_kind end
  from public.accounts a, public.merchants mk,
    lateral (
      select ru.category_id
      from public.rules ru
      where (ru.user_id = v_uid or ru.user_id is null)
        and (ru.account_type is null or ru.account_type = a.type)
        and mk.key ~ ru.pattern
      order by (ru.user_id is null), length(ru.pattern) desc
      limit 1
    ) r
    join public.categories c on c.id = r.category_id
  where t.user_id = v_uid
    and a.id = t.account_id
    and mk.id = t.merchant_id
    and t.source = 'file' and t.status = 'confirmed' and t.hint is null
    and t.transfer_group is null and t.category_source is null;

  -- 3. Credits from the user's own name wait to be paired (R19); so does a DEBITO ACH, which has no payee.
  update public.transactions t
  set kind = 'pending_pairing'
  where t.user_id = v_uid
    and t.source = 'file' and t.status = 'confirmed' and t.hint is null
    and t.transfer_group is null and t.category_source is null
    and (
      (t.amount > 0 and exists (select 1 from unnest(v_patterns) p where p <> '' and upper(t.raw_description) like '%' || upper(p) || '%'))
      or (t.amount < 0 and upper(t.raw_description) = 'DEBITO ACH')
    );

  -- 4. Pair: an outflow from a non-card account with an inflow into another account of the user,
  --    within 3 days, same amount (or within 3% at the Banguat rate when the currencies differ).
  for o in
    select t.* from public.transactions t join public.accounts a on a.id = t.account_id
    where t.user_id = v_uid and t.status = 'confirmed' and t.transfer_group is null
      and t.amount < 0 and t.kind in ('transfer', 'pending_pairing') and a.type <> 'credit_card'
    order by t.date, t.id
  loop
    select rate into v_rate from public.exchange_rates
    where currency = 'USD' and date <= o.date order by date desc limit 1;

    select i.id, i.account_id, i.date, ia.type as account_type into m
    from public.transactions i join public.accounts ia on ia.id = i.account_id
    where i.user_id = v_uid and i.status = 'confirmed' and i.transfer_group is null
      and i.amount > 0 and i.kind in ('transfer', 'pending_pairing')
      and i.account_id <> o.account_id
      and abs(i.date - o.date) <= 3
      and case
        when i.currency = o.currency then i.amount = -o.amount
        when v_rate is null then false
        when o.currency = 'GTQ' then abs(i.amount - (-o.amount / v_rate)) <= 0.03 * i.amount
        else abs(i.amount - (-o.amount * v_rate)) <= 0.03 * i.amount
      end
    order by abs(i.date - o.date), (i.currency <> o.currency), i.id
    limit 1;

    if found then
      v_group := gen_random_uuid();
      update public.transactions
      set transfer_group = v_group,
          kind = 'transfer',
          category_id = coalesce(category_id, case when m.account_type = 'credit_card' then v_cat_card else v_cat_between end),
          category_source = coalesce(category_source, 'rule')
      where id in (o.id, m.id);
      v_paired := v_paired + 1;
    end if;
  end loop;

  -- 5. Close review items whose row has since been paired.
  update public.review_items ri
  set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('auto', 'paired')
  from public.transactions t
  where ri.user_id = v_uid and ri.state = 'open' and t.id = ri.transaction_id and t.transfer_group is not null;

  -- 6. Unpaired once waiting cannot help: own-name credit -> salary; DEBITO ACH -> asked.
  --    A rule transfer is asked only when its counterpart account's history covers the date.
  update public.transactions t
  set kind = 'income', category_id = v_cat_salary, category_source = 'rule'
  where t.user_id = v_uid and t.kind = 'pending_pairing' and t.amount > 0 and t.transfer_group is null
    and t.category_source is null
    and public.counterpart_window_closed(t.account_id, t.date, true);

  insert into public.review_items (user_id, transaction_id, reason)
  select v_uid, t.id, 'unknown_ach'
  from public.transactions t
  where t.user_id = v_uid and t.kind = 'pending_pairing' and t.amount < 0 and t.transfer_group is null
    and t.category_source is null
    and public.counterpart_window_closed(t.account_id, t.date, true)
    and not exists (select 1 from public.review_items x where x.transaction_id = t.id and x.reason = 'unknown_ach');

  insert into public.review_items (user_id, transaction_id, reason)
  select v_uid, t.id, 'unpaired_transfer'
  from public.transactions t
  where t.user_id = v_uid and t.kind = 'transfer' and t.status = 'confirmed' and t.transfer_group is null
    and t.category_source = 'rule' and t.hint is null
    and public.transfer_counterpart_covered(t.account_id, t.date, t.category_id)
    and not exists (select 1 from public.review_items x where x.transaction_id = t.id and x.reason = 'unpaired_transfer');

  -- 7. A round debit (multiple of Q100) from checking, written as a place and a city with no
  --    MERCHANT\ADDRESS part, at a merchant no rule knows: the shape of an ATM withdrawal.
  insert into public.review_items (user_id, transaction_id, reason)
  select v_uid, t.id, 'possible_cash'
  from public.transactions t join public.accounts a on a.id = t.account_id
  where t.user_id = v_uid and a.type = 'checking' and t.status = 'confirmed'
    and t.kind = 'expense' and t.category_id is null and t.category_source is null
    and t.amount <= -100 and mod(t.amount, 100) = 0
    and position(E'\\' in t.raw_description) = 0
    and not exists (select 1 from public.review_items x where x.transaction_id = t.id);

  return jsonb_build_object('paired', v_paired);
end;
$$;

-- ============================================================================ review answers
-- p_choice: cash_withdrawal | between_accounts | payment_person | expense | income | salary
--           (near_miss only) same | different
create or replace function public.resolve_review(p_item_id uuid, p_choice text, p_remember boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.review_items%rowtype;
  v_tx public.transactions%rowtype;
  v_key text;
  v_cat uuid;
  v_kind public.txn_kind;
begin
  select * into v_item from public.review_items where id = p_item_id and state = 'open' for update;
  if not found then raise exception 'review_item_not_found'; end if;
  select * into v_tx from public.transactions where id = v_item.transaction_id for update;

  if v_item.reason = 'near_miss' then
    if p_choice = 'same' then
      update public.review_items set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('choice', p_choice)
      where id = p_item_id;
      delete from public.transactions where id = v_tx.id;
    elsif p_choice = 'different' then
      update public.transactions set status = 'confirmed' where id = v_tx.id;
      update public.review_items set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('choice', p_choice)
      where id = p_item_id;
    else
      raise exception 'invalid_choice: %', p_choice;
    end if;
    perform public.reconcile_ledger();
    return jsonb_build_object('ok', true);
  end if;

  select c.id, case c."group" when 'transfer' then 'transfer'::public.txn_kind
                              when 'income' then 'income'::public.txn_kind
                              else 'expense'::public.txn_kind end
  into v_cat, v_kind
  from public.categories c
  where c.user_id is null and c.key = case p_choice
    when 'cash_withdrawal' then 'cash_withdrawal'
    when 'between_accounts' then 'between_accounts'
    when 'payment_person' then 'payments_people'
    when 'income' then 'other_income'
    when 'salary' then 'salary'
    else null end;
  if p_choice = 'expense' then
    v_kind := 'expense';
  elsif v_cat is null then
    raise exception 'invalid_choice: %', p_choice;
  end if;

  update public.transactions
  set kind = v_kind, category_id = v_cat, category_source = 'user'
  where id = v_tx.id;
  update public.review_items
  set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('choice', p_choice, 'remember', p_remember)
  where id = p_item_id;

  -- Remember the answer for this merchant (not for DEBITO ACH: it has no payee to learn from).
  select m.key into v_key from public.merchants m where m.id = v_tx.merchant_id;
  if p_remember and v_cat is not null and v_key is not null and v_key <> '' and v_key <> 'DEBITO ACH' then
    insert into public.rules (user_id, pattern, category_id, created_from)
    values (v_uid, '^' || regexp_replace(v_key, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '$', v_cat, 'user');
  end if;

  perform public.reconcile_ledger();
  -- Other open items the new rule now answers are closed too.
  update public.review_items ri
  set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('auto', 'rule')
  from public.transactions t
  where ri.user_id = v_uid and ri.state = 'open' and ri.reason in ('possible_cash', 'unknown_ach')
    and t.id = ri.transaction_id and t.category_source = 'rule' and t.category_id is not null;
  return jsonb_build_object('ok', true);
end;
$$;

-- ============================================================================ import_statement v2
drop function if exists public.import_statement(uuid, text, text, jsonb, jsonb);

-- p_statement: {currency, period_start, period_end, opening, closing, pay_in_full?, due_date?}
-- p_rows:      [{date, posting_date, description, merchant_key, amount, balance, bank_ref,
--                hint?, installment_n?, installment_total?}]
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
  v_cat_interest uuid;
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
  select id into v_cat_interest from public.categories where key = 'interest' and user_id is null;

  -- 1. Fingerprint: the same file again stops here, unless its earlier import needs review.
  select * into v_prior from public.imports where user_id = v_uid and file_hash = p_file_hash;
  if found then
    if v_prior.status = 'needs_review' then
      delete from public.imports where id = v_prior.id;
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
    coalesce(nullif(t.r ->> 'posting_date', '')::date, (t.r ->> 'date')::date) as ledger_date,
    t.r ->> 'description' as description,
    coalesce(t.r ->> 'merchant_key', '') as merchant_key,
    (t.r ->> 'amount')::numeric(14, 2) as amount,
    nullif(t.r ->> 'balance', '')::numeric(14, 2) as balance,
    nullif(trim(t.r ->> 'bank_ref'), '') as bank_ref,
    nullif(t.r ->> 'hint', '') as hint,
    nullif(t.r ->> 'installment_n', '')::smallint as installment_n,
    nullif(t.r ->> 'installment_total', '')::smallint as installment_total,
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

  select count(*) into v_outside from pg_temp._import_rows where ledger_date < v_period_start or ledger_date > v_period_end;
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
        and coalesce(t.posting_date, t.date) >= v_account.opening_date
        and coalesce(t.posting_date, t.date) < v_period_start;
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
    opening_balance, closing_balance, pay_in_full, due_date, status, difference, problems, rows_in_file
  ) values (
    v_uid, p_account_id, v_profile_id, p_file_hash, v_period_start, v_period_end,
    v_opening, v_closing, nullif(p_statement ->> 'pay_in_full', '')::numeric, nullif(p_statement ->> 'due_date', '')::date,
    v_status, v_closing - (v_opening + v_sum), v_problems, v_rows_in_file
  ) returning id into v_import_id;

  insert into public.merchants (user_id, key, display_name)
  select distinct v_uid, merchant_key, merchant_key from pg_temp._import_rows where merchant_key <> ''
  on conflict (user_id, key) do nothing;

  -- 4. Deduplicate by counting row keys (a file that needs review is kept whole, held).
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
    where n.bank_ref is null and n.hint is null;
  end if;

  with inserted as (
    insert into public.transactions (
      user_id, account_id, import_id, date, posting_date, amount, currency, amount_base,
      running_balance, raw_description, bank_ref, merchant_id, kind, source, status, fingerprint,
      hint, installment_n, installment_total, category_id, category_source
    )
    select
      v_uid, p_account_id, v_import_id, n.date, n.posting_date, n.amount, v_account.currency,
      public.base_amount(n.amount, v_account.currency, n.date, v_base),
      n.balance, n.description, n.bank_ref, m.id,
      case
        when n.hint in ('waivable_charge', 'waivable_credit') then 'fee'::public.txn_kind
        when n.hint in ('interest', 'interest_tax') then 'income'::public.txn_kind
        when n.amount < 0 then 'expense'::public.txn_kind
        else 'income'::public.txn_kind
      end,
      'file',
      case
        when v_status = 'needs_review' or n.near_miss_of is not null then 'held'::public.txn_status
        when n.hint in ('waivable_charge', 'waivable_credit') then 'waivable'::public.txn_status
        else 'confirmed'::public.txn_status
      end,
      n.fingerprint,
      n.hint, n.installment_n, n.installment_total,
      case when n.hint in ('interest', 'interest_tax') then v_cat_interest end,
      case when n.hint in ('interest', 'interest_tax') then 'rule'::public.category_source end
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
  select count(*) filter (where status <> 'held'), count(*) filter (where status = 'held')
  into v_added, v_held
  from inserted;

  update public.imports
  set rows_added = v_added, rows_duplicate = v_dupes, rows_held = v_held
  where id = v_import_id;

  if v_status = 'ok' then
    -- 6. Move the account's coverage forward (or backward, for an earlier statement).
    update public.accounts
    set
      opening_balance = case when opening_date is null or v_period_start < opening_date then v_opening else opening_balance end,
      opening_date = case when opening_date is null or v_period_start < opening_date then v_period_start else opening_date end,
      data_through = greatest(coalesce(data_through, v_period_end), v_period_end)
    where id = p_account_id;

    -- 7. Waivable card interest, then classification, transfer pairing and the review queue.
    perform public.settle_waivable(p_account_id);
    perform public.reconcile_ledger();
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

-- Own-name patterns change what is paired and what is salary, so saving them re-runs the ledger.
create or replace function public.set_own_name_patterns(p_patterns text[]) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
begin
  update public.settings
  set own_name_patterns = array(select distinct trim(p) from unnest(p_patterns) p where trim(p) <> ''),
      updated_at = now()
  where user_id = (select auth.uid());
  return public.reconcile_ledger();
end;
$$;

revoke all on function public.import_statement(uuid, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.import_statement(uuid, text, text, jsonb, jsonb) to authenticated;
revoke all on function public.reconcile_ledger() from public, anon;
grant execute on function public.reconcile_ledger() to authenticated;
revoke all on function public.resolve_review(uuid, text, boolean) from public, anon;
grant execute on function public.resolve_review(uuid, text, boolean) to authenticated;
revoke all on function public.set_own_name_patterns(text[]) from public, anon;
grant execute on function public.set_own_name_patterns(text[]) to authenticated;
revoke all on function public.settle_waivable(uuid) from public, anon;
grant execute on function public.settle_waivable(uuid) to authenticated;
revoke all on function public.counterpart_window_closed(uuid, date, boolean) from public, anon;
grant execute on function public.counterpart_window_closed(uuid, date, boolean) to authenticated;
revoke all on function public.transfer_counterpart_covered(uuid, date, uuid) from public, anon;
grant execute on function public.transfer_counterpart_covered(uuid, date, uuid) to authenticated;

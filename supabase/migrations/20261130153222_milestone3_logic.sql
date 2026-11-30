-- Milestone 3, logic part: cash wallet (mirrored withdrawals, cash counts with oldest-first
-- unitemized spending), manual entries matched against statements, start from a balance (R16),
-- unexpected debits on savings, and the review answers these need.

-- ============================================================================ manual entries
-- Confirms provisional manual entries of an account with the bank rows that match them: same
-- amount, dated within 3 days, closest date first (SDD section 5, step 7). The bank's amount and date
-- win; a category the user picked wins. Entries whose dates the account now covers and that did not
-- match are asked about, with the nearest candidate when there is one.
create or replace function public.match_manual_entries(p_account_id uuid) returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_acc public.accounts%rowtype;
  e record;
  v_f uuid;
begin
  select * into v_acc from public.accounts where id = p_account_id;
  if not found or v_acc.type = 'cash' then return; end if;

  for e in
    select t.* from public.transactions t
    where t.account_id = p_account_id and t.source = 'manual' and t.status = 'provisional' and t.mirror_of is null
    order by t.date, t.created_at
  loop
    select f.id into v_f
    from public.transactions f
    where f.account_id = p_account_id and f.source = 'file' and f.status = 'confirmed'
      and f.amount = e.amount and abs(f.date - e.date) <= 3
      and not exists (select 1 from public.transactions x where x.merged_into = f.id)
    order by abs(f.date - e.date), f.date, f.id
    limit 1;

    if v_f is not null then
      update public.transactions set status = 'merged', merged_into = v_f where id = e.id;
      if e.category_id is not null then
        update public.transactions
        set category_id = e.category_id, category_source = 'user', kind = e.kind
        where id = v_f and transfer_group is null and category_source is distinct from 'user';
      end if;
      update public.review_items
      set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('auto', 'manual_match')
      where state = 'open' and transaction_id in (v_f, e.id);
    end if;
  end loop;

  insert into public.review_items (user_id, transaction_id, reason, detail)
  select v_uid, e2.id, 'unmatched_manual', jsonb_build_object('candidate_id', (
    select f.id from public.transactions f
    where f.account_id = p_account_id and f.source = 'file' and f.status = 'confirmed'
      and not exists (select 1 from public.transactions x where x.merged_into = f.id)
      and (
        (f.amount = e2.amount and abs(f.date - e2.date) <= 10)
        or (abs(f.date - e2.date) <= 3 and abs(f.amount - e2.amount) <= 0.1 * abs(e2.amount))
      )
    order by abs(f.date - e2.date), abs(f.amount - e2.amount)
    limit 1
  ))
  from public.transactions e2
  where e2.account_id = p_account_id and e2.source = 'manual' and e2.status = 'provisional' and e2.mirror_of is null
    and v_acc.data_through is not null and v_acc.data_through >= e2.date + 3
    and not exists (select 1 from public.review_items x where x.transaction_id = e2.id);
end;
$$;

-- Quick-add (UC4). Cash entries are confirmed at once (no file will ever confirm them); entries in a
-- bank account stay provisional until a statement row matches them.
create or replace function public.add_manual_entry(
  p_account_id uuid, p_date date, p_amount numeric, p_description text, p_category_id uuid
) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_acc public.accounts%rowtype;
  v_base public.currency_code;
  v_key text;
  v_merchant uuid;
  v_group public.category_group;
  v_kind public.txn_kind;
  v_id uuid;
  v_status public.txn_status;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_acc from public.accounts where id = p_account_id;
  if not found then raise exception 'account_not_found'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'amount_required'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'invalid_date'; end if;

  select base_currency into v_base from public.settings where user_id = v_uid;
  v_base := coalesce(v_base, 'GTQ');

  v_key := nullif(upper(regexp_replace(trim(coalesce(p_description, '')), '\s+', ' ', 'g')), '');
  if v_key is not null then
    insert into public.merchants (user_id, key, display_name) values (v_uid, v_key, v_key)
    on conflict (user_id, key) do nothing;
    select id into v_merchant from public.merchants where user_id = v_uid and key = v_key;
  end if;

  if p_category_id is not null then
    select "group" into v_group from public.categories
    where id = p_category_id and (user_id is null or user_id = v_uid);
    if v_group is null then raise exception 'category_not_found'; end if;
  end if;
  v_kind := case v_group
    when 'income' then 'income'::public.txn_kind
    when 'transfer' then 'transfer'::public.txn_kind
    else case when p_amount < 0 then 'expense'::public.txn_kind else 'income'::public.txn_kind end
  end;

  insert into public.transactions (
    user_id, account_id, date, amount, currency, amount_base, raw_description, merchant_id,
    category_id, category_source, kind, source, status, fingerprint
  ) values (
    v_uid, p_account_id, p_date, round(p_amount, 2), v_acc.currency,
    public.base_amount(round(p_amount, 2), v_acc.currency, p_date, v_base),
    coalesce(trim(p_description), ''), v_merchant,
    p_category_id, case when p_category_id is null then null else 'user'::public.category_source end,
    v_kind, 'manual',
    case when v_acc.type = 'cash' then 'confirmed'::public.txn_status else 'provisional'::public.txn_status end,
    'manual:' || gen_random_uuid()
  ) returning id into v_id;

  if v_acc.type <> 'cash' then
    perform public.match_manual_entries(p_account_id);
    perform public.reconcile_ledger();
  end if;
  select status into v_status from public.transactions where id = v_id;
  return jsonb_build_object('id', v_id, 'status', v_status);
end;
$$;

create or replace function public.delete_manual_entry(p_id uuid) returns void
language plpgsql security invoker
set search_path = ''
as $$
begin
  delete from public.transactions
  where id = p_id and source = 'manual' and mirror_of is null and hint is null;
  if not found then raise exception 'entry_not_found'; end if;
end;
$$;

-- ============================================================================ cash wallet
create or replace function public.create_cash_wallet() returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select id into v_id from public.accounts where user_id = v_uid and type = 'cash' and currency = 'GTQ' limit 1;
  if v_id is not null then return v_id; end if;

  insert into public.accounts (user_id, institution_id, type, currency, last4, alias, opening_balance, opening_date, start_mode)
  select v_uid, i.id, 'cash', 'GTQ', null, 'Efectivo', 0,
    coalesce((select min(a.opening_date) from public.accounts a where a.user_id = v_uid), current_date), 'balance'
  from public.institutions i where i.key = 'cash'
  returning id into v_id;

  perform public.reconcile_ledger(); -- mirrors the withdrawals already answered as cash
  return v_id;
end;
$$;

-- A cash count (the user's proposal, 30 Nov). Expected = what the wallet should hold. If less is
-- counted, the gap is spending that was not itemized, assigned oldest-first: cash is assumed spent in
-- the month it was withdrawn, and what is still held comes from the latest withdrawals. If more is
-- counted, the surplus is cash from before the wallet was tracked: it raises the starting balance.
create or replace function public.count_cash(p_counted numeric, p_date date default current_date) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_wallet public.accounts%rowtype;
  v_base public.currency_code;
  v_expected numeric(14, 2);
  v_diff numeric(14, 2);
  v_count_id uuid;
  v_unitemized numeric(14, 2);
  v_consumed numeric(14, 2);
  v_pos numeric(14, 2) := 0;
  v_from numeric(14, 2);
  v_to numeric(14, 2);
  v_rows int := 0;
  r record;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'invalid_amount'; end if;
  select * into v_wallet from public.accounts where user_id = v_uid and type = 'cash' and currency = 'GTQ' limit 1 for update;
  if not found then raise exception 'no_wallet'; end if;
  select base_currency into v_base from public.settings where user_id = v_uid;
  v_base := coalesce(v_base, 'GTQ');

  select v_wallet.opening_balance + coalesce(sum(amount), 0) into v_expected
  from public.transactions
  where account_id = v_wallet.id and status = 'confirmed' and date >= v_wallet.opening_date and date <= p_date;
  v_diff := round(p_counted, 2) - v_expected;

  insert into public.cash_counts (user_id, account_id, date, expected, counted, difference)
  values (v_uid, v_wallet.id, p_date, v_expected, round(p_counted, 2), v_diff)
  returning id into v_count_id;

  if v_diff > 0 then
    update public.accounts set opening_balance = opening_balance + v_diff where id = v_wallet.id;
  elsif v_diff < 0 then
    v_unitemized := -v_diff;
    -- Everything already spent out of the wallet (itemized entries and earlier unitemized gaps).
    select coalesce(sum(-amount), 0) into v_consumed
    from public.transactions
    where account_id = v_wallet.id and status = 'confirmed' and amount < 0 and date >= v_wallet.opening_date and date <= p_date;

    -- Walk the inflows oldest-first (starting balance, then withdrawals): the new gap covers the
    -- stretch [consumed, consumed + unitemized) of that line.
    for r in
      select null::uuid as id, v_wallet.opening_date as date, v_wallet.opening_balance as amount, 0 as ord
      union all
      select t.id, t.date, t.amount, 1 from public.transactions t
      where t.account_id = v_wallet.id and t.status = 'confirmed' and t.amount > 0
        and t.date >= v_wallet.opening_date and t.date <= p_date
      order by ord, date, id
    loop
      v_from := greatest(v_pos, v_consumed);
      v_to := least(v_pos + r.amount, v_consumed + v_unitemized);
      if v_to > v_from then
        insert into public.transactions (
          user_id, account_id, date, amount, currency, amount_base, raw_description, kind, source, status, fingerprint, hint
        ) values (
          v_uid, v_wallet.id, case when r.id is null then p_date else r.date end, -(v_to - v_from), 'GTQ',
          public.base_amount(-(v_to - v_from), 'GTQ', case when r.id is null then p_date else r.date end, v_base),
          'Efectivo sin detallar', 'expense', 'manual', 'confirmed',
          'unitemized:' || v_count_id || ':' || coalesce(r.id::text, 'opening'), 'cash_unitemized'
        );
        v_rows := v_rows + 1;
      end if;
      v_pos := v_pos + r.amount;
    end loop;

    -- More recorded spending than cash ever entered (should not happen): the rest is dated today.
    if v_consumed + v_unitemized > v_pos then
      v_to := v_consumed + v_unitemized - greatest(v_pos, v_consumed);
      insert into public.transactions (
        user_id, account_id, date, amount, currency, amount_base, raw_description, kind, source, status, fingerprint, hint
      ) values (
        v_uid, v_wallet.id, p_date, -v_to, 'GTQ', public.base_amount(-v_to, 'GTQ', p_date, v_base),
        'Efectivo sin detallar', 'expense', 'manual', 'confirmed', 'unitemized:' || v_count_id || ':rest', 'cash_unitemized'
      );
      v_rows := v_rows + 1;
    end if;
  end if;

  return jsonb_build_object('expected', v_expected, 'counted', round(p_counted, 2), 'difference', v_diff, 'unitemized_rows', v_rows);
end;
$$;

-- ============================================================================ classify and pair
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
  s record;
  v_rate numeric;
  v_paired int := 0;
  v_group uuid;
  v_wallet uuid;
  v_cat_card uuid;
  v_cat_between uuid;
  v_cat_salary uuid;
  v_cat_cash uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select own_name_patterns into v_patterns from public.settings where user_id = v_uid;
  v_patterns := coalesce(v_patterns, '{}');
  select id into v_cat_card from public.categories where key = 'card_payment' and user_id is null;
  select id into v_cat_between from public.categories where key = 'between_accounts' and user_id is null;
  select id into v_cat_salary from public.categories where key = 'salary' and user_id is null;
  select id into v_cat_cash from public.categories where key = 'cash_withdrawal' and user_id is null;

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

  -- 4. Cash withdrawals move money into the GTQ cash wallet: each gets its mirror there.
  select id into v_wallet from public.accounts where user_id = v_uid and type = 'cash' and currency = 'GTQ' order by created_at limit 1;
  if v_wallet is not null then
    for s in
      select t.id, t.date, t.amount, t.amount_base, t.raw_description, t.transfer_group
      from public.transactions t
      where t.user_id = v_uid and t.category_id = v_cat_cash and t.status = 'confirmed' and t.amount < 0
        and t.currency = 'GTQ' and t.account_id <> v_wallet and t.mirror_of is null
        and not exists (select 1 from public.transactions mx where mx.mirror_of = t.id)
    loop
      v_group := coalesce(s.transfer_group, gen_random_uuid());
      insert into public.transactions (
        user_id, account_id, date, amount, currency, amount_base, raw_description, kind, source, status,
        fingerprint, transfer_group, mirror_of, category_id, category_source
      ) values (
        v_uid, v_wallet, s.date, -s.amount, 'GTQ', -s.amount_base, s.raw_description, 'transfer', 'manual', 'confirmed',
        'mirror:' || s.id, v_group, s.id, v_cat_cash, 'rule'
      );
      update public.transactions set transfer_group = v_group, kind = 'transfer' where id = s.id;
    end loop;
  end if;

  -- 5. Pair: an outflow from a non-card account with an inflow into another account of the user,
  --    within 3 days, same amount (or within 3% at the Banguat rate when the currencies differ).
  --    Cash withdrawals are left out: their counterpart is the wallet.
  for o in
    select t.* from public.transactions t join public.accounts a on a.id = t.account_id
    where t.user_id = v_uid and t.status = 'confirmed' and t.transfer_group is null
      and t.amount < 0 and t.kind in ('transfer', 'pending_pairing') and a.type not in ('credit_card', 'cash')
      and t.category_id is distinct from v_cat_cash
    order by t.date, t.id
  loop
    select rate into v_rate from public.exchange_rates
    where currency = 'USD' and date <= o.date order by date desc limit 1;

    select i.id, i.account_id, i.date, ia.type as account_type into m
    from public.transactions i join public.accounts ia on ia.id = i.account_id
    where i.user_id = v_uid and i.status = 'confirmed' and i.transfer_group is null
      and i.amount > 0 and i.kind in ('transfer', 'pending_pairing')
      and i.account_id <> o.account_id and ia.type <> 'cash'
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

  -- 6. Close review items the ledger has since answered: paired, or decided by the user elsewhere
  --    (a matching manual entry, a remembered rule).
  update public.review_items ri
  set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('auto', 'paired')
  from public.transactions t
  where ri.user_id = v_uid and ri.state = 'open' and t.id = ri.transaction_id and t.transfer_group is not null
    and ri.reason <> 'near_miss';

  -- 7. Unpaired once waiting cannot help: own-name credit -> salary; DEBITO ACH -> asked.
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
    and t.category_source = 'rule' and t.hint is null and t.category_id is distinct from v_cat_cash
    and public.transfer_counterpart_covered(t.account_id, t.date, t.category_id)
    and not exists (select 1 from public.review_items x where x.transaction_id = t.id and x.reason = 'unpaired_transfer');

  -- 8. A round debit (multiple of Q100) from checking, written as a place and a city with no
  --    MERCHANT\ADDRESS part, at a merchant no rule knows: the shape of an ATM withdrawal.
  insert into public.review_items (user_id, transaction_id, reason)
  select v_uid, t.id, 'possible_cash'
  from public.transactions t join public.accounts a on a.id = t.account_id
  where t.user_id = v_uid and a.type = 'checking' and t.status = 'confirmed' and t.source = 'file'
    and t.kind = 'expense' and t.category_id is null and t.category_source is null
    and t.amount <= -100 and mod(t.amount, 100) = 0
    and position(E'\\' in t.raw_description) = 0
    and not exists (select 1 from public.review_items x where x.transaction_id = t.id);

  -- 9. Savings accounts are expected to receive deposits only (SDD #23): any other debit is asked.
  insert into public.review_items (user_id, transaction_id, reason)
  select v_uid, t.id, 'unexpected_debit'
  from public.transactions t join public.accounts a on a.id = t.account_id
  where t.user_id = v_uid and a.type = 'savings' and t.status = 'confirmed' and t.source = 'file'
    and t.amount < 0 and t.hint is null and t.transfer_group is null
    and t.kind = 'expense' and t.category_source is null
    and not exists (select 1 from public.review_items x where x.transaction_id = t.id);

  -- 10. Anything the user has now decided (category_source = user) needs no question.
  update public.review_items ri
  set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('auto', 'decided')
  from public.transactions t
  where ri.user_id = v_uid and ri.state = 'open' and t.id = ri.transaction_id and t.category_source = 'user'
    and ri.reason in ('unknown_ach', 'possible_cash', 'unexpected_debit', 'unpaired_transfer');

  return jsonb_build_object('paired', v_paired);
end;
$$;

-- ============================================================================ review answers
-- p_choice: cash_withdrawal | between_accounts | payment_person | expense | income | salary
--           near_miss: same | different
--           unmatched_manual: merge_candidate | move_to_cash | delete | keep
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
  v_wallet uuid;
  v_candidate uuid;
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

  if v_item.reason = 'unmatched_manual' then
    update public.review_items set state = 'resolved', resolved_at = now(), resolution = jsonb_build_object('choice', p_choice)
    where id = p_item_id;
    if p_choice = 'delete' then
      delete from public.transactions where id = v_tx.id;
    elsif p_choice = 'move_to_cash' then
      select id into v_wallet from public.accounts where user_id = v_uid and type = 'cash' and currency = v_tx.currency limit 1;
      if v_wallet is null then raise exception 'no_wallet'; end if;
      update public.transactions set account_id = v_wallet, status = 'confirmed' where id = v_tx.id;
    elsif p_choice = 'merge_candidate' then
      v_candidate := (v_item.detail ->> 'candidate_id')::uuid;
      if v_candidate is null then raise exception 'no_candidate'; end if;
      update public.transactions set status = 'merged', merged_into = v_candidate where id = v_tx.id;
      if v_tx.category_id is not null then
        update public.transactions set category_id = v_tx.category_id, category_source = 'user', kind = v_tx.kind
        where id = v_candidate and transfer_group is null;
      end if;
    elsif p_choice <> 'keep' then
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
  where ri.user_id = v_uid and ri.state = 'open' and ri.reason in ('possible_cash', 'unknown_ach', 'unexpected_debit')
    and t.id = ri.transaction_id and t.category_source = 'rule' and t.category_id is not null;
  return jsonb_build_object('ok', true);
end;
$$;

-- ============================================================================ import_statement v3
-- Same as v2, plus: an account started from a balance ignores statement rows before its start (R16),
-- and manual entries are matched before the ledger is reclassified.
create or replace function public.import_statement(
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
  v_ignored int := 0;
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

  -- 1b. Started from a balance (R16): a statement that straddles the start keeps only the rows from
  --     the start onward, and reconciles from the balance the user entered.
  if v_account.start_mode = 'balance' and v_account.opening_date is not null
     and v_period_start < v_account.opening_date and v_period_end >= v_account.opening_date then
    delete from pg_temp._import_rows where ledger_date < v_account.opening_date;
    get diagnostics v_ignored = row_count;
    v_opening := v_account.opening_balance;
    v_period_start := v_account.opening_date;
  end if;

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

    -- 7. Waivable card interest, manual entries, then classification, pairing and the review queue.
    perform public.settle_waivable(p_account_id);
    perform public.match_manual_entries(p_account_id);
    perform public.reconcile_ledger();
  end if;

  return jsonb_build_object(
    'status', v_status,
    'import_id', v_import_id,
    'rows_in_file', v_rows_in_file,
    'rows_before_start', v_ignored,
    'added', v_added,
    'duplicates', v_dupes,
    'held', v_held,
    'difference', v_closing - (v_opening + v_sum),
    'problems', to_jsonb(v_problems)
  );
end;
$$;

revoke all on function public.match_manual_entries(uuid) from public, anon;
grant execute on function public.match_manual_entries(uuid) to authenticated;
revoke all on function public.add_manual_entry(uuid, date, numeric, text, uuid) from public, anon;
grant execute on function public.add_manual_entry(uuid, date, numeric, text, uuid) to authenticated;
revoke all on function public.delete_manual_entry(uuid) from public, anon;
grant execute on function public.delete_manual_entry(uuid) to authenticated;
revoke all on function public.create_cash_wallet() from public, anon;
grant execute on function public.create_cash_wallet() to authenticated;
revoke all on function public.count_cash(numeric, date) from public, anon;
grant execute on function public.count_cash(numeric, date) to authenticated;

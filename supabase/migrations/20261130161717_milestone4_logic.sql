-- Milestone 4, logic part: the categorization cascade (user rules, then seed rules by priority),
-- corrections that teach a merchant rule (UC6), and category editing (R14).

-- ============================================================================ classify and pair
-- Same as milestone 3, with step 2 rebuilt: user rules first, then seed rules by priority, and seed
-- category rules never decide an ATM-shaped debit (it is asked as a possible cash withdrawal) or a
-- credit from the user's own name (it is paired first, R19). Seed transfer rules always apply.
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

  -- 2. Rules: the user's own first, then seed rules by priority; a rule may be limited to one account type.
  with pick as (
    select t.id, (
      select ru.category_id
      from public.rules ru
      join public.categories rc on rc.id = ru.category_id
      where (ru.user_id = v_uid or ru.user_id is null)
        and (ru.account_type is null or ru.account_type = a.type)
        and mk.key ~ ru.pattern
        -- The guards hold back seed *category* rules only; seed transfer rules (CUOTA FONDO,
        -- PAGO TARJETA…) match exact bank wording and always apply, round amount or not.
        and (ru.user_id is not null or rc."group" = 'transfer' or not (
          (a.type = 'checking' and t.amount <= -100 and mod(t.amount, 100) = 0 and position(E'\\' in t.raw_description) = 0)
          or (t.amount > 0 and exists (select 1 from unnest(v_patterns) p where p <> '' and upper(t.raw_description) like '%' || upper(p) || '%'))
        ))
      order by (ru.user_id is null), ru.priority, length(ru.pattern) desc
      limit 1
    ) as category_id
    from public.transactions t
    join public.accounts a on a.id = t.account_id
    join public.merchants mk on mk.id = t.merchant_id
    where t.user_id = v_uid and t.source = 'file' and t.status = 'confirmed' and t.hint is null
      and t.transfer_group is null and t.category_source is null
  )
  update public.transactions t
  set category_id = p.category_id,
      category_source = 'rule',
      kind = case c."group" when 'transfer' then 'transfer'::public.txn_kind
                            when 'income' then 'income'::public.txn_kind
                            else 'expense'::public.txn_kind end
  from pick p
  join public.categories c on c.id = p.category_id
  where t.id = p.id and p.category_id is not null;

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

  -- 6. Close review items the ledger has since answered by pairing.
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
    and t.kind = 'expense' and t.category_source is null and t.category_id is null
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

-- ============================================================================ corrections (UC6)
-- Sets one movement's category. With p_apply_to_merchant, the answer becomes the user's rule for
-- that merchant: every other movement of it that the user has not set by hand follows, now and in
-- future imports. Transfers, pending pairs and waivable rows are decided elsewhere.
create or replace function public.set_category(p_transaction_id uuid, p_category_id uuid, p_apply_to_merchant boolean default true)
returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_group public.category_group;
  v_key text;
  v_pattern text;
  v_count int := 1;
begin
  select * into v_tx from public.transactions where id = p_transaction_id for update;
  if not found then raise exception 'transaction_not_found'; end if;
  if v_tx.transfer_group is not null or v_tx.kind in ('transfer', 'pending_pairing') or v_tx.hint is not null
     or v_tx.status in ('held', 'merged') then
    raise exception 'not_categorizable';
  end if;
  if p_category_id is not null then
    select "group" into v_group from public.my_categories where id = p_category_id;
    if v_group is null then raise exception 'category_not_found'; end if;
    if v_group = 'transfer' then raise exception 'transfers_are_answered_in_review'; end if;
  end if;

  update public.transactions
  set category_id = p_category_id,
      category_source = case when p_category_id is null then null else 'user'::public.category_source end,
      kind = case
        when p_category_id is null then case when amount < 0 then 'expense'::public.txn_kind else 'income'::public.txn_kind end
        when v_group = 'income' then 'income'::public.txn_kind
        else 'expense'::public.txn_kind  -- a refund lowers its category; it is not income
      end
  where id = p_transaction_id;

  if p_apply_to_merchant and p_category_id is not null and v_tx.merchant_id is not null then
    select key into v_key from public.merchants where id = v_tx.merchant_id;
    if v_key is not null and v_key <> '' and v_key <> 'DEBITO ACH' then
      v_pattern := '^' || regexp_replace(v_key, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '$';
      delete from public.rules where user_id = v_uid and pattern = v_pattern;
      insert into public.rules (user_id, pattern, category_id, created_from, priority)
      values (v_uid, v_pattern, p_category_id, 'user', 10);
    end if;
  end if;

  perform public.reconcile_ledger();
  if p_apply_to_merchant and v_tx.merchant_id is not null then
    select count(*) into v_count from public.transactions
    where user_id = v_uid and merchant_id = v_tx.merchant_id and category_id is not distinct from p_category_id;
  end if;
  return jsonb_build_object('applied', v_count);
end;
$$;

-- ============================================================================ category editing (R14)
-- Creates (p_id null) or edits a category. Defaults are edited through the user's settings; the
-- user's own categories directly. Transfer categories can only be renamed; income stays income;
-- spending categories move between essential and discretionary.
create or replace function public.save_category(
  p_id uuid, p_name_es text, p_name_en text, p_group public.category_group, p_hidden boolean
) returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cat public.categories%rowtype;
  v_id uuid;
  v_es text := nullif(trim(p_name_es), '');
  v_en text := nullif(trim(p_name_en), '');
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if v_es is null or v_en is null then raise exception 'names_required'; end if;

  if p_id is null then
    if p_group not in ('essential', 'discretionary', 'income') then raise exception 'invalid_group'; end if;
    insert into public.categories (user_id, key, name_es, name_en, "group", hidden, sort)
    values (v_uid, 'custom_' || substr(md5(random()::text), 1, 10), v_es, v_en, p_group, coalesce(p_hidden, false), 500)
    returning id into v_id;
    return v_id;
  end if;

  select * into v_cat from public.categories where id = p_id and (user_id is null or user_id = v_uid);
  if not found then raise exception 'category_not_found'; end if;
  if v_cat."group" = 'transfer' and (p_group <> 'transfer' or coalesce(p_hidden, false)) then
    raise exception 'transfer_categories_can_only_be_renamed';
  end if;
  if v_cat."group" = 'income' and p_group <> 'income' then raise exception 'income_stays_income'; end if;
  if v_cat."group" in ('essential', 'discretionary') and p_group not in ('essential', 'discretionary') then
    raise exception 'spending_stays_spending';
  end if;

  if v_cat.user_id is null then
    insert into public.category_settings (user_id, category_id, name_es, name_en, "group", hidden)
    values (v_uid, p_id, v_es, v_en, p_group, coalesce(p_hidden, false))
    on conflict (user_id, category_id) do update
      set name_es = excluded.name_es, name_en = excluded.name_en, "group" = excluded."group", hidden = excluded.hidden;
  else
    update public.categories set name_es = v_es, name_en = v_en, "group" = p_group, hidden = coalesce(p_hidden, false)
    where id = p_id;
  end if;
  return p_id;
end;
$$;

-- Deletes one of the user's own categories, moving its movements and rules to p_move_to (or leaving
-- them uncategorized). Default categories are hidden, not deleted.
create or replace function public.delete_category(p_id uuid, p_move_to uuid) returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cat public.categories%rowtype;
  v_target_group public.category_group;
begin
  select * into v_cat from public.categories where id = p_id and user_id = v_uid;
  if not found then raise exception 'only_your_own_categories_can_be_deleted'; end if;
  if p_move_to is not null then
    select "group" into v_target_group from public.my_categories where id = p_move_to;
    if v_target_group is null or v_target_group = 'transfer'
       or (v_cat."group" = 'income') <> (v_target_group = 'income') then
      raise exception 'invalid_target_category';
    end if;
    update public.transactions set category_id = p_move_to where user_id = v_uid and category_id = p_id;
    update public.rules set category_id = p_move_to where user_id = v_uid and category_id = p_id;
  else
    update public.transactions set category_id = null, category_source = null where user_id = v_uid and category_id = p_id;
  end if;
  delete from public.categories where id = p_id;
  perform public.reconcile_ledger();
end;
$$;

revoke all on function public.set_category(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_category(uuid, uuid, boolean) to authenticated;
revoke all on function public.save_category(uuid, text, text, public.category_group, boolean) from public, anon;
grant execute on function public.save_category(uuid, text, text, public.category_group, boolean) to authenticated;
revoke all on function public.delete_category(uuid, uuid) from public, anon;
grant execute on function public.delete_category(uuid, uuid) to authenticated;

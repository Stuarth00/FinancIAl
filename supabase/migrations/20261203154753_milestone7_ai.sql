-- Milestone 7: the AI layer's place in the database (SDD §8). The model's answers are stored on the
-- merchant (one call per merchant, once) and enter the categorization cascade after the rules; every
-- monthly report keeps the exact packet the model received and its answer, in insights.

-- ============================================================================ merchants
alter table public.merchants
  add column ai_category_id uuid references public.categories (id) on delete set null,
  add column ai_checked_at timestamptz;

-- Stores the model's answers for this user's merchants: a category key, or null when it was unsure
-- (then the merchant is left for the user; a wrong category is worse than an empty one). Only
-- spending and income categories are accepted. Then the ledger is reclassified.
create or replace function public.store_ai_categories(p_results jsonb) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_stored int := 0;
  v_unsure int := 0;
  r record;
  v_cat uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  for r in select x ->> 'merchant' as merchant, nullif(x ->> 'category', '') as category from jsonb_array_elements(p_results) x loop
    v_cat := null;
    if r.category is not null then
      select c.id into v_cat from public.my_categories c
      where c.key = r.category and c."group" in ('essential', 'discretionary', 'income');
    end if;
    update public.merchants set ai_category_id = v_cat, ai_checked_at = now()
    where user_id = v_uid and key = r.merchant;
    if found then
      if v_cat is null then v_unsure := v_unsure + 1; else v_stored := v_stored + 1; end if;
    end if;
  end loop;
  perform public.reconcile_ledger();
  return jsonb_build_object('categorized', v_stored, 'unsure', v_unsure);
end;
$$;

-- Merchants worth asking the model about: they have uncategorized spending, no rule covers them,
-- and they were never asked. Which of these may be sent is decided in code (redaction).
create or replace function public.ai_merchant_candidates() returns table (merchant text, movements int)
language sql stable security invoker
set search_path = ''
as $$
  select m.key, count(*)::int
  from public.transactions t
  join public.merchants m on m.id = t.merchant_id
  where t.user_id = (select auth.uid()) and t.status = 'confirmed' and t.kind = 'expense'
    and t.category_id is null and t.hint is null and m.ai_checked_at is null
    and not exists (select 1 from public.review_items r where r.transaction_id = t.id and r.state = 'open')
  group by m.key
  order by count(*) desc, m.key
  limit 200;
$$;

-- ============================================================================ classify and pair
-- Same as milestone 4, with step 2 adding the merchant's AI category after the rules.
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
  --    No rule: the merchant's AI category (SDD §7, step 3 of the cascade), stored once per merchant.
  --    The guards hold back seed category rules and AI answers alike: an ATM-shaped debit is asked as
  --    a possible cash withdrawal, and a credit from the user's own name is paired first.
  with pick as (
    select t.id,
      (
        select ru.category_id
        from public.rules ru
        join public.categories rc on rc.id = ru.category_id
        where (ru.user_id = v_uid or ru.user_id is null)
          and (ru.account_type is null or ru.account_type = a.type)
          and mk.key ~ ru.pattern
          -- Seed transfer rules (CUOTA FONDO, PAGO TARJETA…) match exact bank wording and always apply.
          and (ru.user_id is not null or rc."group" = 'transfer' or not (
            (a.type = 'checking' and t.amount <= -100 and mod(t.amount, 100) = 0 and position(E'\\' in t.raw_description) = 0)
            or (t.amount > 0 and exists (select 1 from unnest(v_patterns) p where p <> '' and upper(t.raw_description) like '%' || upper(p) || '%'))
          ))
        order by (ru.user_id is null), ru.priority, length(ru.pattern) desc
        limit 1
      ) as rule_category,
      case when mk.ai_category_id is not null and not (
          (a.type = 'checking' and t.amount <= -100 and mod(t.amount, 100) = 0 and position(E'\\' in t.raw_description) = 0)
          or (t.amount > 0 and exists (select 1 from unnest(v_patterns) p where p <> '' and upper(t.raw_description) like '%' || upper(p) || '%'))
        ) then mk.ai_category_id end as ai_category
    from public.transactions t
    join public.accounts a on a.id = t.account_id
    join public.merchants mk on mk.id = t.merchant_id
    where t.user_id = v_uid and t.source = 'file' and t.status = 'confirmed' and t.hint is null
      and t.transfer_group is null and t.category_source is null
  )
  update public.transactions t
  set category_id = coalesce(p.rule_category, p.ai_category),
      category_source = case when p.rule_category is not null then 'rule'::public.category_source else 'ai'::public.category_source end,
      kind = case c."group" when 'transfer' then 'transfer'::public.txn_kind
                            when 'income' then 'income'::public.txn_kind
                            else 'expense'::public.txn_kind end
  from pick p
  join public.categories c on c.id = coalesce(p.rule_category, p.ai_category)
  where t.id = p.id and coalesce(p.rule_category, p.ai_category) is not null
    -- an AI answer only ever files spending or income, never a transfer
    and (p.rule_category is not null or c."group" <> 'transfer');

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

revoke all on function public.store_ai_categories(jsonb) from public, anon;
grant execute on function public.store_ai_categories(jsonb) to authenticated;
revoke all on function public.ai_merchant_candidates() from public, anon;
grant execute on function public.ai_merchant_candidates() to authenticated;

-- Milestone 6: the rows pattern analysis reads (ant-spends, recurring charges, unusual months,
-- unitemized cash; SDD §7), and merchant keys without a leading symbol.

-- ============================================================================ merchant keys
-- "*TIGO GUATEMALA" and "TIGO GUATEMALA" are one merchant (the same rule the adapters now apply):
-- existing keys that start with a symbol are merged into the cleaned key, and row keys built from
-- the merchant (rows without a bank reference) follow.
do $$
declare
  r record;
  v_new text;
  v_target uuid;
begin
  for r in select id, user_id, key from public.merchants where key ~ '^[^A-Z0-9]' loop
    v_new := regexp_replace(r.key, '^[^A-Z0-9]+', '');
    continue when length(v_new) < 3;
    insert into public.merchants (user_id, key, display_name) values (r.user_id, v_new, v_new)
    on conflict (user_id, key) do nothing;
    select id into v_target from public.merchants where user_id = r.user_id and key = v_new;
    update public.transactions
    set merchant_id = v_target,
        fingerprint = case when fingerprint like 'k:%' then 'k:' || date::text || '|' || amount::text || '|' || v_new else fingerprint end
    where merchant_id = r.id;
    -- A rule the user made for the old key keeps working for the new one.
    update public.rules
    set pattern = '^' || regexp_replace(v_new, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '$'
    where user_id = r.user_id and pattern = '^' || regexp_replace(r.key, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '$';
    delete from public.merchants where id = r.id;
  end loop;
end;
$$;

-- ============================================================================ analysis rows
-- Confirmed spending and income, in the base currency, with what pattern analysis needs to group
-- and to link every finding back to its movements. Same inclusion as monthly_totals: transfers,
-- waivable, held, merged and provisional rows are out, and so is anything waiting in the review
-- queue. Cash withdrawals into the wallet come separately (they are transfers).
drop function if exists public.analysis_rows(date, date);
create function public.analysis_rows(p_from date, p_to date)
returns table (
  id uuid,
  account_id uuid,
  date date,
  amount_base numeric,
  kind public.txn_kind,
  category_id uuid,
  category_group public.category_group,
  merchant_key text,
  description text,
  account_alias text,
  installment boolean,
  hint text
)
language sql stable security invoker
set search_path = ''
as $$
  select
    t.id,
    t.account_id,
    t.date,
    t.amount_base,
    case when t.kind = 'fee' then 'expense'::public.txn_kind else t.kind end,
    t.category_id,
    c."group",
    coalesce(m.key, upper(t.raw_description)),
    t.raw_description,
    a.alias,
    t.installment_n is not null,
    t.hint
  from public.transactions t
  join public.accounts a on a.id = t.account_id
  left join public.merchants m on m.id = t.merchant_id
  left join public.my_categories c on c.id = t.category_id
  where t.user_id = (select auth.uid())
    and t.date between p_from and p_to
    and t.status = 'confirmed'
    and t.kind in ('expense', 'income', 'fee')
    and t.amount_base is not null
    and not exists (select 1 from public.review_items r where r.transaction_id = t.id and r.state = 'open')
  order by t.date, t.id;
$$;

revoke all on function public.analysis_rows(date, date) from public, anon;
grant execute on function public.analysis_rows(date, date) to authenticated;

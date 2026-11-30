-- Preferences: language and base currency. Changing the base currency recalculates amount_base for
-- every transaction at the Banguat rate of its date (the last published rate on or before that day).
-- Rows with no rate available keep an empty amount_base until rates are loaded.

create function public.base_amount(p_amount numeric, p_currency public.currency_code, p_date date, p_base public.currency_code)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when p_currency = p_base then p_amount
    when p_base = 'GTQ' then round(p_amount * r.rate, 2)  -- USD row, GTQ base
    else round(p_amount / r.rate, 2)                      -- GTQ row, USD base
  end
  from (
    select (
      select rate from public.exchange_rates
      where currency = 'USD' and date <= p_date
      order by date desc
      limit 1
    ) as rate
  ) r;
$$;

create function public.set_preferences(p_language public.app_language, p_base_currency public.currency_code)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.currency_code;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select base_currency into v_old from public.settings where user_id = v_uid for update;

  insert into public.settings (user_id, language, base_currency, updated_at)
  values (v_uid, p_language, p_base_currency, now())
  on conflict (user_id) do update
    set language = excluded.language, base_currency = excluded.base_currency, updated_at = now();

  if v_old is distinct from p_base_currency then
    update public.transactions
    set amount_base = public.base_amount(amount, currency, date, p_base_currency)
    where user_id = v_uid;
  end if;
end;
$$;

revoke all on function public.set_preferences(public.app_language, public.currency_code) from public, anon;
grant execute on function public.set_preferences(public.app_language, public.currency_code) to authenticated;
revoke all on function public.base_amount(numeric, public.currency_code, date, public.currency_code) from public, anon;
grant execute on function public.base_amount(numeric, public.currency_code, date, public.currency_code) to authenticated;

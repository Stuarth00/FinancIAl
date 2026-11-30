-- Milestone 2, schema part: card and fund profiles, transfer rules, own-name patterns, posting dates.

-- A round debit at a merchant with no rule may be a cash withdrawal (SDD section 5, review queue).
alter type public.review_reason add value if not exists 'possible_cash';

-- How the user's own name appears in transfers (R19): a credit carrying it is paired first,
-- and only an unpaired one is salary.
alter table public.settings add column own_name_patterns text[] not null default '{}';

-- What the layout said a row is (waivable_charge, waivable_credit, interest, interest_tax).
alter table public.transactions add column hint text;
create index transactions_hint_idx on public.transactions (account_id, hint) where hint is not null;

-- A rule may apply to one account type only: "PAGO POR INTERNET" is a card payment on the card,
-- not on checking.
alter table public.rules add column account_type public.account_type;
create index rules_user_idx on public.rules (user_id);

-- Savings accounts hold only paired transfers, so by default they do not decide month completeness (R9).
alter table public.accounts alter column gates_completeness drop default;
create function public.default_gates_completeness() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.gates_completeness is null then
    new.gates_completeness := new.type <> 'savings';
  end if;
  return new;
end;
$$;
create trigger accounts_gates_completeness before insert on public.accounts
  for each row execute function public.default_gates_completeness();
update public.accounts set gates_completeness = (type <> 'savings');

insert into public.import_profiles (institution_id, key, doc_type, format, parser_version)
select id, 'gt_card_pdf_v1', 'card_statement', 'pdf', 1 from public.institutions where key = 'gt_continental'
union all
select id, 'gt_fund_pdf_v1', 'fund_statement', 'pdf', 1 from public.institutions where key = 'gt_continental';

-- Seed transfer rules: bank wording for moves between the user's own accounts. Patterns are
-- regular expressions over the merchant key.
insert into public.rules (user_id, pattern, category_id, created_from, account_type)
select null, r.pattern, c.id, 'seed', r.account_type::public.account_type
from (values
  ('^PAGO TARJETA', 'card_payment', 'checking'),
  ('^PAGO (POR )?INTERNET', 'card_payment', 'credit_card'),
  ('^CUOTA FONDO', 'savings', 'checking'),
  ('^CAPITALIZACION INV', 'savings', 'savings')
) as r(pattern, category_key, account_type)
join public.categories c on c.key = r.category_key and c.user_id is null;

-- Balances follow the date a row hits the account: the posting date on cards.
create or replace view public.account_balances with (security_invoker = on) as
select
  a.id as account_id,
  a.data_through,
  a.opening_balance + coalesce((
    select sum(t.amount)
    from public.transactions t
    where t.account_id = a.id
      and t.status in ('confirmed', 'waivable')
      and coalesce(t.posting_date, t.date) >= a.opening_date
      and coalesce(t.posting_date, t.date) <= a.data_through
  ), 0) as balance
from public.accounts a;

-- Milestone 4, data part: per-user category settings, seed categorization rules, merchant keys
-- without per-charge IDs.

-- ============================================================================ category settings
-- The default list is shared and read-only; a user's renames, group moves and hidden flags live
-- here, keyed by the category, so rules and history keep pointing at the same id (SDD section 7).
create table public.category_settings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  name_es text,
  name_en text,
  "group" public.category_group,
  hidden boolean,
  primary key (user_id, category_id)
);
alter table public.category_settings enable row level security;
create policy "own rows" on public.category_settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The categories as this user sees them: defaults with their settings applied, plus their own.
create view public.my_categories with (security_invoker = on) as
select
  c.id,
  c.key,
  c.user_id is null as is_default,
  coalesce(s.name_es, c.name_es) as name_es,
  coalesce(s.name_en, c.name_en) as name_en,
  coalesce(s."group", c."group") as "group",
  coalesce(s.hidden, c.hidden) as hidden,
  c.sort
from public.categories c
left join public.category_settings s on s.category_id = c.id and s.user_id = (select auth.uid())
where c.user_id is null or c.user_id = (select auth.uid());

-- ============================================================================ seed rules
-- Lower priority number wins among seed rules; the user's own rules always come first.
alter table public.rules add column priority int not null default 100;

-- Keyword patterns for obvious cases (SDD section 7), written against the merchant keys of real
-- Guatemalan statements. Regular expressions over the merchant key (upper case, no accents);
-- \m and \M are word boundaries.
insert into public.rules (user_id, pattern, category_id, created_from, account_type, priority)
select null, r.pattern, c.id, 'seed', r.account_type::public.account_type, r.priority
from (values
  ('SPOTIFY|NETFLIX|DISNEY|\mHBO\M|YOUTUBE|APPLE\.COM|ICLOUD|ANTHROPIC|OPENAI|CHATGPT|PRIME VIDEO|PEDIDOSYA PLUS|GOOGLE \*', 'subscriptions', null, 50),
  ('PEDIDOSYA|UBER EATS|\mHUGO\M', 'delivery', null, 60),
  ('UBER RIDES|UBER \*TRIP|\mINDRIVE\M|\mDIDI\M', 'ride_hailing', null, 60),
  ('SUPERMERCADOS? LA TORRE|\mLA TORRE\M|WALMART|\mPAIZ\M|PRICESMART|DESPENSA|LA BODEGONA', 'groceries', null, 100),
  ('STARBUCKS|BARISTA|JUAN VALDEZ|PANADERIA|HELADOS|DUNKIN|MINIMARKET|SUPER 24|TIENDA DE CON', 'coffee_snacks', null, 100),
  ('MCDONALDS|POLLO CAMPERO|BURGER KING|PIZZAS?\M|LITTLE CAESAR|DOMINOS|TACO BELL|WENDYS|SUBWAY|\mKFC\M|SKILLETS|RESTAURANTE|HAMBURGUESAS|CHEF EXPRESS|\mREST\.', 'eating_out', null, 100),
  ('COMBUSTIBLE|GASOLINERA|ESTACION DE SERVICIO|EST\. DE SERV|\mSHELL\M|\mPUMA\M|\mTEXACO\M|PARQUEO|\mPARKING\M|TRANSPORTE|TRANSMETRO', 'fuel_transport', null, 100),
  ('\mTIGO\M|\mCLARO\M', 'phone_internet', null, 100),
  ('FARMACIA|CRUZ VERDE|GALENO|BATRES|HOSPITAL|CLINICA|LABORATORIO', 'health', null, 100),
  ('BARBER|PELUQUERIA|SALON DE BELLEZA|SMART ?FIT|\mGYM\M', 'personal_care', null, 100),
  ('\mSEGUROS?\M', 'insurance', null, 100),
  ('EEGSA|ENERGUATE|EMPAGUA', 'utilities', null, 100),
  ('COMISION|MEMBRESIA|CARGO POR', 'fees_interest', null, 100),
  ('CINEPOLIS|CINEMA|\mSTEAM\M|PLAYSTATION|XBOX|NINTENDO', 'entertainment', null, 100),
  ('\mZARA\M|\mNIKE\M|FABLETICS|SIMAN|CEMACO|DOLLARCITY|MEGAPACA|AMAZON|SHEIN|\mTEMU\M|ALIEXPRESS|\mEPA\M|NOVEX|JOYAS|ALMACEN', 'shopping', null, 100),
  ('UNIVERSIDAD|\mUSAC\M|\mUVG\M|UDEMY|COURSERA|PLATZI|LIBRERIA|\mLIB\.', 'education', null, 100),
  ('AVIANCA|COPA AIR|AIRBNB|BOOKING\.COM|\mHOTEL\M|EXPEDIA', 'travel', null, 100),
  -- A credit from a person (not the user: own-name credits are paired first) is income by default.
  ('^CREDITO ACH ', 'other_income', 'checking', 200)
) as r(pattern, category_key, account_type, priority)
join public.categories c on c.key = r.category_key and c.user_id is null;

-- ============================================================================ merchant keys
-- Merchant keys lose a trailing per-charge ID (SPOTIFY P4869A9C59 -> SPOTIFY), the same rule the
-- adapters now apply. Existing merchants are merged into the cleaned key; row keys built from the
-- merchant (rows without a bank reference) follow.
do $$
declare
  r record;
  v_new text;
  v_target uuid;
begin
  for r in
    select id, user_id, key from public.merchants
    where key ~ '\s(?=[A-Z0-9]*[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,}$'
  loop
    v_new := regexp_replace(r.key, '\s+(?=[A-Z0-9]*[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,}$', '');
    continue when length(v_new) < 3;
    insert into public.merchants (user_id, key, display_name) values (r.user_id, v_new, v_new)
    on conflict (user_id, key) do nothing;
    select id into v_target from public.merchants where user_id = r.user_id and key = v_new;
    update public.transactions
    set merchant_id = v_target,
        fingerprint = case when fingerprint like 'k:%' then 'k:' || date::text || '|' || amount::text || '|' || v_new else fingerprint end
    where merchant_id = r.id;
    delete from public.merchants where id = r.id;
  end loop;
end;
$$;

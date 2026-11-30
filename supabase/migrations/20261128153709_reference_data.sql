-- Shared reference data: banks, coded import profiles and the default category list (SDD section 7).

insert into public.institutions (key, name) values
  ('gt_continental', 'Banco G&T Continental'),
  ('bac', 'BAC Credomatic'),
  ('banco_industrial', 'Banco Industrial'),
  ('cash', 'Efectivo / Cash');

insert into public.import_profiles (institution_id, key, doc_type, format, parser_version)
select id, 'gt_checking_pdf_v1', 'checking_statement', 'pdf', 1 from public.institutions where key = 'gt_continental';

insert into public.categories (key, name_es, name_en, "group", sort) values
  ('groceries',        'Supermercado',             'Groceries',          'essential',     10),
  ('housing',          'Vivienda',                 'Housing',            'essential',     20),
  ('utilities',        'Servicios',                'Utilities',          'essential',     30),
  ('phone_internet',   'Teléfono e internet',      'Phone and internet', 'essential',     40),
  ('fuel_transport',   'Combustible y transporte', 'Fuel and transport', 'essential',     50),
  ('health',           'Salud',                    'Health',             'essential',     60),
  ('education',        'Educación',                'Education',          'essential',     70),
  ('insurance',        'Seguros',                  'Insurance',          'essential',     80),
  ('fees_interest',    'Comisiones e intereses',   'Fees and interest',  'essential',     90),
  ('eating_out',       'Restaurantes',             'Eating out',         'discretionary', 110),
  ('coffee_snacks',    'Café y antojos',           'Coffee and snacks',  'discretionary', 120),
  ('delivery',         'Delivery',                 'Food delivery',      'discretionary', 130),
  ('ride_hailing',     'Transporte por app',       'Ride-hailing',       'discretionary', 140),
  ('subscriptions',    'Suscripciones',            'Subscriptions',      'discretionary', 150),
  ('shopping',         'Compras',                  'Shopping',           'discretionary', 160),
  ('entertainment',    'Entretenimiento',          'Entertainment',      'discretionary', 170),
  ('personal_care',    'Cuidado personal',         'Personal care',      'discretionary', 180),
  ('gifts_donations',  'Regalos y donaciones',     'Gifts and donations','discretionary', 190),
  ('travel',           'Viajes',                   'Travel',             'discretionary', 200),
  ('payments_people',  'Pagos a personas',         'Payments to people', 'discretionary', 210),
  ('salary',           'Salario',                  'Salary',             'income',        310),
  ('interest',         'Intereses',                'Interest',           'income',        320),
  ('other_income',     'Otros ingresos',           'Other income',       'income',        330),
  ('between_accounts', 'Entre mis cuentas',        'Between my accounts','transfer',      410),
  ('card_payment',     'Pago de tarjeta',          'Card payment',       'transfer',      420),
  ('cash_withdrawal',  'Retiro de efectivo',       'Cash withdrawal',    'transfer',      430),
  ('savings',          'Ahorro',                   'Savings',            'transfer',      440);

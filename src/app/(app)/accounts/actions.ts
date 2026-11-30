'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

export type AccountFormState = { error: string | null; ok: boolean };

// The cash wallet is created from the Cash page, never here.
const TYPES = ['checking', 'savings', 'credit_card'] as const;
const CURRENCIES = ['GTQ', 'USD'] as const;
type AccountType = (typeof TYPES)[number];

function localDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function createAccount(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const { supabase } = await requireSession();
  const institutionId = String(formData.get('institution_id') ?? '');
  const type = String(formData.get('type') ?? '') as AccountType;
  const currency = String(formData.get('currency') ?? '') as (typeof CURRENCIES)[number];
  const last4 = String(formData.get('last4') ?? '').replace(/\D/g, '');
  const alias = String(formData.get('alias') ?? '').trim();
  const startMode = formData.get('start_mode') === 'balance' ? 'balance' : 'history';
  const balanceText = String(formData.get('start_balance') ?? '').replace(/,/g, '').trim();

  if (!TYPES.includes(type) || !CURRENCIES.includes(currency)) return { error: 'Invalid type or currency', ok: false };
  if (!/^\d{4}$/.test(last4)) return { error: 'Últimos 4 dígitos: exactamente 4 números / Last 4: exactly 4 digits', ok: false };
  if (!alias) return { error: 'Nombre requerido / Name required', ok: false };

  // Start from today's balance (UC2): the balance shown in online banking now already includes
  // today's movements, so the ledger counts from tomorrow. A card's debt is stored negative.
  let start: Record<string, unknown> = { start_mode: 'history' };
  if (startMode === 'balance') {
    if (!/^-?\d{1,9}(\.\d{1,2})?$/.test(balanceText)) return { error: 'Saldo inválido / Invalid balance', ok: false };
    const value = Number(balanceText);
    start = {
      start_mode: 'balance',
      opening_balance: type === 'credit_card' ? -Math.abs(value) : value,
      opening_date: localDate(1),
      data_through: localDate(0),
    };
  }

  const { error } = await supabase.from('accounts').insert({ institution_id: institutionId, type, currency, last4, alias, ...start });
  if (error) return { error: error.code === '23505' ? 'Esa cuenta ya existe / That account already exists' : error.message, ok: false };

  revalidatePath('/accounts');
  revalidatePath('/import');
  revalidatePath('/add');
  return { error: null, ok: true };
}

/** From the importer: creates the account a statement belongs to when it does not exist yet. */
export async function createAccountForStatement(input: {
  institutionKey: string;
  type: AccountType;
  currency: 'GTQ' | 'USD';
  last4: string;
  alias: string;
}): Promise<{ id: string | null; error: string | null }> {
  const { supabase } = await requireSession();
  if (!TYPES.includes(input.type) || !CURRENCIES.includes(input.currency) || !/^\d{4}$/.test(input.last4)) {
    return { id: null, error: 'Invalid account' };
  }
  const { data: inst } = await supabase.from('institutions').select('id').eq('key', input.institutionKey).single();
  if (!inst) return { id: null, error: 'Unknown bank' };
  const { data, error } = await supabase
    .from('accounts')
    .insert({ institution_id: inst.id, type: input.type, currency: input.currency, last4: input.last4, alias: input.alias.slice(0, 60) })
    .select('id')
    .single();
  if (error) return { id: null, error: error.code === '23505' ? 'Esa cuenta ya existe / That account already exists' : error.message };
  revalidatePath('/accounts');
  return { id: data.id as string, error: null };
}

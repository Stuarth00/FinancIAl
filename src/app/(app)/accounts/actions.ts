'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

export type AccountFormState = { error: string | null; ok: boolean };

const TYPES = ['checking', 'savings', 'credit_card', 'cash'] as const;
const CURRENCIES = ['GTQ', 'USD'] as const;

export async function createAccount(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const { supabase } = await requireSession();
  const institutionId = String(formData.get('institution_id') ?? '');
  const type = String(formData.get('type') ?? '') as (typeof TYPES)[number];
  const currency = String(formData.get('currency') ?? '') as (typeof CURRENCIES)[number];
  const last4 = String(formData.get('last4') ?? '').replace(/\D/g, '');
  const alias = String(formData.get('alias') ?? '').trim();

  if (!TYPES.includes(type) || !CURRENCIES.includes(currency)) return { error: 'Invalid type or currency', ok: false };
  if (type !== 'cash' && !/^\d{4}$/.test(last4)) return { error: 'Últimos 4 dígitos: exactamente 4 números / Last 4: exactly 4 digits', ok: false };
  if (!alias) return { error: 'Nombre requerido / Name required', ok: false };

  const { error } = await supabase.from('accounts').insert({
    institution_id: institutionId,
    type,
    currency,
    last4: type === 'cash' ? null : last4,
    alias,
  });
  if (error) return { error: error.code === '23505' ? 'Esa cuenta ya existe / That account already exists' : error.message, ok: false };

  revalidatePath('/accounts');
  revalidatePath('/import');
  return { error: null, ok: true };
}

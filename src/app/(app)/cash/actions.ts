'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

export async function createWallet(): Promise<void> {
  const { supabase } = await requireSession();
  const { error } = await supabase.rpc('create_cash_wallet');
  if (error) throw new Error(error.message);
  revalidatePath('/cash');
  revalidatePath('/add');
  revalidatePath('/accounts');
}

export type CountState = { error: string | null; difference: number | null };

export async function saveCount(_prev: CountState, formData: FormData): Promise<CountState> {
  const { supabase } = await requireSession();
  const text = String(formData.get('counted') ?? '').replace(/,/g, '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) return { error: 'Monto inválido / Invalid amount', difference: null };
  const { data, error } = await supabase.rpc('count_cash', { p_counted: Number(text) });
  if (error) return { error: error.message, difference: null };
  revalidatePath('/cash');
  revalidatePath('/accounts');
  return { error: null, difference: Number((data as { difference: number }).difference) };
}

'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

export type AddState = { error: string | null; status: string | null };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,9}(\.\d{1,2})?$/;

export async function addEntry(_prev: AddState, formData: FormData): Promise<AddState> {
  const { supabase } = await requireSession();
  const accountId = String(formData.get('account_id') ?? '');
  const date = String(formData.get('date') ?? '');
  const direction = formData.get('direction') === 'income' ? 1 : -1;
  const amountText = String(formData.get('amount') ?? '').replace(/,/g, '').trim();
  const categoryId = String(formData.get('category_id') ?? '') || null;
  const description = String(formData.get('description') ?? '').trim().slice(0, 120);

  if (!accountId) return { error: 'Cuenta requerida / Account required', status: null };
  if (!ISO.test(date)) return { error: 'Fecha inválida / Invalid date', status: null };
  if (!AMOUNT.test(amountText) || Number(amountText) === 0) return { error: 'Monto inválido / Invalid amount', status: null };

  const { data, error } = await supabase.rpc('add_manual_entry', {
    p_account_id: accountId,
    p_date: date,
    p_amount: direction * Number(amountText),
    p_description: description,
    p_category_id: categoryId,
  });
  if (error) return { error: error.message, status: null };
  revalidatePath('/add');
  revalidatePath('/cash');
  revalidatePath('/accounts');
  return { error: null, status: (data as { status: string }).status };
}

export async function removeEntry(id: string): Promise<{ error: string | null }> {
  const { supabase } = await requireSession();
  const { error } = await supabase.rpc('delete_manual_entry', { p_id: id });
  if (error) return { error: error.message };
  revalidatePath('/add');
  revalidatePath('/cash');
  revalidatePath('/review');
  return { error: null };
}

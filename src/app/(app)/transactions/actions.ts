'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

export async function setCategory(transactionId: string, categoryId: string | null, applyToMerchant: boolean): Promise<{ error: string | null; applied: number }> {
  const { supabase } = await requireSession();
  const { data, error } = await supabase.rpc('set_category', {
    p_transaction_id: transactionId,
    p_category_id: categoryId,
    p_apply_to_merchant: applyToMerchant,
  });
  if (error) return { error: error.message, applied: 0 };
  revalidatePath('/transactions');
  revalidatePath('/review');
  return { error: null, applied: Number((data as { applied: number }).applied ?? 1) };
}

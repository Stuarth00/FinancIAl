'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

const CHOICES = [
  'cash_withdrawal', 'between_accounts', 'payment_person', 'expense', 'income', 'salary', 'same', 'different',
  'merge_candidate', 'move_to_cash', 'delete', 'keep',
] as const;
export type ReviewChoice = (typeof CHOICES)[number];

export async function answerReview(itemId: string, choice: ReviewChoice, remember: boolean): Promise<{ error: string | null }> {
  const { supabase } = await requireSession();
  if (!CHOICES.includes(choice)) return { error: 'Invalid choice' };
  const { error } = await supabase.rpc('resolve_review', { p_item_id: itemId, p_choice: choice, p_remember: remember });
  if (error) return { error: error.message };
  revalidatePath('/review');
  revalidatePath('/add');
  revalidatePath('/cash');
  revalidatePath('/', 'layout');
  return { error: null };
}

/** Discards a file the database held for review; its held rows go with it. Re-importing it, once fixed, works too. */
export async function discardHeldFile(importId: string): Promise<{ error: string | null }> {
  const { supabase } = await requireSession();
  const { error } = await supabase.from('imports').delete().eq('id', importId).eq('status', 'needs_review');
  if (error) return { error: error.message };
  revalidatePath('/review');
  revalidatePath('/accounts');
  revalidatePath('/', 'layout');
  return { error: null };
}

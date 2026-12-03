'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

const GROUPS = ['essential', 'discretionary', 'income', 'transfer'] as const;
type Group = (typeof GROUPS)[number];

export type CategoryState = { error: string | null; ok: boolean };

export async function saveCategory(_prev: CategoryState, formData: FormData): Promise<CategoryState> {
  const { supabase } = await requireSession();
  const id = String(formData.get('id') ?? '') || null;
  const group = String(formData.get('group') ?? '') as Group;
  if (!GROUPS.includes(group)) return { error: 'Invalid group', ok: false };
  const { error } = await supabase.rpc('save_category', {
    p_id: id,
    p_name_es: String(formData.get('name_es') ?? ''),
    p_name_en: String(formData.get('name_en') ?? ''),
    p_group: group,
    p_hidden: formData.get('hidden') === 'on',
  });
  if (error) return { error: error.message, ok: false };
  revalidatePath('/categories');
  revalidatePath('/transactions');
  revalidatePath('/add');
  return { error: null, ok: true };
}

export async function deleteCategory(_prev: CategoryState, formData: FormData): Promise<CategoryState> {
  const { supabase } = await requireSession();
  const { error } = await supabase.rpc('delete_category', {
    p_id: String(formData.get('id') ?? ''),
    p_move_to: String(formData.get('move_to') ?? '') || null,
  });
  if (error) return { error: error.message, ok: false };
  revalidatePath('/categories');
  revalidatePath('/transactions');
  revalidatePath('/add');
  return { error: null, ok: true };
}

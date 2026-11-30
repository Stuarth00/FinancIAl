'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

export type SettingsState = { error: string | null; ok: boolean };

export async function savePreferences(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { supabase } = await requireSession();
  const language = formData.get('language') === 'en' ? 'en' : 'es';
  const base = formData.get('base_currency') === 'USD' ? 'USD' : 'GTQ';
  const { error } = await supabase.rpc('set_preferences', { p_language: language, p_base_currency: base });
  if (error) return { error: error.message, ok: false };
  revalidatePath('/', 'layout');
  return { error: null, ok: true };
}

'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/session';

export type SettingsState = { error: string | null; ok: boolean };

export async function savePreferences(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { supabase } = await requireSession();
  const language = formData.get('language') === 'en' ? 'en' : 'es';
  const base = formData.get('base_currency') === 'USD' ? 'USD' : 'GTQ';
  const ownNames = String(formData.get('own_names') ?? '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);

  const { error } = await supabase.rpc('set_preferences', { p_language: language, p_base_currency: base });
  if (error) return { error: error.message, ok: false };
  // Re-runs classification and pairing: what counts as salary depends on these names.
  const { error: namesError } = await supabase.rpc('set_own_name_patterns', { p_patterns: ownNames });
  if (namesError) return { error: namesError.message, ok: false };

  revalidatePath('/', 'layout');
  return { error: null, ok: true };
}

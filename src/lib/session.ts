import { redirect } from 'next/navigation';
import { createClient } from './supabase/server';
import { translator, type Lang } from './i18n';

/** Signed-in context for a page or action: the Supabase client, the user id and their preferences. */
export async function requireSession() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub as string | undefined;
  if (!userId) redirect('/login');

  const { data: settings } = await supabase.from('settings').select('language, base_currency').eq('user_id', userId).maybeSingle();
  const lang: Lang = settings?.language === 'en' ? 'en' : 'es';
  const baseCurrency: 'GTQ' | 'USD' = settings?.base_currency === 'USD' ? 'USD' : 'GTQ';
  return { supabase, userId, lang, baseCurrency, t: translator(lang) };
}

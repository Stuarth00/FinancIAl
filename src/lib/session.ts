import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { createClient } from './supabase/server';
import { translator, type Lang } from './i18n';

/** Signed-in context for a page or action: the Supabase client, the user id and their preferences. */
export async function requireSession() {
  // Everything after this needs a real request: getClaims() reads the clock to check token expiry,
  // and every screen is one user's data, never prerendered.
  await connection();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub as string | undefined;
  if (!userId) redirect('/login');

  const { data: settings } = await supabase.from('settings').select('language, base_currency').eq('user_id', userId).maybeSingle();
  const lang: Lang = settings?.language === 'en' ? 'en' : 'es';
  const baseCurrency: 'GTQ' | 'USD' = settings?.base_currency === 'USD' ? 'USD' : 'GTQ';
  return { supabase, userId, lang, baseCurrency, t: translator(lang) };
}

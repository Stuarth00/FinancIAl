import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Calls the AI Edge Function as the signed-in user. The model's key lives only in the function;
 * this server only forwards the user's session token, which the function verifies with Supabase Auth.
 */
export async function callAi<T>(supabase: SupabaseClient, body: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('not_authenticated');
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/ai`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(150_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message ?? json?.error ?? `AI function answered ${res.status}`);
  return json as T;
}

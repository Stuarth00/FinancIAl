'use server';

import { revalidatePath } from 'next/cache';
import { selectMerchantsForAI } from '@/lib/ai/redact';
import { callAi } from '@/lib/server/ai';
import { requireSession } from '@/lib/session';

export type ClassifyState = { error: string | null; categorized: number; unsure: number; sent: number };

/**
 * Step 3 of the categorization cascade (SDD §7): merchants no rule knows go to the model in one
 * batch with the category list. Only merchant names are sent (see redact.ts); each answer is stored
 * on the merchant, so each merchant costs one call, once. When the model is unsure, the merchant is
 * left for the user.
 */
export async function classifyWithAI(): Promise<ClassifyState> {
  const { supabase, userId } = await requireSession();
  const [{ data: candidates }, { data: settings }, { data: categories }] = await Promise.all([
    supabase.rpc('ai_merchant_candidates'),
    supabase.from('settings').select('own_name_patterns').eq('user_id', userId).maybeSingle(),
    supabase.from('my_categories').select('key, name_es, name_en, group, hidden').in('group', ['essential', 'discretionary', 'income']).eq('hidden', false),
  ]);
  const merchants = ((candidates ?? []) as { merchant: string }[]).map((c) => c.merchant);
  const selection = selectMerchantsForAI(merchants, (settings?.own_name_patterns as string[] | null) ?? []);
  if (selection.send.length === 0) return { error: null, categorized: 0, unsure: 0, sent: 0 };

  const list = (categories ?? []).map((c) => ({ key: c.key as string, name: `${c.name_en} / ${c.name_es}`, group: c.group as 'essential' | 'discretionary' | 'income' }));
  const originalOf = new Map(selection.send.map((s) => [s.sent, s.original]));
  try {
    const res = await callAi<{ results: { merchant: string; category: string | null }[] }>(supabase, {
      action: 'classify',
      merchants: selection.send.map((s) => s.sent),
      categories: list,
    });
    const answers = res.results.filter((r) => originalOf.has(r.merchant)).map((r) => ({ merchant: originalOf.get(r.merchant)!, category: r.category }));
    const { data, error } = await supabase.rpc('store_ai_categories', { p_results: answers });
    if (error) return { error: error.message, categorized: 0, unsure: 0, sent: selection.send.length };
    revalidatePath('/transactions');
    revalidatePath('/dashboard');
    const stored = data as { categorized: number; unsure: number };
    return { error: null, categorized: stored.categorized, unsure: stored.unsure, sent: selection.send.length };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), categorized: 0, unsure: 0, sent: selection.send.length };
  }
}

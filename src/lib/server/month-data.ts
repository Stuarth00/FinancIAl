import type { SupabaseClient } from '@supabase/supabase-js';
import { addMonths, monthEnd, monthKey, monthRange, monthState, summarize, trends, type AccountCoverage, type TotalRow } from '../analysis/month';
import { antSpends, recurringCharges, unusualMonth, type Row } from '../analysis/patterns';
import type { PacketInput } from '../ai/report';
import { decimalToCents } from '../money';

/**
 * Everything computed about one month, loaded the same way the dashboard and Habits pages load it,
 * for the monthly report's packet. Code computes every number here; the model only explains them.
 */
export async function loadMonthAnalysis(
  supabase: SupabaseClient,
  lang: 'es' | 'en',
  baseCurrency: 'GTQ' | 'USD',
  month: string,
  today: string,
): Promise<PacketInput> {
  const current = monthKey(today);
  const { data: first } = await supabase.from('transactions').select('date').order('date', { ascending: true }).limit(1).maybeSingle();
  const firstMonth = first ? monthKey(first.date as string) : current;
  const months = monthRange(firstMonth < current ? firstMonth : current, current);

  const [{ data: totals }, { data: coverage }, { data: categories }, { data: raw }, { data: rate }] = await Promise.all([
    supabase.rpc('monthly_totals', { p_from: `${months[0]}-01`, p_to: monthEnd(current) }),
    supabase.rpc('month_coverage', { p_month: `${current}-01` }),
    supabase.from('my_categories').select('id, name_es, name_en'),
    supabase.rpc('analysis_rows', { p_from: `${addMonths(current, -11)}-01`, p_to: today }),
    supabase.from('exchange_rates').select('rate').eq('currency', 'USD').order('date', { ascending: false }).limit(1).maybeSingle(),
  ]);

  const rows: TotalRow[] = ((totals ?? []) as { month: string; bucket: string; category_id: string | null; kind: 'expense' | 'income'; confirmed: number; provisional: number; movements: number; missing_rate: number }[]).map((r) => ({
    month: r.month.slice(0, 7),
    bucket: r.bucket,
    categoryId: r.category_id,
    kind: r.kind,
    confirmed: decimalToCents(r.confirmed),
    provisional: decimalToCents(r.provisional),
    movements: r.movements,
    missingRate: r.missing_rate,
  }));
  const accounts: AccountCoverage[] = ((coverage ?? []) as { account_id: string; alias: string; type: AccountCoverage['type']; currency: 'GTQ' | 'USD'; gates: boolean; opening_date: string | null; data_through: string | null }[]).map((c) => ({
    accountId: c.account_id,
    alias: c.alias,
    type: c.type,
    currency: c.currency,
    gates: c.gates,
    openingDate: c.opening_date,
    dataThrough: c.data_through,
  }));
  const complete = new Set(months.filter((m) => monthState(accounts, m).state === 'complete'));
  const detail: Row[] = ((raw ?? []) as { id: string; account_id: string; date: string; amount_base: number; kind: 'expense' | 'income'; category_id: string | null; category_group: Row['group']; merchant_key: string; description: string; account_alias: string; installment: boolean; hint: string | null }[]).map((r) => ({
    id: r.id,
    accountId: r.account_id,
    date: r.date,
    amount: decimalToCents(r.amount_base),
    kind: r.kind,
    categoryId: r.category_id,
    group: r.category_group,
    merchant: r.merchant_key,
    description: r.description,
    account: r.account_alias,
    installment: r.installment,
    hint: r.hint,
  }));

  const nameOf = new Map((categories ?? []).map((c) => [c.id as string, (lang === 'en' ? c.name_en : c.name_es) as string]));
  const unitemizedName = lang === 'en' ? 'Unitemized cash' : 'Efectivo sin detallar';
  const uncategorizedName = lang === 'en' ? 'Uncategorized' : 'Sin categoría';
  const categoryName = (b: string) => (b === 'unitemized' ? unitemizedName : b === 'uncategorized' ? uncategorizedName : (nameOf.get(b) ?? b));
  const ceiling = baseCurrency === 'USD' && rate?.rate ? Math.round(7500 / Number(rate.rate)) : 7500;
  const summary = summarize(rows, month);

  return {
    month,
    complete: complete.has(month),
    currency: baseCurrency,
    summary,
    trends: trends(rows, month, complete).list,
    ant: antSpends(detail, month, ceiling),
    recurring: recurringCharges(detail, today),
    unusual: unusualMonth(detail, month, complete),
    unitemizedCash: summary.spending.find((b) => b.bucket === 'unitemized')?.amount ?? 0,
    categoryName,
  };
}

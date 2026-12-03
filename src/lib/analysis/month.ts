/**
 * Monthly analysis (SDD §7, UC7 and UC8). Pure functions over the database's monthly totals, so every
 * number on the dashboard is computed here, in code, and can be tested. Amounts are integer cents in
 * the base currency; spending is positive in the results (the ledger stores it negative).
 */

export type Kind = 'expense' | 'income';

/** One row of monthly_totals: a month, a bucket (category id, 'unitemized' or 'uncategorized'), sums. */
export interface TotalRow {
  month: string; // yyyy-mm (first of month in the database)
  bucket: string;
  categoryId: string | null;
  kind: Kind;
  confirmed: number; // cents, signed as in the ledger
  provisional: number;
  movements: number;
  missingRate: number; // rows without a base amount (no exchange rate yet)
}

export interface AccountCoverage {
  accountId: string;
  alias: string;
  type: 'checking' | 'savings' | 'credit_card' | 'cash';
  currency: 'GTQ' | 'USD';
  gates: boolean;
  openingDate: string | null;
  dataThrough: string | null;
}

export type MonthState = 'complete' | 'partial' | 'no_data';

export function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7);
}

export function monthStart(month: string): string {
  return `${month}-01`;
}

export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** Every month from `from` to `to`, inclusive, oldest first. */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 240; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** Does this account's history span the whole month? */
export function covers(a: AccountCoverage, month: string): boolean {
  return !!a.openingDate && !!a.dataThrough && a.openingDate <= monthStart(month) && a.dataThrough >= monthEnd(month);
}

/**
 * A month is complete when every account that gates completeness and has data by then covers it
 * (R9: savings and cash never gate). With no such account active, there is no data to judge.
 */
export function monthState(accounts: AccountCoverage[], month: string): { state: MonthState; missing: AccountCoverage[] } {
  const active = accounts.filter((a) => a.gates && a.openingDate && a.openingDate <= monthEnd(month));
  if (active.length === 0) return { state: 'no_data', missing: [] };
  const missing = active.filter((a) => !covers(a, month));
  return { state: missing.length === 0 ? 'complete' : 'partial', missing };
}

export interface BucketAmount {
  bucket: string;
  categoryId: string | null;
  amount: number; // positive cents
  share: number; // of the month's total for that kind, 0..1
}

export interface MonthSummary {
  income: number;
  expenses: number;
  net: number;
  savingsRate: number | null; // (income - expenses) / income; null without income
  provisionalIncome: number;
  provisionalExpenses: number;
  spending: BucketAmount[]; // largest first
  incomeBy: BucketAmount[];
  missingRate: number;
}

export function summarize(rows: TotalRow[], month: string): MonthSummary {
  const mine = rows.filter((r) => r.month === month);
  const sumBy = (kind: Kind) => {
    const map = new Map<string, { categoryId: string | null; amount: number }>();
    for (const r of mine.filter((x) => x.kind === kind)) {
      const v = map.get(r.bucket) ?? { categoryId: r.categoryId, amount: 0 };
      v.amount += kind === 'expense' ? -r.confirmed : r.confirmed;
      map.set(r.bucket, v);
    }
    const total = [...map.values()].reduce((s, v) => s + v.amount, 0);
    const list = [...map.entries()]
      .map(([bucket, v]) => ({ bucket, categoryId: v.categoryId, amount: v.amount, share: total > 0 ? v.amount / total : 0 }))
      .filter((b) => b.amount !== 0)
      .sort((a, b) => b.amount - a.amount);
    return { total, list };
  };
  const exp = sumBy('expense');
  const inc = sumBy('income');
  const provisionalIncome = mine.filter((r) => r.kind === 'income').reduce((s, r) => s + r.provisional, 0);
  const provisionalExpenses = -mine.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.provisional, 0);
  return {
    income: inc.total,
    expenses: exp.total,
    net: inc.total - exp.total,
    savingsRate: inc.total > 0 ? (inc.total - exp.total) / inc.total : null,
    provisionalIncome,
    provisionalExpenses,
    spending: exp.list,
    incomeBy: inc.list,
    missingRate: mine.reduce((s, r) => s + r.missingRate, 0),
  };
}

export interface CategoryTrend {
  bucket: string;
  categoryId: string | null;
  current: number;
  previous: number | null; // the month before, when that month is complete
  average: number | null; // the 3 complete months before, when there are 3
  changeVsAverage: number | null; // (current - average) / average
}

/**
 * Each spending bucket against its own previous complete months (UC8): the month before and the
 * average of the 3 complete months before the one shown. Incomplete months never enter an average.
 */
export function trends(rows: TotalRow[], month: string, completeMonths: Set<string>): { list: CategoryTrend[]; baseMonths: string[] } {
  const before = [...completeMonths].filter((m) => m < month).sort().reverse();
  const baseMonths = before.slice(0, 3);
  const prevMonth = addMonths(month, -1);
  const spendOf = (m: string) => {
    const map = new Map<string, { categoryId: string | null; amount: number }>();
    for (const r of rows.filter((x) => x.month === m && x.kind === 'expense')) {
      const v = map.get(r.bucket) ?? { categoryId: r.categoryId, amount: 0 };
      v.amount -= r.confirmed;
      map.set(r.bucket, v);
    }
    return map;
  };
  const current = spendOf(month);
  const prev = completeMonths.has(prevMonth) ? spendOf(prevMonth) : null;
  const base = baseMonths.length === 3 ? baseMonths.map(spendOf) : null;

  const buckets = new Set<string>([...current.keys(), ...(base ?? []).flatMap((m) => [...m.keys()])]);
  const list: CategoryTrend[] = [...buckets].map((bucket) => {
    const cur = current.get(bucket)?.amount ?? 0;
    const categoryId = current.get(bucket)?.categoryId ?? base?.find((m) => m.has(bucket))?.get(bucket)?.categoryId ?? null;
    const average = base ? Math.round(base.reduce((s, m) => s + (m.get(bucket)?.amount ?? 0), 0) / 3) : null;
    return {
      bucket,
      categoryId,
      current: cur,
      previous: prev ? (prev.get(bucket)?.amount ?? 0) : null,
      average,
      changeVsAverage: average && average > 0 ? (cur - average) / average : null,
    };
  });
  list.sort((a, b) => b.current - a.current || (b.average ?? 0) - (a.average ?? 0));
  return { list, baseMonths };
}

/** Income and spending per month, for the chart and its table. */
export function monthlySeries(rows: TotalRow[], months: string[]): { month: string; income: number; expenses: number }[] {
  return months.map((m) => {
    const s = summarize(rows, m);
    return { month: m, income: s.income, expenses: s.expenses };
  });
}

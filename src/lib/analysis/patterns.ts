/**
 * Pattern analysis (SDD §7): ant-spends, recurring charges, unusual months and unitemized cash.
 * Pure functions over confirmed rows in the base currency (integer cents, spending negative as in
 * the ledger). Every finding carries the ids of the movements it is made of, so the dashboard can
 * show them: no finding without its transactions (milestone 6, done-when).
 */

export interface Row {
  id: string;
  accountId: string;
  date: string; // yyyy-mm-dd
  amount: number; // cents, base currency, signed
  kind: 'expense' | 'income';
  categoryId: string | null;
  group: 'essential' | 'discretionary' | 'income' | 'transfer' | null;
  merchant: string;
  description: string;
  account: string;
  installment: boolean;
  hint: string | null;
}

const DAY = 86_400_000;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Spending bucket of a row: its category, or unitemized cash, or uncategorized. */
export function bucketOf(r: Row): string {
  return r.categoryId ?? (r.hint === 'cash_unitemized' ? 'unitemized' : 'uncategorized');
}

// ============================================================================ ant-spends
export interface AntHabit {
  type: 'merchant' | 'category';
  key: string; // merchant key or category id
  categoryId: string | null;
  count: number;
  total: number; // positive cents in the month
  average: number;
  yearly: number; // the same month's habit, twelve times
  transactionIds: string[];
}

export interface AntReport {
  ceiling: number;
  habits: AntHabit[]; // largest yearly cost first
  top: AntHabit[]; // the 3 habits where a change pays off most
  antTotal: number;
  discretionaryTotal: number;
  share: number | null; // ant-spends as a share of discretionary spending
}

/**
 * Small, frequent, non-essential purchases (SDD §7): discretionary purchases at or below the
 * ceiling (Q75 by default) that happen 4 or more times in the month at the same merchant; what is
 * left is then grouped by category, again 4 or more.
 */
export function antSpends(rows: Row[], month: string, ceiling: number, minCount = 4): AntReport {
  const inMonth = rows.filter((r) => r.date.startsWith(month) && r.kind === 'expense');
  const discretionaryTotal = -inMonth.filter((r) => r.group === 'discretionary').reduce((s, r) => s + r.amount, 0);
  const small = inMonth.filter((r) => r.group === 'discretionary' && r.amount < 0 && -r.amount <= ceiling && !r.installment);

  const habit = (type: AntHabit['type'], key: string, list: Row[]): AntHabit => {
    const total = -list.reduce((s, r) => s + r.amount, 0);
    const cats = list.map((r) => r.categoryId);
    const categoryId = cats.sort((a, b) => cats.filter((c) => c === b).length - cats.filter((c) => c === a).length)[0] ?? null;
    return { type, key, categoryId, count: list.length, total, average: Math.round(total / list.length), yearly: total * 12, transactionIds: list.map((r) => r.id) };
  };

  const byMerchant = new Map<string, Row[]>();
  for (const r of small) byMerchant.set(r.merchant, [...(byMerchant.get(r.merchant) ?? []), r]);
  const habits: AntHabit[] = [];
  const used = new Set<string>();
  for (const [merchant, list] of byMerchant) {
    if (list.length >= minCount) {
      habits.push(habit('merchant', merchant, list));
      list.forEach((r) => used.add(r.id));
    }
  }
  const byCategory = new Map<string, Row[]>();
  for (const r of small.filter((x) => !used.has(x.id) && x.categoryId)) byCategory.set(r.categoryId!, [...(byCategory.get(r.categoryId!) ?? []), r]);
  for (const [categoryId, list] of byCategory) if (list.length >= minCount) habits.push(habit('category', categoryId, list));

  habits.sort((a, b) => b.yearly - a.yearly);
  const antTotal = habits.reduce((s, h) => s + h.total, 0);
  return { ceiling, habits, top: habits.slice(0, 3), antTotal, discretionaryTotal, share: discretionaryTotal > 0 ? antTotal / discretionaryTotal : null };
}

// ============================================================================ recurring charges
export interface Recurring {
  merchant: string;
  categoryId: string | null;
  amount: number; // latest charge, positive cents
  count: number;
  cadenceDays: number;
  first: string;
  last: string;
  nextExpected: string;
  yearly: number;
  priceChange: { from: number; to: number; date: string } | null;
  stale: boolean; // not seen for two cycles: maybe cancelled
  transactionIds: string[];
}

/**
 * Subscriptions and fixed payments (SDD §7): the same merchant, an amount within 10%, about every
 * 30 days (each gap 20-40 days, median 26-35), seen 3 or more times. Installments are left out. A
 * change above 3% between the last two charges is a price change (smaller drift is the exchange rate
 * on a dollar charge).
 */
export function recurringCharges(rows: Row[], asOf: string): Recurring[] {
  const byMerchant = new Map<string, Row[]>();
  for (const r of rows) {
    if (r.kind !== 'expense' || r.amount >= 0 || r.installment || r.hint) continue;
    byMerchant.set(r.merchant, [...(byMerchant.get(r.merchant) ?? []), r]);
  }
  const monthly = (chain: Row[]) => {
    const gaps = chain.slice(1).map((r, i) => days(chain[i].date, r.date));
    const cadence = median(gaps);
    return chain.length >= 3 && gaps.every((g) => g >= 20 && g <= 40) && cadence >= 26 && cadence <= 35 ? cadence : null;
  };
  const steps = (chain: Row[]) => chain.slice(1).filter((r, i) => Math.abs(-r.amount + chain[i].amount) > 0.1 * -chain[i].amount).length;

  const out: Recurring[] = [];
  for (const [merchant, list] of byMerchant) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    // Every charge of the merchant comes about monthly, with at most one step in price (a price
    // change); otherwise, the charges within 10% of its typical amount (a merchant with the odd
    // extra purchase at another amount).
    let near = sorted;
    let cadence = monthly(sorted);
    if (cadence === null || steps(sorted) > 1) {
      const typical = median(sorted.map((r) => -r.amount));
      near = sorted.filter((r) => Math.abs(-r.amount - typical) <= 0.1 * typical);
      cadence = monthly(near);
    }
    if (cadence === null) continue;

    const last = near[near.length - 1];
    const prev = near[near.length - 2];
    const amount = -last.amount;
    const before = -prev.amount;
    const next = new Date(Date.parse(last.date) + Math.round(cadence) * DAY).toISOString().slice(0, 10);
    out.push({
      merchant,
      categoryId: last.categoryId,
      amount,
      count: near.length,
      cadenceDays: Math.round(cadence),
      first: near[0].date,
      last: last.date,
      nextExpected: next,
      yearly: Math.round((amount * 365) / cadence),
      priceChange: Math.abs(amount - before) > 0.03 * before ? { from: before, to: amount, date: last.date } : null,
      stale: days(last.date, asOf) > 2 * cadence,
      transactionIds: near.map((r) => r.id),
    });
  }
  return out.sort((a, b) => b.yearly - a.yearly);
}

// ============================================================================ unusual months
export interface UnusualFinding {
  bucket: string;
  categoryId: string | null;
  total: number;
  median: number;
  mad: number;
  threshold: number;
  transactionIds: string[];
}

export interface UnusualReport {
  status: 'ok' | 'not_enough_months' | 'month_incomplete';
  monthsAvailable: number; // complete months, including the one examined
  monthsNeeded: number;
  baseMonths: string[];
  findings: UnusualFinding[];
}

/**
 * A category is unusual in a month when its total is above its median plus 2 × the median absolute
 * deviation of the complete months before (SDD §7, 4 months minimum: the month and 3 before). When
 * the past is flat (deviation 0), a 10% margin over the median keeps tiny wobbles from flagging.
 */
export function unusualMonth(rows: Row[], month: string, completeMonths: Set<string>, maxBase = 12): UnusualReport {
  const base = [...completeMonths].filter((m) => m < month).sort().reverse().slice(0, maxBase);
  const available = base.length + (completeMonths.has(month) ? 1 : 0);
  if (!completeMonths.has(month)) return { status: 'month_incomplete', monthsAvailable: available, monthsNeeded: 4, baseMonths: base, findings: [] };
  if (base.length < 3) return { status: 'not_enough_months', monthsAvailable: available, monthsNeeded: 4, baseMonths: base, findings: [] };

  const spend = (m: string) => {
    const map = new Map<string, { total: number; ids: string[]; categoryId: string | null }>();
    for (const r of rows.filter((x) => x.kind === 'expense' && x.date.startsWith(m))) {
      const b = bucketOf(r);
      const v = map.get(b) ?? { total: 0, ids: [], categoryId: r.categoryId };
      v.total -= r.amount;
      v.ids.push(r.id);
      map.set(b, v);
    }
    return map;
  };
  const current = spend(month);
  const past = base.map(spend);
  const findings: UnusualFinding[] = [];
  for (const [bucket, cur] of current) {
    const values = past.map((p) => p.get(bucket)?.total ?? 0);
    const med = median(values);
    const mad = median(values.map((v) => Math.abs(v - med)));
    const threshold = med + Math.max(2 * mad, 0.1 * med);
    if (cur.total > 0 && cur.total > threshold) {
      findings.push({ bucket, categoryId: cur.categoryId, total: cur.total, median: Math.round(med), mad: Math.round(mad), threshold: Math.round(threshold), transactionIds: cur.ids });
    }
  }
  findings.sort((a, b) => b.total - b.threshold - (a.total - a.threshold));
  return { status: 'ok', monthsAvailable: available, monthsNeeded: 4, baseMonths: base, findings };
}

// ============================================================================ unitemized cash
export interface CashMonth {
  month: string;
  withdrawn: number;
  itemized: number;
  unitemized: number;
  withdrawalIds: string[];
  itemizedIds: string[];
  unitemizedIds: string[];
}

/** Cash per month: what went into the wallet, what was logged, and what a count found unlogged. */
export function cashByMonth(rows: Row[], walletId: string, withdrawals: { id: string; date: string; amount: number }[]): CashMonth[] {
  const months = new Map<string, CashMonth>();
  const get = (m: string) => {
    const v = months.get(m) ?? { month: m, withdrawn: 0, itemized: 0, unitemized: 0, withdrawalIds: [], itemizedIds: [], unitemizedIds: [] };
    months.set(m, v);
    return v;
  };
  for (const w of withdrawals) {
    const v = get(w.date.slice(0, 7));
    v.withdrawn += w.amount;
    v.withdrawalIds.push(w.id);
  }
  for (const r of rows.filter((x) => x.accountId === walletId && x.kind === 'expense')) {
    const v = get(r.date.slice(0, 7));
    if (r.hint === 'cash_unitemized') {
      v.unitemized -= r.amount;
      v.unitemizedIds.push(r.id);
    } else {
      v.itemized -= r.amount;
      v.itemizedIds.push(r.id);
    }
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}

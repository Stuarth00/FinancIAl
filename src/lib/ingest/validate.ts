import type { Check, ParsedStatement, Validation } from './types';

/**
 * Reconciliation in the account's own currency. A statement must reconcile to be saved as `ok`;
 * the database function repeats the sum and running-balance checks before saving.
 */
export function validateStatement(s: ParsedStatement): Validation {
  const checks: Check[] = [];
  const sum = s.rows.reduce((acc, r) => acc + r.amount, 0);
  const difference = s.closing - (s.opening + sum);

  checks.push({ name: 'opening_plus_rows_equals_closing', ok: difference === 0, expected: s.closing, actual: s.opening + sum });

  if (s.rows.some((r) => r.balance !== null)) {
    let prev = s.opening;
    let broken = 0;
    let firstBroken: string | undefined;
    for (const r of s.rows) {
      if (r.balance === null) continue;
      if (prev + r.amount !== r.balance) {
        broken++;
        firstBroken ??= `${r.date} ${r.description}`;
      }
      prev = r.balance;
    }
    checks.push({ name: 'running_balance', ok: broken === 0, expected: 0, actual: broken, detail: firstBroken });
    const last = [...s.rows].reverse().find((r) => r.balance !== null);
    if (last) checks.push({ name: 'last_balance_equals_closing', ok: last.balance === s.closing, expected: s.closing, actual: last.balance ?? undefined });
  }

  if (s.declared) {
    const credits = s.rows.filter((r) => r.amount > 0);
    const debits = s.rows.filter((r) => r.amount < 0);
    const creditTotal = credits.reduce((a, r) => a + r.amount, 0);
    const debitTotal = -debits.reduce((a, r) => a + r.amount, 0);
    if (s.declared.creditCount !== null) {
      checks.push({ name: 'credit_count', ok: credits.length === s.declared.creditCount, expected: s.declared.creditCount, actual: credits.length });
    }
    if (s.declared.debitCount !== null) {
      checks.push({ name: 'debit_count', ok: debits.length === s.declared.debitCount, expected: s.declared.debitCount, actual: debits.length });
    }
    checks.push({ name: 'credit_total', ok: creditTotal === s.declared.creditTotal, expected: s.declared.creditTotal, actual: creditTotal });
    checks.push({ name: 'debit_total', ok: debitTotal === s.declared.debitTotal, expected: s.declared.debitTotal, actual: debitTotal });
  }

  // A card statement covers what posted in the cycle; a purchase may predate it.
  for (const r of s.rows) {
    const d = r.postingDate ?? r.date;
    if (d < s.periodStart || d > s.periodEnd) {
      checks.push({ name: 'row_inside_period', ok: false, detail: `${r.date} ${r.description}` });
    }
  }

  return { ok: checks.every((c) => c.ok), checks, difference };
}

/**
 * Milestone 5 end-to-end check against the LOCAL Supabase stack only, with the real files in asset/.
 * Done when (SDD): the current month shows every account's data-through date.
 * Prints totals only, never transaction rows.   npx tsx scripts/integration-m5.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { decodeCsv, detectAdapter, detectCsvAdapter, last4Of } from '../src/lib/ingest/adapters';
import { extractPages, sha256Hex, type PdfJsLike } from '../src/lib/ingest/pdf-text';
import { statementHash, toImportArgs } from '../src/lib/ingest/payload';
import type { ParsedStatement } from '../src/lib/ingest/types';
import { monthState, summarize, type AccountCoverage, type TotalRow } from '../src/lib/analysis/month';
import { centsToDecimal, decimalToCents } from '../src/lib/money';

const env = fs.readFileSync('.env.local', 'utf8');
const URL = env.match(/NEXT_PUBLIC_SUPABASE_URL=(\S+)/)![1];
const KEY = env.match(/PUBLISHABLE_KEY=(\S+)/)![1];
process.env.NEXT_PUBLIC_SUPABASE_URL = URL;
process.env.SUPABASE_SECRET_KEY = env.match(/SUPABASE_SECRET_KEY=(\S+)/)![1];
if (!URL.includes('127.0.0.1')) throw new Error('Local stack only');
const { ensureExchangeRates } = await import('../src/lib/server/exchange-rates');

let failed = 0;
function expect(label: string, cond: boolean, extra = '') {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ` (${extra})` : ''}`);
  if (!cond) failed++;
}

const parts: { s: ParsedStatement; hash: string }[] = [];
for (const f of fs.readdirSync('asset').filter((f) => /\.(pdf|csv)$/i.test(f))) {
  const data = new Uint8Array(fs.readFileSync(path.join('asset', f)));
  const fileHash = await sha256Hex(data);
  const statements = f.toLowerCase().endsWith('.csv')
    ? detectCsvAdapter(decodeCsv(data))!.parse(decodeCsv(data), { downloadedOn: '2026-11-29' })
    : await extractPages(pdfjs as unknown as PdfJsLike, data).then((p) => detectAdapter(p)!.parse(p));
  for (const s of statements) parts.push({ s, hash: await statementHash(fileHash, s, statements.length) });
}
parts.sort((a, b) => a.s.periodStart.localeCompare(b.s.periodStart));
await ensureExchangeRates('2025-12-25', '2026-11-29');

const c = createClient(URL, KEY, { auth: { persistSession: false } });
const { error: suErr } = await c.auth.signUp({ email: `m5-${Date.now()}@example.test`, password: 'test-password-123' });
if (suErr) throw suErr;
await c.rpc('set_own_name_patterns', { p_patterns: ['SALVADORSALVADORCEDR', 'CEDRIC ESTUARDO SALVAD'] });
const inst = Object.fromEntries(((await c.from('institutions').select('id, key')).data ?? []).map((i) => [i.key, i.id]));
const ids: Record<string, string> = {};
for (const [key, institution, type, currency, last4] of [
  ['gt_continental|GTQ|1023', 'gt_continental', 'checking', 'GTQ', '1023'],
  ['gt_continental|GTQ|5478', 'gt_continental', 'credit_card', 'GTQ', '5478'],
  ['gt_continental|USD|5478', 'gt_continental', 'credit_card', 'USD', '5478'],
  ['gt_continental|GTQ|8424', 'gt_continental', 'savings', 'GTQ', '8424'],
  ['bac|GTQ|5898', 'bac', 'savings', 'GTQ', '5898'],
]) {
  const { data, error } = await c.from('accounts').insert({ institution_id: inst[institution], type, currency, last4, alias: key }).select('id').single();
  if (error) throw error;
  ids[key] = data.id;
}
for (const p of parts) {
  const { error } = await c.rpc('import_statement', toImportArgs(ids[`${p.s.institutionKey}|${p.s.currency}|${last4Of(p.s.accountNumber)}`], p.hash, p.s));
  if (error) throw error;
}

const load = async (from: string, to: string): Promise<TotalRow[]> => {
  const { data, error } = await c.rpc('monthly_totals', { p_from: from, p_to: to });
  if (error) throw error;
  return (data as { month: string; bucket: string; category_id: string | null; kind: 'expense' | 'income'; confirmed: number; provisional: number; movements: number; missing_rate: number }[]).map((r) => ({
    month: r.month.slice(0, 7), bucket: r.bucket, categoryId: r.category_id, kind: r.kind,
    confirmed: decimalToCents(r.confirmed), provisional: decimalToCents(r.provisional), movements: r.movements, missingRate: r.missing_rate,
  }));
};
const coverage = async (month: string) => {
  const { data } = await c.rpc('month_coverage', { p_month: `${month}-01` });
  return data as { alias: string; type: string; gates: boolean; opening_date: string | null; data_through: string | null; covers: boolean }[];
};
const asAccounts = (rows: Awaited<ReturnType<typeof coverage>>): AccountCoverage[] =>
  rows.map((r, i) => ({ accountId: String(i), alias: r.alias, type: r.type as AccountCoverage['type'], currency: 'GTQ', gates: r.gates, openingDate: r.opening_date, dataThrough: r.data_through }));

// ---------------------------------------------------------------- completeness
const cov = asAccounts(await coverage('2026-10'));
expect('October is complete: checking and both card sides cover it', monthState(cov, '2026-10').state === 'complete');
expect('August is partial: the card history starts on the 10th', monthState(cov, '2026-08').state === 'partial' && monthState(cov, '2026-08').missing.every((a) => a.alias.includes('5478')));
expect('November is partial: checking runs only through 31 Oct', monthState(cov, '2026-11').missing.some((a) => a.alias.endsWith('1023')));
expect('the fund and BAC never decide completeness', cov.filter((a) => a.alias.includes('8424') || a.alias.includes('5898')).every((a) => !a.gates));

// ---------------------------------------------------------------- October in numbers
const rows = await load('2026-08-01', '2026-12-31');
const oct = summarize(rows, '2026-10');
const { data: rawOct } = await c.from('transactions').select('id, amount_base, kind, status, raw_description, hint').gte('date', '2026-10-01').lte('date', '2026-10-31');
const { data: openReviews } = await c.from('review_items').select('transaction_id').eq('state', 'open');
const waiting = new Set((openReviews ?? []).map((r) => r.transaction_id));
const ind = (rawOct ?? []).filter((t) => t.status === 'confirmed' && !waiting.has(t.id));
const indExp = -ind.filter((t) => t.kind === 'expense' || t.kind === 'fee').reduce((s, t) => s + decimalToCents(t.amount_base), 0);
const indInc = ind.filter((t) => t.kind === 'income').reduce((s, t) => s + decimalToCents(t.amount_base), 0);
console.log(`October: income Q${centsToDecimal(oct.income)}, spending Q${centsToDecimal(oct.expenses)}, net Q${centsToDecimal(oct.net)}, savings rate ${oct.savingsRate === null ? '—' : Math.round(oct.savingsRate * 100) + '%'}`);
expect('code totals match an independent sum of the ledger', oct.expenses === indExp && oct.income === indInc);
const transferWords = /^(PAGO TARJETA|PAGO POR INTERNET|CUOTA FONDO|CAPITALIZACION INV)/i;
expect('rows waiting in Review (the TELUS PRADERA 2 withdrawals) count in no total until answered', (rawOct ?? []).filter((t) => /TELUS PRADERA/.test(t.raw_description)).every((t) => waiting.has(t.id)));
expect('no transfer and no waivable charge enters the totals', !(rawOct ?? []).some((t) => (transferWords.test(t.raw_description) || t.hint?.startsWith('waivable')) && (t.kind === 'expense' || t.kind === 'income' || (t.kind === 'fee' && t.status === 'confirmed'))));
const aug = summarize(rows, '2026-08');
const usdInAug = (await c.from('transactions').select('amount, amount_base').eq('account_id', ids['gt_continental|USD|5478']).lt('amount', 0)).data ?? [];
expect('the $200 USD purchase counts in quetzales at the Banguat rate', usdInAug.length === 1 && Number(usdInAug[0].amount_base) < -1500 && Number(usdInAug[0].amount_base) > -1560 && aug.missingRate === 0, String(usdInAug[0]?.amount_base));

// ---------------------------------------------------------------- the current month
const today = new Date();
const cur = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
const isoToday = `${cur}-${String(today.getDate()).padStart(2, '0')}`;
const { data: catRows } = await c.from('categories').select('id, key').is('user_id', null);
const groceries = catRows!.find((x) => x.key === 'groceries')!.id;
await c.rpc('add_manual_entry', { p_account_id: ids['gt_continental|GTQ|1023'], p_date: isoToday, p_amount: -123.45, p_description: 'Super', p_category_id: groceries });
const now = summarize(await load(`${cur}-01`, `${cur}-28`), cur);
expect('a provisional entry this month is shown apart, not in confirmed spending', now.provisionalExpenses === 12345 && now.expenses === 0);
const curCov = await coverage(cur);
expect('DONE: the current month shows every account\'s data-through date', curCov.length === 5 && curCov.every((a) => !!a.data_through), curCov.map((a) => `${a.alias.split('|').pop()}→${a.data_through}`).join(', '));

// ---------------------------------------------------------------- base currency
await c.rpc('set_preferences', { p_language: 'es', p_base_currency: 'USD' });
const octUsd = summarize(await load('2026-10-01', '2026-10-31'), '2026-10');
const ratio = oct.income / octUsd.income;
expect('switching the base currency to USD recalculates every total (about 7.6 Q per $)', ratio > 7.5 && ratio < 7.75, ratio.toFixed(3));

console.log(failed ? `\n${failed} check(s) failed` : '\nAll milestone 5 checks passed');
process.exit(failed ? 1 : 0);

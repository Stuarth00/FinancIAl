/**
 * Milestone 6 end-to-end check against the LOCAL Supabase stack only, with the real files in asset/.
 * Done when (SDD): every finding links to its transactions.
 * Prints merchants, counts and totals only.   npx tsx scripts/integration-m6.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { decodeCsv, detectAdapter, detectCsvAdapter, last4Of } from '../src/lib/ingest/adapters';
import { extractPages, sha256Hex, type PdfJsLike } from '../src/lib/ingest/pdf-text';
import { statementHash, toImportArgs } from '../src/lib/ingest/payload';
import type { ParsedStatement } from '../src/lib/ingest/types';
import { monthRange, monthState, type AccountCoverage } from '../src/lib/analysis/month';
import { antSpends, cashByMonth, recurringCharges, unusualMonth, type Row } from '../src/lib/analysis/patterns';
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
const { error: suErr } = await c.auth.signUp({ email: `m6-${Date.now()}@example.test`, password: 'test-password-123' });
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

// Cash: the wallet, the ATM questions answered as cash (one per place, remembered), one count.
const wallet = (await c.rpc('create_cash_wallet')).data as string;
const { data: cashQs } = await c.from('review_items').select('id, transactions!inner(merchants(key))').eq('state', 'open').eq('reason', 'possible_cash');
const seen = new Set<string>();
for (const q of (cashQs ?? []) as unknown as { id: string; transactions: { merchants: { key: string } } }[]) {
  if (seen.has(q.transactions.merchants.key)) continue;
  seen.add(q.transactions.merchants.key);
  const { data: open } = await c.from('review_items').select('state').eq('id', q.id).single();
  if (open?.state === 'open') await c.rpc('resolve_review', { p_item_id: q.id, p_choice: 'cash_withdrawal', p_remember: true });
}
await c.rpc('count_cash', { p_counted: 200, p_date: '2026-11-30' });

// ---------------------------------------------------------------- the analysis, as the page runs it
const { data: raw } = await c.rpc('analysis_rows', { p_from: '2026-01-01', p_to: '2026-11-30' });
const rows: Row[] = (raw as { id: string; account_id: string; date: string; amount_base: number; kind: 'expense' | 'income'; category_id: string | null; category_group: Row['group']; merchant_key: string; description: string; account_alias: string; installment: boolean; hint: string | null }[]).map((r) => ({
  id: r.id, accountId: r.account_id, date: r.date, amount: decimalToCents(r.amount_base), kind: r.kind, categoryId: r.category_id, group: r.category_group,
  merchant: r.merchant_key, description: r.description, account: r.account_alias, installment: r.installment, hint: r.hint,
}));
const byId = new Map(rows.map((r) => [r.id, r]));
const { data: cov } = await c.rpc('month_coverage', { p_month: '2026-11-01' });
const accounts: AccountCoverage[] = (cov as { account_id: string; alias: string; type: AccountCoverage['type']; currency: 'GTQ' | 'USD'; gates: boolean; opening_date: string | null; data_through: string | null }[]).map((a) => ({ accountId: a.account_id, alias: a.alias, type: a.type, currency: a.currency, gates: a.gates, openingDate: a.opening_date, dataThrough: a.data_through }));
const complete = new Set(monthRange('2026-01', '2026-11').filter((m) => monthState(accounts, m).state === 'complete'));
expect('complete months are September and October', [...complete].sort().join(',') === '2026-09,2026-10', [...complete].sort().join(','));

const ant = antSpends(rows, '2026-10', 7500);
console.log(`October ant-spends: ${ant.habits.map((h) => `${h.type === 'merchant' ? h.key : 'category'} ${h.count}× Q${centsToDecimal(h.total)} (Q${centsToDecimal(h.yearly)}/yr)`).join('; ')} · ${ant.share === null ? '—' : Math.round(ant.share * 100) + '%'} of discretionary`);
const uber = ant.habits.find((h) => h.key === 'DLC*UBER RIDES');
expect('Uber rides are October\'s biggest ant-spend habit', ant.top[0]?.key === 'DLC*UBER RIDES' && (uber?.count ?? 0) >= 4);
expect('…made only of small discretionary Uber rides in October', !!uber && uber.transactionIds.every((id) => { const r = byId.get(id)!; return r.merchant === 'DLC*UBER RIDES' && r.date.startsWith('2026-10') && -r.amount <= 7500 && r.group === 'discretionary'; }));
expect('groceries never count as ant-spends (essential)', !ant.habits.some((h) => rows.find((r) => h.transactionIds.includes(r.id))?.group !== 'discretionary'));

const rec = recurringCharges(rows, '2026-11-30');
console.log(`Recurring: ${rec.map((r) => `${r.merchant} Q${centsToDecimal(r.amount)} every ~${r.cadenceDays}d${r.priceChange ? ' (price change)' : ''}`).join('; ')}`);
const recNames = new Set(rec.map((r) => r.merchant));
expect('Spotify, Tigo, Seguros GyT and the barbershop are recurring', ['SPOTIFY', 'TIGO GUATEMALA', 'COBROS SEGUROS GYT Q', 'PAPASITOS BARBERSHOP'].every((m) => recNames.has(m)));
expect('Spotify\'s exchange-rate drift (76.41 → 76.50) is not a price change', rec.find((r) => r.merchant === 'SPOTIFY')?.priceChange === null);
expect('Uber, installments and irregular charges are not recurring', !['DLC*UBER RIDES', 'MAX LA ESTACION', 'INMOBILIARIA VISTARES,'].some((m) => recNames.has(m)));
expect('Tigo is one merchant again (*TIGO merged)', rows.filter((r) => /tigo/i.test(r.description)).every((r) => r.merchant === 'TIGO GUATEMALA'));

const unusual = unusualMonth(rows, '2026-10', complete);
expect('unusual months say they need 4 complete months (there are 2)', unusual.status === 'not_enough_months' && unusual.monthsAvailable === 2);

const { data: wd } = await c.from('transactions').select('id, date, amount').eq('account_id', wallet).not('mirror_of', 'is', null);
const cash = cashByMonth(rows, wallet, (wd ?? []).map((w) => ({ id: w.id, date: w.date, amount: decimalToCents(w.amount) })));
console.log(`Cash: ${cash.map((m) => `${m.month} withdrawn Q${centsToDecimal(m.withdrawn)}, unitemized Q${centsToDecimal(m.unitemized)}`).join('; ')}`);
expect('unitemized cash per month adds up to withdrawals − logged − still held (Q2,800 − Q200)', cash.reduce((s, m) => s + m.unitemized, 0) === 260000);

// ---------------------------------------------------------------- done-when
const wdIds = new Set((wd ?? []).map((w) => w.id));
const findings = [
  ...ant.habits.map((h) => ({ what: `ant ${h.key}`, ids: h.transactionIds, total: h.total })),
  ...rec.map((r) => ({ what: `recurring ${r.merchant}`, ids: r.transactionIds, total: null })),
  ...unusual.findings.map((f) => ({ what: `unusual ${f.bucket}`, ids: f.transactionIds, total: f.total })),
  ...cash.map((m) => ({ what: `cash ${m.month}`, ids: [...m.withdrawalIds, ...m.unitemizedIds, ...m.itemizedIds], total: null })),
];
const broken = findings.filter((f) => f.ids.length === 0 || f.ids.some((id) => !byId.has(id) && !wdIds.has(id)) || (f.total !== null && -f.ids.reduce((s, id) => s + (byId.get(id)?.amount ?? 0), 0) !== f.total));
expect(`DONE: every finding (${findings.length}) links to its transactions, and they add up to it`, findings.length > 0 && broken.length === 0, broken.map((b) => b.what).join(', '));

console.log(failed ? `\n${failed} check(s) failed` : '\nAll milestone 6 checks passed');
process.exit(failed ? 1 : 0);

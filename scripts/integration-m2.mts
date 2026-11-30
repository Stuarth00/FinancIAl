/**
 * Milestone 2 end-to-end check against the LOCAL Supabase stack only, with the real files in asset/.
 * Done when (SDD): a month of every account imports with no transfer counted as spending.
 * Prints counts and statuses only, never transaction rows.   npx tsx scripts/integration-m2.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { detectAdapter, last4Of } from '../src/lib/ingest/adapters';
import { extractPages, sha256Hex, type PdfJsLike } from '../src/lib/ingest/pdf-text';
import { statementHash, toImportArgs, type ImportResult } from '../src/lib/ingest/payload';
import type { ParsedStatement } from '../src/lib/ingest/types';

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

const c: SupabaseClient = createClient(URL, KEY, { auth: { persistSession: false } });
const { error: suErr } = await c.auth.signUp({ email: `m2-${Date.now()}@example.test`, password: 'test-password-123' });
if (suErr) throw suErr;
await c.rpc('set_own_name_patterns', { p_patterns: ['SALVADORSALVADORCEDR'] });

const { data: gt } = await c.from('institutions').select('id').eq('key', 'gt_continental').single();
async function account(type: string, currency: string, last4: string, alias: string) {
  const { data, error } = await c.from('accounts').insert({ institution_id: gt!.id, type, currency, last4, alias }).select().single();
  if (error) throw error;
  return data as { id: string; type: string; currency: string; last4: string; gates_completeness: boolean };
}
const accounts = [
  await account('checking', 'GTQ', '1023', 'Monetaria'),
  await account('credit_card', 'GTQ', '5478', 'MasterCard Q'),
  await account('credit_card', 'USD', '5478', 'MasterCard $'),
  await account('savings', 'GTQ', '8424', 'Fondo de Ahorro'),
];
expect('savings account does not gate month completeness by default', accounts[3].gates_completeness === false);

await ensureExchangeRates('2025-12-25', '2026-11-09');
const { count: rateCount } = await c.from('exchange_rates').select('*', { count: 'exact', head: true });
expect('Banguat rates loaded for the whole history', (rateCount ?? 0) >= 300, `${rateCount} days`);

// Import every file; a card file yields one statement per currency.
const parts: { file: string; s: ParsedStatement; hash: string }[] = [];
for (const f of fs.readdirSync('asset').filter((f) => f.toLowerCase().endsWith('.pdf'))) {
  const data = new Uint8Array(fs.readFileSync(path.join('asset', f)));
  const pages = await extractPages(pdfjs as unknown as PdfJsLike, data);
  const statements = detectAdapter(pages)!.parse(pages);
  const fileHash = await sha256Hex(data);
  for (const s of statements) parts.push({ file: f, s, hash: await statementHash(fileHash, s, statements.length) });
}
parts.sort((a, b) => a.s.periodStart.localeCompare(b.s.periodStart));
const results: ImportResult[] = [];
for (const p of parts) {
  const acct = accounts.find((a) => a.currency === p.s.currency && a.last4 === last4Of(p.s.accountNumber))!;
  const { data, error } = await c.rpc('import_statement', toImportArgs(acct.id, p.hash, p.s));
  if (error) throw new Error(`${p.file} ${p.s.currency}: ${error.message}`);
  results.push(data as ImportResult);
}
expect(`all ${parts.length} statements import as ok`, results.every((r) => r.status === 'ok'), results.filter((r) => r.status !== 'ok').map((r) => r.problems?.join('; ')).join(' | '));

const { data: bals } = await c.from('account_balances').select('account_id, balance, data_through');
const bal = (i: number) => bals!.find((b) => b.account_id === accounts[i].id);
expect('checking ends at 3,797.57 on Oct 31', Number(bal(0)?.balance) === 3797.57 && bal(0)?.data_through === '2026-10-31');
expect('card GTQ ends at -1,937.17 (total balance, waivable included) on Nov 9', Number(bal(1)?.balance) === -1937.17 && bal(1)?.data_through === '2026-11-09', String(bal(1)?.balance));
expect('card USD ends at 0.00', Number(bal(2)?.balance) === 0);
expect('fund ends at 17,862.63 on Sep 30', Number(bal(3)?.balance) === 17862.63);

type Tx = { id: string; account_id: string; date: string; amount: number; kind: string; status: string; raw_description: string; transfer_group: string | null; hint: string | null; offset_of: string | null; category_id: string | null; currency: string };
const { data: txs } = await c.from('transactions').select('id, account_id, date, amount, kind, status, raw_description, transfer_group, hint, offset_of, category_id, currency').returns<Tx[]>();
const find = (acct: number, date: string, amount: number, desc?: RegExp) =>
  txs!.find((t) => t.account_id === accounts[acct].id && t.date === date && Number(t.amount) === amount && (!desc || desc.test(t.raw_description)));
const pairedWith = (a?: Tx, b?: Tx) => !!a && !!b && !!a.transfer_group && a.transfer_group === b.transfer_group;

expect('card payment Q2,458.46 on Aug 30 paired', pairedWith(find(0, '2026-08-30', -2458.46), find(1, '2026-08-30', 2458.46)));
expect('dollar payment: checking Q1,529.11 paired with card $197.05 (Banguat rate, within 3%)', pairedWith(find(0, '2026-08-30', -1529.11), find(2, '2026-08-30', 197.05)));
expect('card payment Q3,990.90 on Sep 28 paired', pairedWith(find(0, '2026-09-28', -3990.9), txs!.find((t) => t.account_id === accounts[1].id && Number(t.amount) === 3990.9)));
expect('card payment Q3,920.93 on Oct 29 paired', pairedWith(find(0, '2026-10-29', -3920.93), find(1, '2026-10-29', 3920.93)));
for (const d of ['2026-08-15', '2026-08-30', '2026-09-15', '2026-09-30']) {
  expect(`CUOTA FONDO ${d} paired with the fund deposit`, pairedWith(find(0, d, -500, /CUOTA FONDO/), find(3, d, 500, /CAPITALIZACION INV/)));
}
const octFondo = txs!.filter((t) => t.account_id === accounts[0].id && /CUOTA FONDO/.test(t.raw_description) && t.date >= '2026-10-01');
expect('October CUOTA FONDO is a transfer waiting for the Q4 fund statement, not spending', octFondo.length === 2 && octFondo.every((t) => t.kind === 'transfer' && !t.transfer_group));

const waivable = txs!.filter((t) => t.hint?.startsWith('waivable'));
const charge = (d: string) => waivable.find((t) => t.hint === 'waivable_charge' && t.date === d);
const creditsFor = (d: string) => waivable.filter((t) => t.hint === 'waivable_credit' && t.offset_of === charge(d)?.id).reduce((s, t) => s + Number(t.amount), 0);
expect('September waivable 29.79 is cancelled by October\'s credits (1.79 + 28.00)', Math.abs(creditsFor('2026-09-09') - 29.79) < 0.001);
expect('October waivable 62.70 is cancelled by November\'s credit', Math.abs(creditsFor('2026-10-09') - 62.7) < 0.001);
expect('November waivable 91.13 still pending', charge('2026-11-09')?.status === 'waivable' && Number(charge('2026-11-09')?.amount) === -91.13);
expect('waivable charges and credits never count as spending or income', waivable.every((t) => t.kind === 'fee' && t.status === 'waivable'));

const salary = txs!.filter((t) => /SALVADORSALVADORCEDR/.test(t.raw_description));
expect('credits from your own name, unpaired, become salary income', salary.length === 2 && salary.every((t) => t.kind === 'income'), salary.map((t) => t.kind).join(','));

const interest = txs!.filter((t) => t.account_id === accounts[3].id && /INTERESES|I\.S\.R\./.test(t.raw_description));
const q3 = interest.filter((t) => t.date >= '2026-07-01').reduce((s, t) => s + Number(t.amount), 0);
expect('fund interest counts as income net of ISR (Q3: 199.80)', interest.every((t) => t.kind === 'income') && Math.abs(q3 - 199.8) < 0.001, q3.toFixed(2));

const { data: reviews } = await c.from('review_items').select('reason, state, transaction_id');
const byReason = (r: string) => reviews!.filter((x) => x.reason === r && x.state === 'open').length;
const debitAch = txs!.filter((t) => t.raw_description === 'DEBITO ACH');
expect('every DEBITO ACH waits in the review queue, counted nowhere', debitAch.every((t) => t.kind === 'pending_pairing') && byReason('unknown_ach') === debitAch.length, `${debitAch.length} rows, ${byReason('unknown_ach')} open`);
expect('TELUS PRADERA 2 round debits are asked as possible cash withdrawals', byReason('possible_cash') >= 3, `${byReason('possible_cash')} open`);

// The SDD's done-when for milestone 2: no transfer counted as spending.
const transferish = /^(PAGO TARJETA|PAGO POR INTERNET|PAGO INTERNET MON|CUOTA FONDO|CAPITALIZACION INV|DEBITO ACH)/i;
const leaks = txs!.filter((t) => transferish.test(t.raw_description) && (t.kind === 'expense' || t.kind === 'income'));
expect('no transfer is counted as spending or income', leaks.length === 0, leaks.map((t) => `${t.date} ${t.raw_description}`).join('; '));

// Answering the review queue once teaches a rule.
const telus = reviews!.find((x) => x.reason === 'possible_cash' && txs!.find((t) => t.id === x.transaction_id && /TELUS PRADERA 2/.test(t.raw_description)));
const { data: items } = await c.from('review_items').select('id').eq('transaction_id', telus!.transaction_id).single();
const { error: resErr } = await c.rpc('resolve_review', { p_item_id: items!.id, p_choice: 'cash_withdrawal', p_remember: true });
expect('answering one TELUS PRADERA 2 as a cash withdrawal works', !resErr, resErr?.message);
const { data: telusTx } = await c.from('transactions').select('kind').ilike('raw_description', 'TELUS PRADERA 2%');
const { data: telusOpen } = await c.from('review_items').select('id, transactions!inner(raw_description)').eq('state', 'open').eq('reason', 'possible_cash').ilike('transactions.raw_description', 'TELUS PRADERA 2%');
expect('…and the rule turns every TELUS PRADERA 2 into a transfer and closes their questions', telusTx!.every((t) => t.kind === 'transfer') && telusOpen!.length === 0);

// Re-importing a card file adds nothing.
const again = parts.find((p) => p.s.currency === 'GTQ' && p.s.profileKey === 'gt_card_pdf_v1')!;
const { data: dup } = await c.rpc('import_statement', toImportArgs(accounts[1].id, again.hash, again.s));
expect('importing a card statement again is stopped by its fingerprint', (dup as ImportResult).status === 'duplicate_file');

console.log(`\nOpen review items: ${['unknown_ach', 'possible_cash', 'unpaired_transfer', 'near_miss'].map((r) => `${r} ${byReason(r)}`).join(', ')}`);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll milestone 2 checks passed');
process.exit(failed ? 1 : 0);

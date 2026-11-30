/**
 * Milestone 3 end-to-end check against the LOCAL Supabase stack only, with the real files in asset/.
 * Done when (SDD): a manual entry is confirmed by the next import without help.
 * Prints counts and statuses only, never transaction rows.   npx tsx scripts/integration-m3.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { decodeCsv, detectAdapter, detectCsvAdapter, last4Of } from '../src/lib/ingest/adapters';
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
async function rpc<T = unknown>(c: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}
async function newUser() {
  const c = createClient(URL, KEY, { auth: { persistSession: false } });
  const email = `m3-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.test`;
  const { error } = await c.auth.signUp({ email, password: 'test-password-123' });
  if (error) throw error;
  return { c, email };
}

// Every statement in asset/, PDFs and the BAC CSV.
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

// ---------------------------------------------------------------- user A: full history
const { c, email } = await newUser();
await rpc(c, 'set_own_name_patterns', { p_patterns: ['SALVADORSALVADORCEDR', 'CEDRIC ESTUARDO SALVAD'] });
const inst = Object.fromEntries(((await c.from('institutions').select('id, key')).data ?? []).map((i) => [i.key, i.id]));
const cat = Object.fromEntries(((await c.from('categories').select('id, key').is('user_id', null)).data ?? []).map((x) => [x.key, x.id]));
async function account(institution: string, type: string, currency: string, last4: string, alias: string) {
  const { data, error } = await c.from('accounts').insert({ institution_id: inst[institution], type, currency, last4, alias }).select('id').single();
  if (error) throw error;
  return data.id as string;
}
const checking = await account('gt_continental', 'checking', 'GTQ', '1023', 'Monetaria');
const cardQ = await account('gt_continental', 'credit_card', 'GTQ', '5478', 'MasterCard Q');
const cardD = await account('gt_continental', 'credit_card', 'USD', '5478', 'MasterCard $');
const fund = await account('gt_continental', 'savings', 'GTQ', '8424', 'Fondo');
const bac = await account('bac', 'savings', 'GTQ', '5898', 'BAC');
const accounts = [checking, cardQ, cardD, fund, bac];
const accountFor = async (s: ParsedStatement) => {
  const { data } = await c.from('accounts').select('id, currency, last4, institutions(key)').in('id', accounts);
  return (data as unknown as { id: string; currency: string; last4: string; institutions: { key: string } }[]).find(
    (a) => a.currency === s.currency && a.last4 === last4Of(s.accountNumber) && a.institutions.key === s.institutionKey,
  )!.id;
};

// Manual entries before the statements arrive (UC4), each to be confirmed or flagged by the import.
const e1 = await rpc<{ id: string; status: string }>(c, 'add_manual_entry', { p_account_id: checking, p_date: '2026-10-30', p_amount: -20, p_description: 'McDonalds', p_category_id: cat.eating_out });
const e2 = await rpc<{ id: string }>(c, 'add_manual_entry', { p_account_id: checking, p_date: '2026-10-13', p_amount: -25, p_description: 'Pago a Juan', p_category_id: cat.payments_people });
const e3 = await rpc<{ id: string }>(c, 'add_manual_entry', { p_account_id: checking, p_date: '2026-10-10', p_amount: -77.77, p_description: 'Error de dedo', p_category_id: null });
expect('a manual entry in a bank account starts provisional', e1.status === 'provisional');

const results: ImportResult[] = [];
for (const p of parts) results.push(await rpc<ImportResult>(c, 'import_statement', toImportArgs(await accountFor(p.s), p.hash, p.s)));
expect(`all ${parts.length} statements (PDF and BAC CSV) import as ok`, results.every((r) => r.status === 'ok'));

const { data: bals } = await c.from('account_balances').select('account_id, balance, data_through');
const bal = (id: string) => bals!.find((b) => b.account_id === id)!;
expect('BAC ends at 1,447.46, covered through the download date', Number(bal(bac).balance) === 1447.46 && bal(bac).data_through === '2026-11-29');

type Tx = { id: string; source: string; account_id: string; date: string; amount: number; kind: string; status: string; raw_description: string; merged_into: string | null; category_id: string | null; category_source: string | null; transfer_group: string | null; mirror_of: string | null; hint: string | null };
const loadTx = async () => (await c.from('transactions').select('id, source, account_id, date, amount, kind, status, raw_description, merged_into, category_id, category_source, transfer_group, mirror_of, hint').returns<Tx[]>()).data!;
let txs = await loadTx();
const tx = (id: string) => txs.find((t) => t.id === id)!;

const bacCredit = txs.find((t) => t.account_id === bac && Number(t.amount) === 1500)!;
expect('BAC deposit from your own name waits for November checking to pair, counted nowhere', bacCredit.kind === 'pending_pairing');
const { data: reviews } = await c.from('review_items').select('reason, state, transaction_id, detail');
const bacDebit = txs.find((t) => t.account_id === bac && Number(t.amount) === -35.99)!;
expect('BAC insurance debit is asked as unexpected', reviews!.some((r) => r.transaction_id === bacDebit.id && r.reason === 'unexpected_debit' && r.state === 'open'));

const mc = tx(e1.id);
expect('manual McDonalds Q20 (30 Oct) is confirmed by the statement row without help', mc.status === 'merged' && tx(mc.merged_into!).raw_description.startsWith('MCDONALDS') && tx(mc.merged_into!).date === '2026-10-30');
expect('…and its category moves to the bank row', tx(mc.merged_into!).category_id === cat.eating_out && tx(mc.merged_into!).category_source === 'user');
const juan = tx(e2.id);
const ach = juan.merged_into ? tx(juan.merged_into) : undefined;
expect('manual "Pago a Juan" Q25 (13 Oct) answers the DEBITO ACH of 12 Oct: an expense, no question', !!ach && ach.raw_description === 'DEBITO ACH' && ach.kind === 'expense' && !reviews!.some((r) => r.transaction_id === ach.id && r.state === 'open'));
const typo = reviews!.find((r) => r.transaction_id === e3.id);
expect('a manual entry no statement row matches is flagged once the month is covered', typo?.reason === 'unmatched_manual' && typo.state === 'open');
const { data: typoItem } = await c.from('review_items').select('id').eq('transaction_id', e3.id).single();
await rpc(c, 'resolve_review', { p_item_id: typoItem!.id, p_choice: 'delete', p_remember: false });
expect('…and answering "delete" removes it', !(await loadTx()).some((t) => t.id === e3.id));

// ---------------------------------------------------------------- cash wallet
const wallet = await rpc<string>(c, 'create_cash_wallet', {});
const { data: cashItems } = await c.from('review_items').select('id, transactions!inner(raw_description, merchants(key))').eq('state', 'open').eq('reason', 'possible_cash');
const seen = new Set<string>();
for (const item of (cashItems ?? []) as unknown as { id: string; transactions: { merchants: { key: string } } }[]) {
  const key = item.transactions.merchants.key;
  if (seen.has(key)) continue;
  seen.add(key);
  const { data: still } = await c.from('review_items').select('state').eq('id', item.id).single();
  if (still?.state === 'open') await rpc(c, 'resolve_review', { p_item_id: item.id, p_choice: 'cash_withdrawal', p_remember: true });
}
txs = await loadTx();
const mirrors = txs.filter((t) => t.account_id === wallet && t.mirror_of);
expect('the six ATM withdrawals appear in the wallet as mirrors, paired with their bank rows', mirrors.length === 6 && mirrors.every((m) => tx(m.mirror_of!).transfer_group === m.transfer_group && tx(m.mirror_of!).kind === 'transfer'));
const walletBal = async () => Number((await c.from('account_balances').select('balance').eq('account_id', wallet).single()).data!.balance);
expect('wallet expected cash = Q2,800 withdrawn', (await walletBal()) === 2800, String(await walletBal()));

const cashEntry = await rpc<{ status: string }>(c, 'add_manual_entry', { p_account_id: wallet, p_date: '2026-10-20', p_amount: -50, p_description: 'Tienda', p_category_id: cat.groceries });
expect('a cash expense is confirmed at once', cashEntry.status === 'confirmed' && (await walletBal()) === 2750);

const count1 = await rpc<{ expected: number; difference: number }>(c, 'count_cash', { p_counted: 200, p_date: '2026-11-30' });
txs = await loadTx();
const gap = txs.filter((t) => t.account_id === wallet && t.hint === 'cash_unitemized');
const byMonth = (m: string) => gap.filter((t) => t.date.startsWith(m)).reduce((s, t) => s - Number(t.amount), 0);
expect('counting Q200 against Q2,750 expected records Q2,550 not itemized', Number(count1.expected) === 2750 && Number(count1.difference) === -2550);
expect('…assigned oldest-first: Aug 950, Sep 500, Oct 1,100', byMonth('2026-08') === 950 && byMonth('2026-09') === 500 && byMonth('2026-10') === 1100, `${byMonth('2026-08')}/${byMonth('2026-09')}/${byMonth('2026-10')}`);
expect('…and the wallet now holds what was counted', (await walletBal()) === 200);
const count2 = await rpc<{ difference: number }>(c, 'count_cash', { p_counted: 300, p_date: '2026-11-30' });
expect('counting more than expected raises the starting balance, not income', Number(count2.difference) === 100 && (await walletBal()) === 300);

const transferish = /^(PAGO TARJETA|PAGO POR INTERNET|PAGO INTERNET MON|CUOTA FONDO|CAPITALIZACION INV|TELUS PRADERA)/i;
const leaks = txs.filter((t) => t.source !== 'manual' && transferish.test(t.raw_description) && (t.kind === 'expense' || t.kind === 'income'));
expect('still no transfer counted as spending (ATM withdrawals included)', leaks.length === 0, leaks.map((t) => t.raw_description).join('; '));

// ---------------------------------------------------------------- user B: start from a balance (R16)
const b = await newUser();
const { data: bInst } = await b.c.from('institutions').select('id').eq('key', 'gt_continental').single();
const { data: bAcct } = await b.c
  .from('accounts')
  .insert({ institution_id: bInst!.id, type: 'checking', currency: 'GTQ', last4: '1023', alias: 'Monetaria', start_mode: 'balance', opening_balance: 10361.81, opening_date: '2026-10-16', data_through: '2026-10-15' })
  .select('id')
  .single();
const oct = parts.find((p) => p.s.profileKey === 'gt_checking_pdf_v1' && p.s.periodStart === '2026-10-01')!;
const rb = await rpc<ImportResult & { rows_before_start: number }>(b.c, 'import_statement', toImportArgs(bAcct!.id, oct.hash, oct.s));
const bBal = Number((await b.c.from('account_balances').select('balance').eq('account_id', bAcct!.id).single()).data!.balance);
expect('started from a balance on 16 Oct: earlier rows ignored, the rest reconcile to 3,797.57', rb.status === 'ok' && rb.rows_before_start > 0 && rb.added === 41 - rb.rows_before_start && bBal === 3797.57, `${rb.rows_before_start} ignored, ${rb.added} added`);

// ---------------------------------------------------------------- forgot password
const { error: resetErr } = await c.auth.resetPasswordForEmail(email, { redirectTo: 'http://localhost:3000/auth/callback?next=/reset-password' });
await new Promise((r) => setTimeout(r, 1500));
const mail = await fetch(`http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`).then((r) => r.json()).catch(() => null);
expect('a password reset email is sent (Mailpit)', !resetErr && (mail?.messages_count ?? mail?.total ?? 0) > 0, resetErr?.message);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll milestone 3 checks passed');
process.exit(failed ? 1 : 0);

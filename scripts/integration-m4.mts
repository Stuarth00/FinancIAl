/**
 * Milestone 4 end-to-end check against the LOCAL Supabase stack only, with the real files in asset/.
 * Done when (SDD): a new month needs fewer than 10 fixes. Learns from Aug-Sep (seed rules + the
 * corrections a user would make), then imports October and counts what still needs a category.
 * Prints merchant names and counts only.   npx tsx scripts/integration-m4.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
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
const { error: suErr } = await c.auth.signUp({ email: `m4-${Date.now()}@example.test`, password: 'test-password-123' });
if (suErr) throw suErr;
await c.rpc('set_own_name_patterns', { p_patterns: ['SALVADORSALVADORCEDR', 'CEDRIC ESTUARDO SALVAD'] });
const inst = Object.fromEntries(((await c.from('institutions').select('id, key')).data ?? []).map((i) => [i.key, i.id]));
const cat = Object.fromEntries(((await c.from('categories').select('id, key').is('user_id', null)).data ?? []).map((x) => [x.key, x.id]));
const catKey = Object.fromEntries(Object.entries(cat).map(([k, v]) => [v, k]));
const ids: Record<string, string> = {};
for (const [name, institution, type, currency, last4] of [
  ['checking', 'gt_continental', 'checking', 'GTQ', '1023'],
  ['cardQ', 'gt_continental', 'credit_card', 'GTQ', '5478'],
  ['cardD', 'gt_continental', 'credit_card', 'USD', '5478'],
  ['fund', 'gt_continental', 'savings', 'GTQ', '8424'],
  ['bac', 'bac', 'savings', 'GTQ', '5898'],
]) {
  const { data, error } = await c.from('accounts').insert({ institution_id: inst[institution], type, currency, last4, alias: name }).select('id').single();
  if (error) throw error;
  ids[`${institution}|${type === 'credit_card' ? 'card' : type}|${currency}|${last4}`] = data.id;
}
const accountFor = (s: ParsedStatement) =>
  Object.entries(ids).find(([k]) => k.startsWith(`${s.institutionKey}|`) && k.endsWith(`|${s.currency}|${last4Of(s.accountNumber)}`))![1];
async function importWhere(pred: (s: ParsedStatement) => boolean) {
  const importIds: string[] = [];
  for (const p of parts.filter((x) => pred(x.s))) {
    const { data, error } = await c.rpc('import_statement', toImportArgs(accountFor(p.s), p.hash, p.s));
    if (error) throw error;
    importIds.push((data as ImportResult).import_id);
  }
  return importIds;
}

type Tx = { id: string; import_id: string | null; date: string; amount: number; kind: string; status: string; raw_description: string; category_id: string | null; merchants: { key: string } | null };
const load = async () => (await c.from('transactions').select('id, import_id, date, amount, kind, status, raw_description, category_id, merchants(key)').returns<Tx[]>()).data!;
// A row waiting in the review queue (ATM, DEBITO ACH, unexpected debit) is answered there, not given a category.
const inReview = async () => new Set(((await c.from('review_items').select('transaction_id').eq('state', 'open')).data ?? []).map((r) => r.transaction_id as string));
let asking = new Set<string>();
const needsCategory = (t: Tx) => t.status === 'confirmed' && (t.kind === 'expense' || t.kind === 'income') && !t.category_id && !asking.has(t.id);

// ---------------------------------------------------------------- learn from August and September
await importWhere((s) => s.periodEnd <= '2026-10-09'); // checking Aug-Sep, card cycles to 9 Oct, fund
let txs = await load();
asking = await inReview();
const trainingGaps = txs.filter(needsCategory);
console.log(`Aug–Sep: ${txs.filter((t) => (t.kind === 'expense' || t.kind === 'income') && t.status === 'confirmed').length} spending/income rows, ${trainingGaps.length} left for the user after seed rules`);

// The corrections a user would make, each applied to its merchant from now on.
const oracle: [RegExp, string][] = [
  [/^CREDITO ACH|DEPOSITO|TRANSF\. DESDE/, 'other_income'],
  [/INMOBILIARIA|RENTAS Y LOCALES/, 'fuel_transport'],
  [/CAFE|BUDARE|BERNA|GOOD FOODS|SAN MARTIN|HACE/, 'eating_out'],
  [/LUIS ALFREDO|BCA\. EMPRESA/, 'payments_people'],
  [/SG4979/, 'insurance'],
];
let corrections = 0;
for (const t of trainingGaps) {
  const fresh = (await c.from('transactions').select('category_id').eq('id', t.id).single()).data;
  if (fresh?.category_id) continue; // a correction made earlier already covered this merchant
  const key = oracle.find(([re]) => re.test(t.merchants?.key ?? t.raw_description))?.[1] ?? (t.amount < 0 ? 'shopping' : 'other_income');
  const { error } = await c.rpc('set_category', { p_transaction_id: t.id, p_category_id: cat[key], p_apply_to_merchant: true });
  if (error) throw new Error(`set_category ${t.raw_description}: ${error.message}`);
  corrections++;
}
// GRUPOORIONBACK was filed by the "credit from a person" seed rule; the user corrects one row to salary.
const orion = txs.find((t) => /GRUPOORIONBACK/.test(t.raw_description))!;
await c.rpc('set_category', { p_transaction_id: orion.id, p_category_id: cat.salary, p_apply_to_merchant: true });
corrections++;
console.log(`Aug–Sep: ${corrections} corrections made (each one also teaches its merchant)`);

// ---------------------------------------------------------------- the new month
const newImports = await importWhere((s) => s.periodEnd > '2026-10-09' && s.periodStart <= '2026-10-31');
txs = await load();
asking = await inReview();
const fresh = txs.filter((t) => t.import_id && newImports.includes(t.import_id));
const fixes = fresh.filter(needsCategory);
console.log(`October: ${fresh.filter((t) => t.kind === 'expense' || t.kind === 'income').length} spending/income rows; still to categorize: ${fixes.map((t) => t.merchants?.key ?? t.raw_description).join(', ') || 'none'}`);
expect('a new month needs fewer than 10 category fixes', fixes.length < 10, `${fixes.length} fixes`);

const { data: reviewRows } = await c.from('review_items').select('reason, transaction_id').eq('state', 'open');
const freshIds = new Set(fresh.map((t) => t.id));
const asked = (reviewRows ?? []).filter((r) => freshIds.has(r.transaction_id));
console.log(`October review questions (transfers, ATM), separate from categories: ${asked.length} (${[...new Set(asked.map((r) => r.reason))].join(', ')})`);

// ---------------------------------------------------------------- specific behaviour
const by = (re: RegExp) => txs.filter((t) => re.test(t.raw_description));
const keyOf = (t: Tx) => (t.category_id ? catKey[t.category_id] : null);
expect('Spotify is one merchant across months, filed as a subscription', new Set(by(/^Spotify/i).map((t) => t.merchants?.key)).size === 1 && by(/^Spotify/i).every((t) => keyOf(t) === 'subscriptions'));
expect('seed rules: PedidosYa → delivery, Uber → ride-hailing, Tigo → phone, Starbucks → coffee', [
  by(/^PEDIDOSYA FOOD/).every((t) => keyOf(t) === 'delivery'),
  by(/UBER RIDES/).every((t) => keyOf(t) === 'ride_hailing'),
  by(/TIGO/i).every((t) => keyOf(t) === 'phone_internet'),
  by(/STARBUCKS/).every((t) => keyOf(t) === 'coffee_snacks'),
].every(Boolean));
const shell = by(/^SHELL SANTA ELISA/)[0];
expect('an ATM-shaped Q500 at SHELL in checking is not filed as fuel: it stays a cash question', !!shell && !shell.category_id && (reviewRows ?? []).some((r) => r.transaction_id === shell.id));
expect('seed transfer rules still apply to round amounts: CUOTA FONDO is a transfer, never spending or cash', by(/^CUOTA FONDO/).length > 0 && by(/^CUOTA FONDO/).every((t) => t.kind === 'transfer'));
expect('your own-name credit is salary, not "other income" from a person', by(/SALVADORSALVADORCEDR/).every((t) => keyOf(t) === 'salary'));
expect('one correction files every GRUPOORIONBACK credit as salary', by(/GRUPOORIONBACK/).length === 4 && by(/GRUPOORIONBACK/).every((t) => keyOf(t) === 'salary'));
const { error: transferErr } = await c.rpc('set_category', { p_transaction_id: by(/^Pago Tarjeta/)[0].id, p_category_id: cat.shopping, p_apply_to_merchant: false });
expect('a paired transfer cannot be given a spending category', !!transferErr);

// ---------------------------------------------------------------- category editing
await c.rpc('save_category', { p_id: cat.ride_hailing, p_name_es: 'Uber e inDrive', p_name_en: 'Uber and inDrive', p_group: 'essential', p_hidden: false });
await c.rpc('save_category', { p_id: cat.travel, p_name_es: 'Viajes', p_name_en: 'Travel', p_group: 'discretionary', p_hidden: true });
const { data: mine } = await c.from('my_categories').select('id, name_es, group, hidden');
const ride = mine!.find((x) => x.id === cat.ride_hailing);
expect('a default category can be renamed and moved to essential, for this user only', ride?.name_es === 'Uber e inDrive' && ride?.group === 'essential');
expect('…and hidden', mine!.find((x) => x.id === cat.travel)?.hidden === true);
const other = createClient(URL, KEY, { auth: { persistSession: false } });
await other.auth.signUp({ email: `m4b-${Date.now()}@example.test`, password: 'test-password-123' });
const { data: theirs } = await other.from('my_categories').select('name_es, group').eq('id', cat.ride_hailing).single();
expect('another user still sees the default name and group', theirs?.name_es === 'Transporte por app' && theirs?.group === 'discretionary');
const { error: moveTransfer } = await c.rpc('save_category', { p_id: cat.card_payment, p_name_es: 'Pago de tarjeta', p_name_en: 'Card payment', p_group: 'essential', p_hidden: false });
expect('a transfer category cannot be moved', !!moveTransfer);
const { data: pets } = await c.rpc('save_category', { p_id: null, p_name_es: 'Mascotas', p_name_en: 'Pets', p_group: 'discretionary', p_hidden: false });
const zara = by(/^ZARA/)[0];
await c.rpc('set_category', { p_transaction_id: zara.id, p_category_id: pets, p_apply_to_merchant: false });
await c.rpc('delete_category', { p_id: pets, p_move_to: cat.shopping });
const { data: zaraAfter } = await c.from('transactions').select('category_id').eq('id', zara.id).single();
expect('deleting your own category moves its movements where you choose', zaraAfter?.category_id === cat.shopping);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll milestone 4 checks passed');
process.exit(failed ? 1 : 0);

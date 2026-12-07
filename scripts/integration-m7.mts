/**
 * Milestone 7 end-to-end check against the LOCAL Supabase stack, with the real files in asset/ and
 * REAL model calls (one classification batch, one report, maybe one retry).
 * Done when (SDD): reports pass the number check.   npx tsx scripts/integration-m7.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { decodeCsv, detectAdapter, detectCsvAdapter, last4Of } from '../src/lib/ingest/adapters';
import { extractPages, sha256Hex, type PdfJsLike } from '../src/lib/ingest/pdf-text';
import { statementHash, toImportArgs } from '../src/lib/ingest/payload';
import type { ParsedStatement } from '../src/lib/ingest/types';
import { selectMerchantsForAI } from '../src/lib/ai/redact';
import { buildPacket, checkReport, renderReport, type ReportResponse } from '../src/lib/ai/report';
import { loadMonthAnalysis } from '../src/lib/server/month-data';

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
async function ai<T>(c: SupabaseClient, body: Record<string, unknown>): Promise<T> {
  const { data } = await c.auth.getSession();
  const res = await fetch(`${URL}/functions/v1/ai`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session!.access_token}`, apikey: KEY }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(json.message ?? json.error);
  return json as T;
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
const { error: suErr } = await c.auth.signUp({ email: `m7-${Date.now()}@example.test`, password: 'test-password-123' });
if (suErr) throw suErr;
const own = ['SALVADORSALVADORCEDR', 'CEDRIC ESTUARDO SALVAD'];
await c.rpc('set_own_name_patterns', { p_patterns: own });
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

// ---------------------------------------------------------------- the function's door
const anon = await fetch(`${URL}/functions/v1/ai`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: KEY }, body: JSON.stringify({ action: 'health' }) });
expect('the AI function refuses a caller who is not signed in', anon.status === 401);

// ---------------------------------------------------------------- classification
const { data: cand } = await c.rpc('ai_merchant_candidates');
const merchants = (cand as { merchant: string }[]).map((x) => x.merchant);
const sel = selectMerchantsForAI(merchants, own);
console.log(`Candidates: ${merchants.length}; sent: ${sel.send.length}; withheld: ${sel.withheld.map((w) => `${w.merchant} (${w.reason})`).join(', ') || 'none'}`);
expect('nothing sent is a transfer, a payment between people, your name or a long number', sel.send.every((s) => !/^(CREDITO ACH|DEBITO ACH|TRANSF|DEPOSITO)/.test(s.sent) && !own.some((o) => s.sent.includes(o)) && !/\d{5,}/.test(s.sent)));
const { data: cats } = await c.from('my_categories').select('key, name_es, name_en, group').in('group', ['essential', 'discretionary', 'income']);
const res = await ai<{ results: { merchant: string; category: string | null }[]; model: string }>(c, {
  action: 'classify',
  merchants: sel.send.map((s) => s.sent),
  categories: (cats ?? []).map((k) => ({ key: k.key, name: `${k.name_en} / ${k.name_es}`, group: k.group })),
});
const originalOf = new Map(sel.send.map((s) => [s.sent, s.original]));
const answers = res.results.filter((r) => originalOf.has(r.merchant)).map((r) => ({ merchant: originalOf.get(r.merchant)!, category: r.category }));
console.log(`Model ${res.model}: ${answers.map((a) => `${a.merchant} → ${a.category ?? '(unsure)'}`).join('; ')}`);
const stored = (await c.rpc('store_ai_categories', { p_results: answers })).data as { categorized: number; unsure: number };
expect('the model answered for every merchant sent', answers.length === sel.send.length, `${answers.length}/${sel.send.length}`);
const { data: txs } = await c.from('transactions').select('id, category_source, category_id, raw_description, merchants(key)').returns<{ id: string; category_source: string | null; category_id: string | null; raw_description: string; merchants: { key: string } | null }[]>();
const byAi = txs!.filter((t) => t.category_source === 'ai');
expect('its confident answers now categorize those movements (source: AI)', stored.categorized > 0 && byAi.length >= stored.categorized, `${stored.categorized} merchants, ${byAi.length} movements`);
expect('AI never files an ATM-shaped withdrawal or a CUOTA FONDO', !byAi.some((t) => /TELUS PRADERA|CUOTA FONDO|SHELL SANTA ELISA/.test(t.raw_description)));
const { count: again } = await c.rpc('ai_merchant_candidates', {}, { count: 'exact', head: true });
expect('each merchant is asked once: no candidates left after answering', (again ?? 0) === 0 || ((await c.rpc('ai_merchant_candidates')).data as unknown[]).length === 0);
if (byAi[0]) {
  const groceries = (await c.from('categories').select('id').eq('key', 'groceries').is('user_id', null).single()).data!.id;
  await c.rpc('set_category', { p_transaction_id: byAi[0].id, p_category_id: groceries, p_apply_to_merchant: true });
  const after = (await c.from('transactions').select('category_id, category_source').eq('id', byAi[0].id).single()).data!;
  expect('your correction beats the AI answer', after.category_id === groceries && after.category_source === 'user');
}

// ---------------------------------------------------------------- the monthly report
const analysis = await loadMonthAnalysis(c, 'es', 'GTQ', '2026-10', '2026-11-30');
const packet = buildPacket(analysis);
console.log(`Packet: ${Object.keys(packet.facts).length} facts; rows ant ${packet.rows.ant.length}, recurring ${packet.rows.recurring.length}`);
let accepted: ReportResponse | null = null;
let attempts = 0;
let lastProblems: string[] = [];
while (attempts < 2 && !accepted) {
  attempts++;
  const r = await ai<{ report: ReportResponse; model: string }>(c, { action: 'report', language: 'es', packet: lastProblems.length ? { ...packet, previous_problems: lastProblems } : packet });
  lastProblems = checkReport(r.report, packet);
  if (lastProblems.length === 0) accepted = r.report;
  else console.log(`attempt ${attempts} rejected: ${lastProblems.join(' | ')}`);
}
expect(`DONE: the report passes the number check (attempts: ${attempts})`, !!accepted, lastProblems.join(' | '));
if (accepted) {
  const out = renderReport(accepted, packet, 'es');
  const all = [out.summary, ...out.findings.map((f) => f.text), ...out.suggestions.flatMap((s) => [s.habit, s.change, s.saving])].join('\n');
  expect('every placeholder is filled by code', !/\{\{/.test(all));
  expect('suggestions point at real habits or subscriptions, with their yearly cost', out.suggestions.every((s) => [...packet.rows.ant, ...packet.rows.recurring].includes(s.ref)));
  // Stored exactly as the app's action stores it, so the dashboard can show it.
  await c.from('insights').insert({ period: '2026-10-01', base_currency: 'GTQ', type: 'monthly_report', payload: { packet, language: 'es', model: 'gemini-3.5-flash-lite', response: accepted, attempts: [] } });
  console.log('\n--- informe de octubre (rendered) ---\n' + out.summary + '\n' + out.findings.map((f) => `• ${f.text}`).join('\n') + '\n' + out.suggestions.map((s) => `→ ${s.habit}: ${s.change} (${s.saving} al año)`).join('\n') + '\n');
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll milestone 7 checks passed');
process.exit(failed ? 1 : 0);

/**
 * Milestone 1 end-to-end check against the LOCAL Supabase stack only.
 * Signs up two throwaway users, imports the real statements in asset/ (git-ignored) out of order,
 * and checks reconciliation, continuity, deduplication and Row Level Security.
 * Prints counts and statuses only, never transaction rows.
 *   npx tsx scripts/integration-m1.mts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { detectAdapter, last4Of } from '../src/lib/ingest/adapters';
import { extractPages, sha256Hex, type PdfJsLike } from '../src/lib/ingest/pdf-text';
import { toImportArgs, type ImportResult } from '../src/lib/ingest/payload';
import { validateStatement } from '../src/lib/ingest/validate';

const URL = 'http://127.0.0.1:54321';
const KEY = fs.readFileSync('.env.local', 'utf8').match(/PUBLISHABLE_KEY=(\S+)/)![1];
if (!URL.includes('127.0.0.1')) throw new Error('Local stack only');

let failed = 0;
function expect(label: string, cond: boolean, extra = '') {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ` (${extra})` : ''}`);
  if (!cond) failed++;
}

async function newUser(): Promise<SupabaseClient> {
  const c = createClient(URL, KEY, { auth: { persistSession: false } });
  const email = `m1-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.test`;
  const { error } = await c.auth.signUp({ email, password: 'test-password-123' });
  if (error) throw error;
  return c;
}

async function load(file: string) {
  const data = new Uint8Array(fs.readFileSync(path.join('asset', file)));
  const pages = await extractPages(pdfjs as unknown as PdfJsLike, data);
  const adapter = detectAdapter(pages)!;
  const parsed = adapter.parse(pages)[0];
  return { parsed, hash: await sha256Hex(data), valid: validateStatement(parsed).ok };
}

async function importFile(c: SupabaseClient, accountId: string, f: Awaited<ReturnType<typeof load>>, hash = f.hash) {
  const { data, error } = await c.rpc('import_statement', toImportArgs(accountId, hash, f.parsed));
  if (error) throw error;
  return data as ImportResult;
}

const files = { ago: await load('0029-0150102-3-AGO-2026.pdf'), sep: await load('0029-0150102-3-SEP-2026.pdf'), oct: await load('0029-0150102-3-OCT-2026.pdf') };
expect('all three files reconcile in the browser-side check', files.ago.valid && files.sep.valid && files.oct.valid);

const a = await newUser();
const { data: settings } = await a.from('settings').select('language, base_currency').single();
expect('new user gets default settings', settings?.base_currency === 'GTQ', JSON.stringify(settings));

const { data: inst } = await a.from('institutions').select('id').eq('key', 'gt_continental').single();
const { data: acct, error: acctErr } = await a
  .from('accounts')
  .insert({ institution_id: inst!.id, type: 'checking', currency: 'GTQ', last4: last4Of(files.oct.parsed.accountNumber), alias: 'Monetaria G&T' })
  .select()
  .single();
if (acctErr) throw acctErr;

let r = await importFile(a, acct.id, files.oct);
expect('October first: ok, starts the ledger', r.status === 'ok' && r.added === 41, `${r.status}, added ${r.added}`);

r = await importFile(a, acct.id, files.ago);
expect('August next: gap before the ledger, needs review, rows held', r.status === 'needs_review' && r.held === 45, `${r.status}, held ${r.held}: ${r.problems?.join('; ')}`);

r = await importFile(a, acct.id, files.sep);
expect('September: closes exactly where October opens, ok', r.status === 'ok' && r.added === 48, `${r.status}, added ${r.added}`);

r = await importFile(a, acct.id, files.ago);
expect('August again: now contiguous, replaces the held import, ok', r.status === 'ok' && r.added === 45, `${r.status}, added ${r.added}`);

r = await importFile(a, acct.id, files.oct);
expect('October again, same file: stopped by its hash', r.status === 'duplicate_file');

r = await importFile(a, acct.id, files.oct, 'f'.repeat(64));
expect('October as a different file: every row already stored, nothing added', r.status === 'ok' && r.added === 0 && r.duplicates === 41, `${r.status}, added ${r.added}, duplicates ${r.duplicates}`);

const { count } = await a.from('transactions').select('*', { count: 'exact', head: true }).eq('status', 'confirmed');
expect('ledger holds each transaction once', count === 134, `${count} confirmed rows`);

const { data: acctAfter } = await a.from('accounts').select('opening_date, opening_balance, data_through').eq('id', acct.id).single();
const { data: bal } = await a.from('account_balances').select('balance').eq('account_id', acct.id).single();
expect('coverage is Aug 1 to Oct 31', acctAfter?.opening_date === '2026-08-01' && acctAfter?.data_through === '2026-10-31', JSON.stringify(acctAfter));
expect('ledger balance equals October closing 3,797.57', Number(bal?.balance) === 3797.57, String(bal?.balance));

const { data: imports } = await a.from('imports').select('status');
expect('three ok imports plus the re-import, no needs_review left', imports?.filter((i) => i.status === 'ok').length === 4 && !imports?.some((i) => i.status === 'needs_review'));

// Row Level Security: a second user sees nothing and cannot import into the first user's account.
const b = await newUser();
const { count: seen } = await b.from('transactions').select('*', { count: 'exact', head: true });
const { data: seenAccts } = await b.from('accounts').select('id');
expect('another user sees none of these transactions or accounts', seen === 0 && seenAccts?.length === 0);
const { error: rpcErr } = await b.rpc('import_statement', toImportArgs(acct.id, 'e'.repeat(64), files.oct.parsed));
expect('another user cannot import into this account', !!rpcErr && rpcErr.message.includes('account_not_found'), rpcErr?.message);
const { error: insErr } = await b.from('transactions').insert({
  account_id: acct.id, date: '2026-10-01', amount: -1, currency: 'GTQ', raw_description: 'x', kind: 'expense', source: 'manual', status: 'provisional', fingerprint: 'x',
});
expect('another user cannot write into this account', !!insErr, insErr?.message);

// Anonymous visitors see nothing at all.
const anon = createClient(URL, KEY, { auth: { persistSession: false } });
const { data: anonRows } = await anon.from('transactions').select('id');
expect('anonymous requests see no rows', (anonRows ?? []).length === 0);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll milestone 1 checks passed');
process.exit(failed ? 1 : 0);

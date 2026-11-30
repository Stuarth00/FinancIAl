/**
 * Local-only check: runs the adapters over the real statements in asset/ (git-ignored) and prints
 * whether each one reconciles. It prints totals and check results only, never transaction rows.
 *   npx tsx scripts/check-samples.mts [folder]
 */
import fs from 'node:fs';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { decodeCsv, detectAdapter, detectCsvAdapter, last4Of } from '../src/lib/ingest/adapters';
import { extractPages, type PdfJsLike } from '../src/lib/ingest/pdf-text';
import { validateStatement } from '../src/lib/ingest/validate';
import { centsToDecimal } from '../src/lib/money';

const dir = process.argv[2] ?? 'asset';
const files = fs.readdirSync(dir).filter((f) => /\.(pdf|csv)$/i.test(f)).sort();
let failures = 0;

for (const f of files) {
  const data = new Uint8Array(fs.readFileSync(path.join(dir, f)));
  let key = '';
  let statements;
  if (f.toLowerCase().endsWith('.csv')) {
    const text = decodeCsv(data);
    const csv = detectCsvAdapter(text);
    if (!csv) {
      console.log(`${f}: no adapter recognizes this layout`);
      failures++;
      continue;
    }
    key = csv.key;
    const mtime = fs.statSync(path.join(dir, f)).mtime;
    const local = `${mtime.getFullYear()}-${String(mtime.getMonth() + 1).padStart(2, '0')}-${String(mtime.getDate()).padStart(2, '0')}`;
    statements = csv.parse(text, { downloadedOn: local });
  } else {
    const pages = await extractPages(pdfjs as unknown as PdfJsLike, data);
    const adapter = detectAdapter(pages);
    if (!adapter) {
      console.log(`${f}: no adapter recognizes this layout`);
      failures++;
      continue;
    }
    key = adapter.key;
    statements = adapter.parse(pages);
  }
  for (const s of statements) {
    const v = validateStatement(s);
    if (!v.ok) failures++;
    console.log(
      `${f}: ${key} · account …${last4Of(s.accountNumber)} ${s.currency} · ${s.periodStart}..${s.periodEnd} · ` +
        `${s.rows.length} rows · opening ${centsToDecimal(s.opening)} closing ${centsToDecimal(s.closing)}` +
        `${s.payInFull != null ? ` · pay in full ${centsToDecimal(s.payInFull)} by ${s.dueDate}` : ''} · ` +
        `${v.ok ? 'RECONCILES' : `DOES NOT RECONCILE (difference ${centsToDecimal(v.difference)})`}`,
    );
    for (const c of v.checks.filter((c) => !c.ok)) console.log(`   ✗ ${c.name} expected=${c.expected} actual=${c.actual} ${c.detail ?? ''}`);
    for (const w of s.warnings) console.log(`   ! ${w}`);
  }
}
process.exit(failures ? 1 : 0);

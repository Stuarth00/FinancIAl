'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, CircleAlert, FileUp, Loader2, XCircle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decodeCsv, detectAdapter, detectCsvAdapter, last4Of } from '@/lib/ingest/adapters';
import { statementHash, toImportArgs, type ImportResult } from '@/lib/ingest/payload';
import { extractPages, sha256Hex, type PdfJsLike } from '@/lib/ingest/pdf-text';
import type { AccountType, ParsedStatement, Validation } from '@/lib/ingest/types';
import { validateStatement } from '@/lib/ingest/validate';
import { translator, type Lang } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { createClient } from '@/lib/supabase/client';
import { selectClass } from '../accounts/account-form';
import { createAccountForStatement } from '../accounts/actions';
import { prepareRates } from './actions';

export type ImportAccount = { id: string; alias: string; currency: 'GTQ' | 'USD'; last4: string | null; institutionKey: string };

type Part = { parsed: ParsedStatement; validation: Validation; accountId: string };
type Preview = { fileName: string; fileHash: string; adapterLabel: string; accountType: AccountType; parts: Part[] };
type PartResult = { currency: string; result: ImportResult | null; error?: string; skipped?: boolean };

async function loadPdfJs(): Promise<PdfJsLike> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  return pdfjs as unknown as PdfJsLike;
}

export function Importer({ lang, accounts }: { lang: Lang; accounts: ImportAccount[] }) {
  const t = translator(lang);
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [results, setResults] = useState<PartResult[] | null>(null);
  const [ratesNote, setRatesNote] = useState<string | null>(null);

  function reset() {
    setPreview(null);
    setResults(null);
    setError(null);
    setRatesNote(null);
    setNeedsPassword(false);
    setPassword('');
    if (fileRef.current) fileRef.current.value = '';
  }

  async function read() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setBusy('reading');
    setError(null);
    setPreview(null);
    setResults(null);
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const fileHash = await sha256Hex(data);
      let adapter: { label: string; accountType: AccountType } | null = null;
      let statements: ParsedStatement[] = [];
      if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
        // CSV: decoded here (BAC writes Windows-1252); a month-to-date export covers up to its download date.
        const text = decodeCsv(data);
        const csv = detectCsvAdapter(text);
        if (csv) {
          const d = new Date(file.lastModified);
          const downloadedOn = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          adapter = csv;
          statements = csv.parse(text, { downloadedOn });
        }
      } else {
        const pages = await extractPages(await loadPdfJs(), data, password || undefined);
        setNeedsPassword(false);
        const pdf = detectAdapter(pages);
        if (pdf) {
          adapter = pdf;
          statements = pdf.parse(pages);
        } else if (pages.some((p) => p.items.some((i) => /\bBAC\b|CREDOMATIC/i.test(i.str)))) {
          setError(t('bacPdfNotSupported'));
          return;
        }
      }
      if (!adapter) {
        setError(t('unknownLayout'));
        return;
      }
      const parts = statements.map((parsed) => {
        const match = accounts.find(
          (a) => a.institutionKey === parsed.institutionKey && a.currency === parsed.currency && a.last4 === last4Of(parsed.accountNumber),
        );
        return { parsed, validation: validateStatement(parsed), accountId: match?.id ?? '' };
      });
      setPreview({ fileName: file.name, fileHash, adapterLabel: adapter.label, accountType: adapter.accountType, parts });
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err?.name === 'PasswordException') {
        setNeedsPassword(true);
        setError(null);
      } else {
        setError(err?.message ?? String(e));
      }
    } finally {
      setBusy(null);
      setPassword('');
    }
  }

  function setAccount(index: number, accountId: string) {
    setPreview((p) => (p ? { ...p, parts: p.parts.map((x, i) => (i === index ? { ...x, accountId } : x)) } : p));
  }

  async function save() {
    if (!preview) return;
    setBusy('saving');
    setError(null);

    // Banguat rates for these dates first, so base amounts and cross-currency pairing can be computed.
    const starts = preview.parts.map((p) => p.parsed.periodStart).sort();
    const ends = preview.parts.map((p) => p.parsed.periodEnd).sort();
    const rates = await prepareRates(starts[0], ends[ends.length - 1]);
    setRatesNote(rates.ok ? null : `${t('ratesUnavailable')} (${rates.message ?? ''})`);

    const supabase = createClient();
    const out: PartResult[] = [];
    for (const part of preview.parts) {
      if (!part.accountId) {
        out.push({ currency: part.parsed.currency, result: null, skipped: true });
        continue;
      }
      const hash = await statementHash(preview.fileHash, part.parsed, preview.parts.length);
      const { data, error } = await supabase.rpc('import_statement', toImportArgs(part.accountId, hash, part.parsed));
      out.push({ currency: part.parsed.currency, result: (data as ImportResult) ?? null, error: error?.message });
    }
    setBusy(null);
    setResults(out);
    router.refresh();
  }

  const savable = preview?.parts.some((p) => p.accountId);

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-end">
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="file">{t('chooseFile')}</Label>
            <Input id="file" ref={fileRef} type="file" accept="application/pdf,.pdf,text/csv,.csv" onChange={() => void read()} disabled={busy !== null} />
          </div>
          {needsPassword && (
            <div className="flex flex-1 flex-col gap-1.5">
              <Label htmlFor="pdfpw">{t('pdfPassword')}</Label>
              <div className="flex gap-2">
                <Input id="pdfpw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
                <Button type="button" onClick={() => void read()} disabled={!password || busy !== null}>
                  OK
                </Button>
              </div>
            </div>
          )}
          {busy === 'reading' && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> {t('reading')}
            </p>
          )}
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <XCircle aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <AnimatePresence mode="wait">
        {results && (
          <motion.div key="results" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex flex-col gap-3">
            {ratesNote && (
              <Alert>
                <CircleAlert aria-hidden />
                <AlertDescription>{ratesNote}</AlertDescription>
              </Alert>
            )}
            {results.map((r) => (
              <ResultAlert key={r.currency} r={r} t={t} />
            ))}
            <Button variant="outline" className="self-start" onClick={reset}>
              <FileUp aria-hidden /> {t('importAnother')}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {preview && !results && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-6">
          <p className="text-sm text-muted-foreground">
            {preview.fileName} · {t('detected')}: {preview.adapterLabel}
          </p>
          {preview.parts.map((part, i) => (
            <PartPreview
              key={part.parsed.currency + i}
              part={part}
              lang={lang}
              accounts={accounts}
              accountType={preview.accountType}
              onAccount={(id) => setAccount(i, id)}
            />
          ))}
          <Button onClick={() => void save()} disabled={!savable || busy !== null} className="h-9 self-start">
            {busy === 'saving' ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {busy === 'saving' ? t('saving') : t('saveImport')}
          </Button>
        </motion.div>
      )}
    </div>
  );
}

function ResultAlert({ r, t }: { r: PartResult; t: ReturnType<typeof translator> }) {
  if (r.skipped) {
    return (
      <Alert>
        <CircleAlert aria-hidden />
        <AlertTitle>
          {r.currency}: {t('partSkipped')}
        </AlertTitle>
      </Alert>
    );
  }
  if (r.error || !r.result) {
    return (
      <Alert variant="destructive">
        <XCircle aria-hidden />
        <AlertTitle>{r.currency}</AlertTitle>
        <AlertDescription>{r.error}</AlertDescription>
      </Alert>
    );
  }
  const res = r.result;
  return (
    <Alert variant={res.status === 'needs_review' ? 'destructive' : 'default'}>
      {res.status === 'ok' ? <CheckCircle2 aria-hidden /> : <CircleAlert aria-hidden />}
      <AlertTitle>
        {r.currency}: {res.status === 'ok' ? t('resultOk') : res.status === 'duplicate_file' ? t('resultDuplicateFile') : t('resultNeedsReview')}
      </AlertTitle>
      {res.status !== 'duplicate_file' && (
        <AlertDescription className="flex flex-col gap-1">
          <span className="tabular-nums">
            {t('added')}: {res.added} · {t('duplicates')}: {res.duplicates} · {t('held')}: {res.held}
          </span>
          {res.problems?.map((pr) => (
            <span key={pr}>{pr}</span>
          ))}
        </AlertDescription>
      )}
    </Alert>
  );
}

function PartPreview({
  part,
  lang,
  accounts,
  accountType,
  onAccount,
}: {
  part: Part;
  lang: Lang;
  accounts: ImportAccount[];
  accountType: AccountType;
  onAccount: (id: string) => void;
}) {
  const t = translator(lang);
  const router = useRouter();
  const [created, setCreated] = useState<{ id: string; label: string } | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const p = part.parsed;
  const v = part.validation;
  const credits = p.rows.filter((r) => r.amount > 0);
  const debits = p.rows.filter((r) => r.amount < 0);
  const candidates = accounts.filter((a) => a.currency === p.currency);
  const last4 = last4Of(p.accountNumber);
  const suggestedAlias = `${t(accountType)} ${p.currency} …${last4}`;

  async function createMissing() {
    setCreating(true);
    setCreateError(null);
    const res = await createAccountForStatement({
      institutionKey: p.institutionKey,
      type: accountType as 'checking' | 'savings' | 'credit_card',
      currency: p.currency,
      last4,
      alias: suggestedAlias,
    });
    setCreating(false);
    if (res.error || !res.id) {
      setCreateError(res.error);
      return;
    }
    setCreated({ id: res.id, label: suggestedAlias });
    onAccount(res.id);
    router.refresh();
  }
  const waivable = p.rows.find((r) => r.hint === 'waivable_charge');

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {p.currency} · {p.periodStart} → {p.periodEnd} · …{last4Of(p.accountNumber)}
            {v.ok ? (
              <Badge variant="secondary">
                <CheckCircle2 aria-hidden /> {t('reconciles')}
              </Badge>
            ) : (
              <Badge variant="destructive">
                <XCircle aria-hidden /> {t('status_needs_review')}
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat label={t('opening')} value={formatMoney(p.opening, p.currency, lang)} />
            <Stat label={`${t('credits')} (${credits.length})`} value={formatMoney(credits.reduce((s, r) => s + r.amount, 0), p.currency, lang)} />
            <Stat label={`${t('debits')} (${debits.length})`} value={formatMoney(debits.reduce((s, r) => s + r.amount, 0), p.currency, lang)} />
            <Stat label={t('closing')} value={formatMoney(p.closing, p.currency, lang)} />
            {p.payInFull != null && <Stat label={t('payInFull')} value={formatMoney(p.payInFull, p.currency, lang)} />}
            {p.dueDate && <Stat label={t('dueDate')} value={p.dueDate} />}
            {waivable && <Stat label={t('waivableCharge')} value={formatMoney(-waivable.amount, p.currency, lang)} />}
          </dl>

          <div className="flex flex-col gap-1 text-sm">
            <p className="font-medium">{t('checks')}</p>
            <ul className="flex flex-col gap-0.5">
              {v.checks.map((c, i) => (
                <li key={`${c.name}-${i}`} className="flex items-center gap-2">
                  {c.ok ? <CheckCircle2 className="size-4 text-emerald-600" aria-hidden /> : <XCircle className="size-4 text-destructive" aria-hidden />}
                  <span className="font-mono text-xs">{c.name}</span>
                  {!c.ok && c.detail && <span className="text-xs text-muted-foreground">{c.detail}</span>}
                </li>
              ))}
            </ul>
            {!v.ok && (
              <p className="text-destructive">
                {t('doesNotReconcile')} · {t('difference')}: {formatMoney(v.difference, p.currency, lang)}
              </p>
            )}
          </div>

          {p.warnings.length > 0 && (
            <Alert>
              <CircleAlert aria-hidden />
              <AlertTitle>{t('warnings')}</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {p.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-1.5 sm:max-w-sm">
            <Label htmlFor={`account-${p.currency}`}>{t('account')}</Label>
            <select id={`account-${p.currency}`} className={selectClass} value={part.accountId} onChange={(e) => onAccount(e.target.value)}>
              <option value="">—</option>
              {candidates.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.alias} {a.last4 ? `…${a.last4}` : ''} {a.currency}
                </option>
              ))}
              {created && !candidates.some((a) => a.id === created.id) && <option value={created.id}>{created.label}</option>}
            </select>
            {!part.accountId && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs text-destructive">{t('noMatchingAccount')}</p>
                {last4.length === 4 && accountType !== 'cash' && (
                  <Button type="button" variant="outline" size="sm" className="self-start" disabled={creating} onClick={() => void createMissing()}>
                    {t('createAccountFor')}: {suggestedAlias}
                  </Button>
                )}
                {createError && <p className="text-xs text-destructive">{createError}</p>}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {p.rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('date')}</TableHead>
                {p.rows.some((r) => r.postingDate) && <TableHead>{t('postingDate')}</TableHead>}
                <TableHead>{t('description')}</TableHead>
                <TableHead>{t('reference')}</TableHead>
                <TableHead className="text-right">{t('amount')}</TableHead>
                <TableHead className="text-right">{t('balance')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.rows.map((r, i) => (
                <TableRow key={`${r.bankRef ?? ''}-${i}`} className={r.hint?.startsWith('waivable') ? 'text-muted-foreground' : ''}>
                  <TableCell className="tabular-nums whitespace-nowrap">{r.date}</TableCell>
                  {p.rows.some((x) => x.postingDate) && <TableCell className="tabular-nums whitespace-nowrap">{r.postingDate}</TableCell>}
                  <TableCell className="max-w-[22rem] truncate" title={r.description}>
                    {r.description}
                    {r.installment && <span className="ml-2 text-xs text-muted-foreground">{`${r.installment.n}/${r.installment.total}`}</span>}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{r.bankRef}</TableCell>
                  <TableCell className={`text-right tabular-nums ${r.amount > 0 ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
                    {formatMoney(r.amount, r.currency, lang)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {r.balance === null ? '' : formatMoney(r.balance, r.currency, lang)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

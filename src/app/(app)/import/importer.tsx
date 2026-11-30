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
import { detectAdapter, last4Of } from '@/lib/ingest/adapters';
import { toImportArgs, type ImportResult } from '@/lib/ingest/payload';
import { extractPages, sha256Hex, type PdfJsLike } from '@/lib/ingest/pdf-text';
import type { ParsedStatement, Validation } from '@/lib/ingest/types';
import { validateStatement } from '@/lib/ingest/validate';
import { translator, type Lang } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { createClient } from '@/lib/supabase/client';
import { selectClass } from '../accounts/account-form';

export type ImportAccount = { id: string; alias: string; currency: 'GTQ' | 'USD'; last4: string | null; institutionKey: string };

type Preview = { fileName: string; hash: string; parsed: ParsedStatement; validation: Validation; adapterLabel: string };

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
  const [accountId, setAccountId] = useState<string>('');
  const [result, setResult] = useState<ImportResult | null>(null);

  function reset() {
    setPreview(null);
    setResult(null);
    setError(null);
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
    setResult(null);
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const hash = await sha256Hex(data);
      const pages = await extractPages(await loadPdfJs(), data, password || undefined);
      setNeedsPassword(false);
      const adapter = detectAdapter(pages);
      if (!adapter) {
        setError(t('unknownLayout'));
        return;
      }
      const parsed = adapter.parse(pages);
      const validation = validateStatement(parsed);
      const match = accounts.find(
        (a) => a.institutionKey === parsed.institutionKey && a.currency === parsed.currency && a.last4 === last4Of(parsed.accountNumber),
      );
      setAccountId(match?.id ?? '');
      setPreview({ fileName: file.name, hash, parsed, validation, adapterLabel: adapter.label });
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

  async function save() {
    if (!preview || !accountId) return;
    setBusy('saving');
    setError(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc('import_statement', toImportArgs(accountId, preview.hash, preview.parsed));
    setBusy(null);
    if (error) {
      setError(error.message);
      return;
    }
    setResult(data as ImportResult);
    router.refresh();
  }

  const p = preview?.parsed;
  const credits = p?.rows.filter((r) => r.amount > 0) ?? [];
  const debits = p?.rows.filter((r) => r.amount < 0) ?? [];
  const candidates = p ? accounts.filter((a) => a.currency === p.currency) : [];

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-end">
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="file">{t('chooseFile')}</Label>
            <Input id="file" ref={fileRef} type="file" accept="application/pdf,.pdf" onChange={() => void read()} disabled={busy !== null} />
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
        {result && (
          <motion.div key="result" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <Alert variant={result.status === 'needs_review' ? 'destructive' : 'default'}>
              {result.status === 'ok' ? <CheckCircle2 aria-hidden /> : <CircleAlert aria-hidden />}
              <AlertTitle>
                {result.status === 'ok' ? t('resultOk') : result.status === 'duplicate_file' ? t('resultDuplicateFile') : t('resultNeedsReview')}
              </AlertTitle>
              {result.status !== 'duplicate_file' && (
                <AlertDescription className="flex flex-col gap-1">
                  <span className="tabular-nums">
                    {t('added')}: {result.added} · {t('duplicates')}: {result.duplicates} · {t('held')}: {result.held}
                  </span>
                  {result.problems?.map((pr) => (
                    <span key={pr}>{pr}</span>
                  ))}
                </AlertDescription>
              )}
            </Alert>
            <Button variant="outline" className="mt-3" onClick={reset}>
              <FileUp aria-hidden /> {t('importAnother')}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {preview && p && !result && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                {preview.fileName}
                {preview.validation.ok ? (
                  <Badge variant="secondary">
                    <CheckCircle2 aria-hidden /> {t('reconciles')}
                  </Badge>
                ) : (
                  <Badge variant="destructive">
                    <XCircle aria-hidden /> {t('status_needs_review')}
                  </Badge>
                )}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {t('detected')}: {preview.adapterLabel} · {p.periodStart} → {p.periodEnd} · …{last4Of(p.accountNumber)} {p.currency}
              </p>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <Stat label={t('opening')} value={formatMoney(p.opening, p.currency, lang)} />
                <Stat label={`${t('credits')} (${credits.length})`} value={formatMoney(credits.reduce((s, r) => s + r.amount, 0), p.currency, lang)} />
                <Stat label={`${t('debits')} (${debits.length})`} value={formatMoney(debits.reduce((s, r) => s + r.amount, 0), p.currency, lang)} />
                <Stat label={t('closing')} value={formatMoney(p.closing, p.currency, lang)} />
              </dl>

              <div className="flex flex-col gap-1 text-sm">
                <p className="font-medium">{t('checks')}</p>
                <ul className="flex flex-col gap-0.5">
                  {preview.validation.checks.map((c, i) => (
                    <li key={`${c.name}-${i}`} className="flex items-center gap-2">
                      {c.ok ? <CheckCircle2 className="size-4 text-emerald-600" aria-hidden /> : <XCircle className="size-4 text-destructive" aria-hidden />}
                      <span className="font-mono text-xs">{c.name}</span>
                      {!c.ok && c.detail && <span className="text-xs text-muted-foreground">{c.detail}</span>}
                    </li>
                  ))}
                </ul>
                {!preview.validation.ok && (
                  <p className="text-destructive">
                    {t('doesNotReconcile')} · {t('difference')}: {formatMoney(preview.validation.difference, p.currency, lang)}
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

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex flex-1 flex-col gap-1.5">
                  <Label htmlFor="account">{t('account')}</Label>
                  <select id="account" className={selectClass} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    <option value="">—</option>
                    {candidates.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.alias} {a.last4 ? `…${a.last4}` : ''} {a.currency}
                      </option>
                    ))}
                  </select>
                  {!accountId && <p className="text-xs text-destructive">{t('noMatchingAccount')}</p>}
                </div>
                <Button onClick={() => void save()} disabled={!accountId || busy !== null} className="h-8">
                  {busy === 'saving' ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {busy === 'saving' ? t('saving') : t('saveImport')}
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('date')}</TableHead>
                  <TableHead>{t('description')}</TableHead>
                  <TableHead>{t('reference')}</TableHead>
                  <TableHead className="text-right">{t('amount')}</TableHead>
                  <TableHead className="text-right">{t('balance')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {p.rows.map((r, i) => (
                  <TableRow key={`${r.bankRef ?? ''}-${i}`}>
                    <TableCell className="tabular-nums whitespace-nowrap">{r.date}</TableCell>
                    <TableCell className="max-w-[22rem] truncate" title={r.description}>
                      {r.description}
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
        </motion.div>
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

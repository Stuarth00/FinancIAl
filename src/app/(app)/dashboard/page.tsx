import Link from 'next/link';
import { CheckCircle2, CircleAlert, CircleDashed } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  monthEnd,
  monthKey,
  monthRange,
  monthState,
  monthStart,
  monthlySeries,
  summarize,
  trends,
  type AccountCoverage,
  type TotalRow,
} from '@/lib/analysis/month';
import { renderReport, type Packet, type ReportResponse } from '@/lib/ai/report';
import { decimalToCents, formatMoney } from '@/lib/money';
import { requireSession } from '@/lib/session';
import { selectClass } from '../accounts/account-form';
import { MonthlyChart } from './monthly-chart';
import { ReportButton } from './report-button';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

function localMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function pct(x: number | null, lang: 'es' | 'en', signed = false): string {
  if (x === null || !Number.isFinite(x)) return '—';
  const v = Math.round(x * 100);
  return `${signed && v > 0 ? '+' : ''}${v}%`.replace('.', lang === 'es' ? ',' : '.');
}

export default async function DashboardPage({ searchParams }: PageProps<'/dashboard'>) {
  const { supabase, lang, baseCurrency, t } = await requireSession();
  const sp = await searchParams;

  const current = localMonth();
  const { data: first } = await supabase.from('transactions').select('date').order('date', { ascending: true }).limit(1).maybeSingle();
  const firstMonth = first ? monthKey(first.date as string) : current;
  const months = monthRange(firstMonth < current ? firstMonth : current, current);
  const month = typeof sp.m === 'string' && months.includes(sp.m) ? sp.m : current;

  const [{ data: totals }, { data: coverageRows }, { data: categories }, { data: attention }, { data: insight }] = await Promise.all([
    supabase.rpc('monthly_totals', { p_from: monthStart(months[0]), p_to: monthEnd(current) }),
    supabase.rpc('month_coverage', { p_month: monthStart(month) }),
    supabase.from('my_categories').select('id, name_es, name_en'),
    supabase.rpc('ledger_attention'),
    supabase
      .from('insights')
      .select('payload, created_at')
      .eq('period', `${month}-01`)
      .eq('type', 'monthly_report')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const stored = insight?.payload as { packet: Packet; response: ReportResponse; model: string } | undefined;
  const report = stored?.response ? renderReport(stored.response, stored.packet, lang) : null;

  const rows: TotalRow[] = ((totals ?? []) as { month: string; bucket: string; category_id: string | null; kind: 'expense' | 'income'; confirmed: number; provisional: number; movements: number; missing_rate: number }[]).map((r) => ({
    month: r.month.slice(0, 7),
    bucket: r.bucket,
    categoryId: r.category_id,
    kind: r.kind,
    confirmed: decimalToCents(r.confirmed),
    provisional: decimalToCents(r.provisional),
    movements: r.movements,
    missingRate: r.missing_rate,
  }));
  type CovRow = { account_id: string; alias: string; type: AccountCoverage['type']; currency: 'GTQ' | 'USD'; gates: boolean; opening_date: string | null; data_through: string | null; covers: boolean };
  const coverage = (coverageRows ?? []) as CovRow[];
  const accounts: AccountCoverage[] = coverage.map((c) => ({
    accountId: c.account_id,
    alias: c.alias,
    type: c.type,
    currency: c.currency,
    gates: c.gates,
    openingDate: c.opening_date,
    dataThrough: c.data_through,
  }));

  const stateOf = new Map(months.map((m) => [m, monthState(accounts, m)]));
  const complete = new Set(months.filter((m) => stateOf.get(m)!.state === 'complete'));
  const { state, missing } = stateOf.get(month)!;
  const summary = summarize(rows, month);
  const trend = trends(rows, month, complete);
  const trendOf = new Map(trend.list.map((x) => [x.bucket, x]));
  const chartMonths = months.slice(-12);
  const series = monthlySeries(rows, chartMonths).map((p) => ({ ...p, complete: complete.has(p.month), selected: p.month === month }));

  const nameOf = new Map((categories ?? []).map((c) => [c.id as string, (lang === 'en' ? c.name_en : c.name_es) as string]));
  const bucketName = (bucket: string) =>
    bucket === 'unitemized' ? t('bucket_unitemized') : bucket === 'uncategorized' ? t('bucket_uncategorized') : (nameOf.get(bucket) ?? bucket);
  const fmt = (cents: number) => formatMoney(cents, baseCurrency, lang);
  const att = (attention ?? {}) as { review_open?: number; uncategorized?: number; pending_pairing?: number; missing_rate?: number };
  const maxSpend = Math.max(1, ...summary.spending.map((b) => b.amount));
  const empty = summary.income === 0 && summary.expenses === 0 && summary.provisionalExpenses === 0 && summary.provisionalIncome === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t('dashboardTitle')}</h1>
          <p className="text-xs text-muted-foreground">
            {t('amountsIn')} {baseCurrency}
          </p>
        </div>
        <form action="/dashboard" className="flex items-center gap-2">
          <select name="m" defaultValue={month} className={`${selectClass} w-auto`}>
            {[...months].reverse().map((m) => (
              <option key={m} value={m}>
                {m}
                {stateOf.get(m)!.state === 'partial' ? ` · ${t('partialShort')}` : ''}
              </option>
            ))}
          </select>
          <button type="submit" className="h-8 rounded-lg border px-3 text-sm">
            OK
          </button>
        </form>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {state === 'complete' ? (
          <Badge variant="secondary">
            <CheckCircle2 aria-hidden /> {t('monthComplete')}
          </Badge>
        ) : state === 'partial' ? (
          <Badge variant="outline">
            <CircleDashed aria-hidden /> {t('monthPartial')}
          </Badge>
        ) : (
          <Badge variant="outline">{t('monthNoData')}</Badge>
        )}
        {state === 'partial' && (
          <span className="text-muted-foreground">
            {t('partialBecause')}
            {missing.map((a) => `${a.alias} (${a.dataThrough ? `${t('dataThrough').toLowerCase()} ${a.dataThrough}` : t('noData').toLowerCase()})`).join(', ')}
          </span>
        )}
      </div>

      {((att.review_open ?? 0) > 0 || (att.uncategorized ?? 0) > 0 || (att.pending_pairing ?? 0) > 0 || (att.missing_rate ?? 0) > 0) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-sm text-muted-foreground">
          <CircleAlert className="size-4 self-center" aria-hidden />
          {(att.review_open ?? 0) > 0 && (
            <Link href="/review" className="underline-offset-4 hover:underline">
              {att.review_open} {t('attentionReview')}
            </Link>
          )}
          {(att.uncategorized ?? 0) > 0 && (
            <Link href="/transactions?f=uncategorized" className="underline-offset-4 hover:underline">
              {att.uncategorized} {t('attentionUncategorized')}
            </Link>
          )}
          {(att.pending_pairing ?? 0) > 0 && (
            <span>
              {att.pending_pairing} {t('attentionPending')}
            </span>
          )}
          {(att.missing_rate ?? 0) > 0 && (
            <span>
              {att.missing_rate} {t('attentionRate')}
            </span>
          )}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t('incomeLabel')} value={fmt(summary.income)} note={summary.provisionalIncome ? `+ ${fmt(summary.provisionalIncome)} ${t('plusProvisional')}` : null} />
        <Tile label={t('spendingLabel')} value={fmt(summary.expenses)} note={summary.provisionalExpenses ? `+ ${fmt(summary.provisionalExpenses)} ${t('plusProvisional')}` : null} />
        <Tile label={t('netLabel')} value={fmt(summary.net)} note={null} />
        <Tile label={t('savingsRate')} value={pct(summary.savingsRate, lang)} note={null} />
      </dl>

      {!empty && (
        <Card>
          <CardHeader>
            <CardTitle>{t('reportTitle')}</CardTitle>
            {!report && <p className="text-sm text-muted-foreground">{t('reportIntro')}</p>}
            {report && state !== 'complete' && <p className="text-xs text-muted-foreground">{t('partialReportNote')}</p>}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {report && (
              <>
                <p className="leading-relaxed">{report.summary}</p>
                {report.findings.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-sm font-medium">{t('findingsTitle')}</p>
                    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
                      {report.findings.map((f, i) => (
                        <li key={i}>{f.text}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {report.suggestions.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium">{t('suggestionsTitle')}</p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {report.suggestions.map((s, i) => (
                        <div key={i} className="flex flex-col gap-1 rounded-xl border p-3 text-sm">
                          <span className="font-medium">{s.habit}</span>
                          <span className="text-muted-foreground">{s.change}</span>
                          <span className="mt-auto pt-1 font-semibold tabular-nums">
                            {s.saving} <span className="text-xs font-normal text-muted-foreground">{t('savingPerYear')}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {t('writtenBy')} {stored?.model} · {(insight?.created_at as string | undefined)?.slice(0, 10)} · {t('numbersChecked')}
                </p>
              </>
            )}
            <ReportButton lang={lang} month={month} hasReport={!!report} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('monthlyChart')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <MonthlyChart lang={lang} data={series} currency={baseCurrency} />
          <p className="text-xs text-muted-foreground">* {t('monthPartial').toLowerCase()}</p>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t('showTable')}</summary>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('month')}</TableHead>
                  <TableHead className="text-right">{t('incomeLabel')}</TableHead>
                  <TableHead className="text-right">{t('spendingLabel')}</TableHead>
                  <TableHead>{t('status')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...series].reverse().map((p) => (
                  <TableRow key={p.month}>
                    <TableCell className="tabular-nums">{p.month}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(p.income)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(p.expenses)}</TableCell>
                    <TableCell className="text-muted-foreground">{p.complete ? t('monthComplete') : t('monthPartial')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </details>
        </CardContent>
      </Card>

      {empty ? (
        <p className="text-muted-foreground">{t('nothingThisMonth')}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>{t('spendingByCategory')}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {trend.baseMonths.length === 3
                  ? `${t('trendBase')} ${[...trend.baseMonths].reverse().join(', ')}`
                  : `${t('trendNeedsMonths')} ${[...complete].sort().join(', ') || '—'}`}
              </p>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('category')}</TableHead>
                    <TableHead className="text-right">{t('amount')}</TableHead>
                    <TableHead className="text-right">{t('share')}</TableHead>
                    <TableHead className="text-right">{t('vsPrevious')}</TableHead>
                    <TableHead className="text-right">{t('average3')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.spending.map((b) => {
                    const tr = trendOf.get(b.bucket);
                    return (
                      <TableRow key={b.bucket}>
                        <TableCell className="min-w-[11rem]">
                          <div className="flex flex-col gap-1">
                            <span>{bucketName(b.bucket)}</span>
                            <span className="h-1.5 rounded-full bg-[var(--series-bar)]" style={{ width: `${Math.max(2, (b.amount / maxSpend) * 100)}%` }} aria-hidden />
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(b.amount)}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{pct(b.share, lang)}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{tr?.previous == null ? '—' : fmt(tr.previous)}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {tr?.average == null ? '—' : `${fmt(tr.average)}${tr.changeVsAverage !== null ? ` (${tr.changeVsAverage > 0 ? '▲' : '▼'} ${pct(Math.abs(tr.changeVsAverage), lang)})` : ''}`}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('incomeByCategory')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-2 text-sm">
                {summary.incomeBy.map((b) => (
                  <li key={b.bucket} className="flex items-baseline justify-between gap-3">
                    <span>{bucketName(b.bucket)}</span>
                    <span className="tabular-nums">{fmt(b.amount)}</span>
                  </li>
                ))}
                {summary.incomeBy.length === 0 && <li className="text-muted-foreground">—</li>}
              </ul>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('coverageTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2 text-sm">
            {coverage.map((c) => (
              <li key={c.account_id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  {c.covers ? (
                    <CheckCircle2 className="size-4 text-emerald-600" aria-label={t('coversMonth')} />
                  ) : (
                    <CircleDashed className="size-4 text-muted-foreground" aria-label={t('notCovered')} />
                  )}
                  {c.alias} <span className="text-xs text-muted-foreground">{c.currency}</span>
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {c.type === 'cash'
                    ? t('alwaysCurrent')
                    : c.data_through
                      ? `${t('dataThrough')} ${c.data_through}`
                      : t('noData')}
                  {!c.gates && c.type !== 'cash' ? ` · ${t('doesNotGate')}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string | null }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-muted-foreground tabular-nums">{note}</dd>}
    </div>
  );
}

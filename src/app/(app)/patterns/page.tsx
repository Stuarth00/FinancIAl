import Link from 'next/link';
import { CircleAlert, Repeat, TrendingUp, Wallet } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { addMonths, monthKey, monthRange, monthState, type AccountCoverage } from '@/lib/analysis/month';
import { antSpends, cashByMonth, recurringCharges, unusualMonth, type Row } from '@/lib/analysis/patterns';
import { translator, type Lang } from '@/lib/i18n';
import { decimalToCents, formatMoney } from '@/lib/money';
import { requireSession } from '@/lib/session';
import { selectClass } from '../accounts/account-form';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

function localDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

type Movement = { id: string; date: string; description: string; account: string; amount: number };

export default async function PatternsPage({ searchParams }: PageProps<'/patterns'>) {
  const { supabase, lang, baseCurrency, t } = await requireSession();
  const sp = await searchParams;
  const today = localDate();
  const current = monthKey(today);
  const from = `${addMonths(current, -11)}-01`;

  const [{ data: raw }, { data: coverageRows }, { data: categories }, { data: wallet }, { data: rate }] = await Promise.all([
    supabase.rpc('analysis_rows', { p_from: from, p_to: today }),
    supabase.rpc('month_coverage', { p_month: `${current}-01` }),
    supabase.from('my_categories').select('id, name_es, name_en'),
    supabase.from('accounts').select('id').eq('type', 'cash').eq('currency', 'GTQ').limit(1).maybeSingle(),
    supabase.from('exchange_rates').select('rate').eq('currency', 'USD').order('date', { ascending: false }).limit(1).maybeSingle(),
  ]);

  type RawRow = { id: string; account_id: string; date: string; amount_base: number; kind: 'expense' | 'income'; category_id: string | null; category_group: Row['group']; merchant_key: string; description: string; account_alias: string; installment: boolean; hint: string | null };
  const rows: Row[] = ((raw ?? []) as RawRow[]).map((r) => ({
    id: r.id,
    accountId: r.account_id,
    date: r.date,
    amount: decimalToCents(r.amount_base),
    kind: r.kind,
    categoryId: r.category_id,
    group: r.category_group,
    merchant: r.merchant_key,
    description: r.description,
    account: r.account_alias,
    installment: r.installment,
    hint: r.hint,
  }));

  // Same month completeness as the dashboard.
  type CovRow = { account_id: string; alias: string; type: AccountCoverage['type']; currency: 'GTQ' | 'USD'; gates: boolean; opening_date: string | null; data_through: string | null };
  const accounts: AccountCoverage[] = ((coverageRows ?? []) as CovRow[]).map((c) => ({
    accountId: c.account_id,
    alias: c.alias,
    type: c.type,
    currency: c.currency,
    gates: c.gates,
    openingDate: c.opening_date,
    dataThrough: c.data_through,
  }));
  const firstMonth = rows.length ? monthKey(rows[0].date) : current;
  const months = monthRange(firstMonth, current);
  const complete = new Set(months.filter((m) => monthState(accounts, m).state === 'complete'));
  const latestComplete = [...complete].sort().pop();
  const month = typeof sp.m === 'string' && months.includes(sp.m) ? sp.m : (latestComplete ?? current);

  // Q75, or its USD equivalent when the base currency is USD (SDD §7).
  const ceiling = baseCurrency === 'USD' && rate?.rate ? Math.round(7500 / Number(rate.rate)) : 7500;
  const ant = antSpends(rows, month, ceiling);
  const recurring = recurringCharges(rows, today);
  const unusual = unusualMonth(rows, month, complete);

  const { data: withdrawalRows } = wallet
    ? await supabase.from('transactions').select('id, date, amount, raw_description').eq('account_id', wallet.id).not('mirror_of', 'is', null).gte('date', from)
    : { data: [] as { id: string; date: string; amount: number; raw_description: string }[] };
  const withdrawals = (withdrawalRows ?? []).map((w) => ({ id: w.id as string, date: w.date as string, amount: decimalToCents(w.amount as number), description: w.raw_description as string }));
  const cash = wallet ? cashByMonth(rows, wallet.id, withdrawals) : [];

  const byId = new Map<string, Movement>([
    ...rows.map((r) => [r.id, { id: r.id, date: r.date, description: r.description, account: r.account, amount: r.amount }] as const),
    ...withdrawals.map((w) => [w.id, { id: w.id, date: w.date, description: w.description, account: t('cashWalletLabel'), amount: w.amount }] as const),
  ]);
  const nameOf = new Map((categories ?? []).map((c) => [c.id as string, (lang === 'en' ? c.name_en : c.name_es) as string]));
  const catName = (id: string | null) => (id ? (nameOf.get(id) ?? '') : t('bucket_uncategorized'));
  const bucketName = (b: string) => (b === 'unitemized' ? t('bucket_unitemized') : b === 'uncategorized' ? t('bucket_uncategorized') : catName(b));
  const fmt = (cents: number) => formatMoney(cents, baseCurrency, lang);
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t('patternsTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('patternsIntro')}</p>
        </div>
        <form action="/patterns" className="flex items-center gap-2">
          <select name="m" defaultValue={month} className={`${selectClass} w-auto`}>
            {[...months].reverse().map((m) => (
              <option key={m} value={m}>
                {m}
                {complete.has(m) ? '' : ` · ${t('partialShort')}`}
              </option>
            ))}
          </select>
          <button type="submit" className="h-8 rounded-lg border px-3 text-sm">
            OK
          </button>
        </form>
      </div>

      {/* ------------------------------------------------------------ ant-spends */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="size-5" aria-hidden /> {t('antTitle')} · {month}
          </CardTitle>
          <p className="text-sm text-muted-foreground">{t('antIntro').replace('{ceiling}', fmt(ceiling))}</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {ant.habits.length === 0 ? (
            <p className="text-muted-foreground">{t('antNone')}</p>
          ) : (
            <>
              <p className="text-sm">
                <span className="text-2xl font-semibold tabular-nums">{fmt(ant.antTotal)}</span>{' '}
                <span className="text-muted-foreground">
                  · {pct(ant.share)} {t('antShare')} ({fmt(ant.discretionaryTotal)})
                </span>
              </p>
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium">{t('topHabits')}</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  {ant.top.map((h) => (
                    <div key={h.type + h.key} className="flex flex-col gap-1 rounded-xl border p-4">
                      <p className="truncate text-sm font-medium" title={h.type === 'merchant' ? h.key : catName(h.key)}>
                        {h.type === 'merchant' ? h.key : catName(h.key)}
                      </p>
                      <p className="text-2xl font-semibold tabular-nums">{fmt(h.yearly)}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {t('perYear')} · {h.count} {t('purchases')} × {fmt(h.average)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex flex-col divide-y rounded-lg border">
                {ant.habits.map((h) => (
                  <Finding
                    key={h.type + h.key}
                    lang={lang}
                    title={`${h.type === 'merchant' ? h.key : catName(h.key)}`}
                    subtitle={`${h.type === 'merchant' ? `${t('habitMerchant')} · ${catName(h.categoryId)}` : t('habitCategory')} · ${h.count} ${t('purchases')} · ${t('averageTicket')} ${fmt(h.average)}`}
                    value={`${fmt(h.total)} · ${t('inTwelveMonths')} ${fmt(h.yearly)}`}
                    movements={h.transactionIds.map((id) => byId.get(id)!).filter(Boolean)}
                    currency={baseCurrency}
                    href={h.type === 'merchant' ? `/transactions?m=${month}&q=${encodeURIComponent(h.key)}` : `/transactions?m=${month}`}
                  />
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------ recurring */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Repeat className="size-5" aria-hidden /> {t('recurringTitle')}
          </CardTitle>
          <p className="text-sm text-muted-foreground">{t('recurringIntro')}</p>
        </CardHeader>
        <CardContent>
          {recurring.length === 0 ? (
            <p className="text-muted-foreground">{t('recurringNone')}</p>
          ) : (
            <div className="flex flex-col divide-y rounded-lg border">
              {recurring.map((r) => (
                <Finding
                  key={r.merchant}
                  lang={lang}
                  title={r.merchant}
                  subtitle={`${catName(r.categoryId)} · ${t('every')} ~${r.cadenceDays} ${t('daysWord')} · ${t('lastCharge')} ${r.last} · ${t('nextCharge')} ${r.nextExpected}`}
                  value={`${fmt(r.amount)} · ${fmt(r.yearly)} ${t('perYear')}`}
                  badges={[
                    ...(r.priceChange ? [`${t('priceChange')}: ${fmt(r.priceChange.from)} → ${fmt(r.priceChange.to)} (${r.priceChange.date})`] : []),
                    ...(r.stale ? [t('stale')] : []),
                  ]}
                  movements={r.transactionIds.map((id) => byId.get(id)!).filter(Boolean)}
                  currency={baseCurrency}
                  href={`/transactions?m=${r.last.slice(0, 7)}&q=${encodeURIComponent(r.merchant)}`}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------ unusual months */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CircleAlert className="size-5" aria-hidden /> {t('unusualTitle')} · {month}
          </CardTitle>
          <p className="text-sm text-muted-foreground">{t('unusualIntro')}</p>
        </CardHeader>
        <CardContent>
          {unusual.status === 'month_incomplete' ? (
            <p className="text-muted-foreground">{t('unusualIncomplete')}</p>
          ) : unusual.status === 'not_enough_months' ? (
            <p className="text-muted-foreground">
              {t('unusualNeed').replace('{have}', String(unusual.monthsAvailable))} ({[...complete].sort().join(', ') || '—'})
            </p>
          ) : unusual.findings.length === 0 ? (
            <p className="text-muted-foreground">{t('unusualNone')}</p>
          ) : (
            <div className="flex flex-col divide-y rounded-lg border">
              {unusual.findings.map((f) => (
                <Finding
                  key={f.bucket}
                  lang={lang}
                  title={bucketName(f.bucket)}
                  subtitle={`${t('usual')} ${fmt(f.median)} · ${t('limit')} ${fmt(f.threshold)}`}
                  value={fmt(f.total)}
                  movements={f.transactionIds.map((id) => byId.get(id)!).filter(Boolean)}
                  currency={baseCurrency}
                  href={`/transactions?m=${month}`}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------ unitemized cash */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Wallet className="size-5" aria-hidden /> {t('cashTitle2')}
          </CardTitle>
          <p className="text-sm text-muted-foreground">{t('cashIntro2')}</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {cash.length === 0 ? (
            <p className="text-muted-foreground">{t('cashNone')}</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('month')}</TableHead>
                      <TableHead className="text-right">{t('withdrawals')}</TableHead>
                      <TableHead className="text-right">{t('itemizedCash')}</TableHead>
                      <TableHead className="text-right">{t('unitemizedCash')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {cash.map((c) => (
                      <TableRow key={c.month}>
                        <TableCell className="tabular-nums">{c.month}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(c.withdrawn)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(c.itemized)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(c.unitemized)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex flex-col divide-y rounded-lg border">
                {cash.map((c) => (
                  <Finding
                    key={c.month}
                    lang={lang}
                    title={c.month}
                    subtitle={`${t('withdrawals')} ${fmt(c.withdrawn)} · ${t('itemizedCash')} ${fmt(c.itemized)}`}
                    value={`${t('unitemizedCash')} ${fmt(c.unitemized)}`}
                    movements={[...c.withdrawalIds, ...c.itemizedIds, ...c.unitemizedIds].map((id) => byId.get(id)!).filter(Boolean)}
                    currency={baseCurrency}
                    href="/cash"
                  />
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** A finding and the movements it is made of. */
function Finding({
  lang,
  title,
  subtitle,
  value,
  badges = [],
  movements,
  currency,
  href,
}: {
  lang: Lang;
  title: string;
  subtitle: string;
  value: string;
  badges?: string[];
  movements: Movement[];
  currency: 'GTQ' | 'USD';
  href: string;
}) {
  const t = translator(lang);
  const sorted = [...movements].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <details className="group p-3">
      <summary className="flex cursor-pointer list-none flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium">{title}</span>
          <span className="text-xs text-muted-foreground">{subtitle}</span>
          {badges.length > 0 && (
            <span className="flex flex-wrap gap-1 pt-1">
              {badges.map((b) => (
                <Badge key={b} variant="outline">
                  {b}
                </Badge>
              ))}
            </span>
          )}
        </div>
        <span className="flex flex-col items-end gap-0.5 text-sm tabular-nums">
          {value}
          <span className="text-xs text-muted-foreground underline-offset-4 group-open:underline">
            {t('seeMovements')} ({movements.length})
          </span>
        </span>
      </summary>
      <ul className="mt-3 flex flex-col gap-1 border-t pt-2 text-sm">
        {sorted.map((m) => (
          <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="min-w-0 truncate">
              <span className="tabular-nums text-muted-foreground">{m.date}</span> · {m.description} <span className="text-xs text-muted-foreground">({m.account})</span>
            </span>
            <span className="tabular-nums">{formatMoney(m.amount, currency, lang)}</span>
          </li>
        ))}
      </ul>
      <Link href={href} className="mt-2 inline-block text-xs text-muted-foreground underline-offset-4 hover:underline">
        {t('openInTransactions')} →
      </Link>
    </details>
  );
}

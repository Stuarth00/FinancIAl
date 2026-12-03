import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimalToCents, formatMoney } from '@/lib/money';
import { requireSession } from '@/lib/session';
import { createWallet } from './actions';
import { CountForm } from './count-form';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

type Row = { date: string; amount: number; hint: string | null; mirror_of: string | null; source: string };

export default async function CashPage() {
  const { supabase, lang, t } = await requireSession();
  const { data: wallet } = await supabase
    .from('accounts')
    .select('id, opening_balance, opening_date')
    .eq('type', 'cash')
    .eq('currency', 'GTQ')
    .order('created_at')
    .limit(1)
    .maybeSingle();

  if (!wallet) {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t('cashTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('cashIntro')}</p>
        </div>
        <form action={createWallet}>
          <Button type="submit">{t('createWallet')}</Button>
        </form>
      </div>
    );
  }

  const [{ data: rows }, { data: bal }, { data: counts }] = await Promise.all([
    supabase.from('transactions').select('date, amount, hint, mirror_of, source').eq('account_id', wallet.id).eq('status', 'confirmed').returns<Row[]>(),
    supabase.from('account_balances').select('balance').eq('account_id', wallet.id).single(),
    supabase.from('cash_counts').select('id, date, expected, counted, difference').eq('account_id', wallet.id).order('created_at', { ascending: false }).limit(12),
  ]);

  const c = (n: number) => decimalToCents(n);
  const sum = (f: (r: Row) => boolean) => (rows ?? []).filter(f).reduce((s, r) => s + c(r.amount), 0);
  const withdrawals = sum((r) => !!r.mirror_of);
  const itemized = sum((r) => r.source === 'manual' && !r.mirror_of && !r.hint);
  const unitemized = sum((r) => r.hint === 'cash_unitemized');
  const balance = c(bal?.balance ?? 0);
  const fmt = (cents: number) => formatMoney(cents, 'GTQ', lang);

  const months = new Map<string, { w: number; i: number; u: number }>();
  for (const r of rows ?? []) {
    const m = r.date.slice(0, 7);
    const v = months.get(m) ?? { w: 0, i: 0, u: 0 };
    if (r.mirror_of) v.w += c(r.amount);
    else if (r.hint === 'cash_unitemized') v.u += c(r.amount);
    else if (r.source === 'manual') v.i += c(r.amount);
    months.set(m, v);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t('cashTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('cashIntro')}</p>
      </div>

      <Card>
        <CardHeader>
          <p className="text-sm text-muted-foreground">{t('shouldHave')}</p>
          <CardTitle className="text-3xl tabular-nums">{fmt(balance)}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat label={t('startingCash')} value={fmt(c(wallet.opening_balance ?? 0))} />
            <Stat label={t('withdrawals')} value={fmt(withdrawals)} />
            <Stat label={t('itemizedCash')} value={fmt(itemized)} />
            <Stat label={t('unitemizedCash')} value={fmt(unitemized)} />
          </dl>
          <CountForm lang={lang} expected={balance} />
        </CardContent>
      </Card>

      {months.size > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('byMonth')}</h2>
          <div className="overflow-x-auto rounded-lg border">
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
                {[...months.entries()]
                  .sort((a, b) => b[0].localeCompare(a[0]))
                  .map(([m, v]) => (
                    <TableRow key={m}>
                      <TableCell className="tabular-nums">{m}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(v.w)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(v.i)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(v.u)}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      {(counts ?? []).length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('countsHistory')}</h2>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('date')}</TableHead>
                  <TableHead className="text-right">{t('expected')}</TableHead>
                  <TableHead className="text-right">{t('counted')}</TableHead>
                  <TableHead className="text-right">{t('difference')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {counts!.map((k) => (
                  <TableRow key={k.id}>
                    <TableCell className="tabular-nums">{k.date}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(c(k.expected))}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(c(k.counted))}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(c(k.difference))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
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

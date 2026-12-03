import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimalToCents, formatMoney } from '@/lib/money';
import { requireSession } from '@/lib/session';
import { AccountForm } from './account-form';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

type AccountRow = {
  id: string;
  alias: string;
  type: 'checking' | 'savings' | 'credit_card' | 'cash';
  currency: 'GTQ' | 'USD';
  last4: string | null;
  opening_date: string | null;
  data_through: string | null;
  institutions: { name: string } | null;
};

export default async function AccountsPage() {
  const { supabase, lang, t } = await requireSession();

  const [{ data: accounts }, { data: balances }, { data: institutions }, { data: imports }] = await Promise.all([
    supabase.from('accounts').select('id, alias, type, currency, last4, opening_date, data_through, institutions(name)').order('created_at').returns<AccountRow[]>(),
    supabase.from('account_balances').select('account_id, balance'),
    supabase.from('institutions').select('id, name').order('name'),
    supabase
      .from('imports')
      .select('id, account_id, period_start, period_end, status, rows_in_file, rows_added, rows_duplicate, rows_held, difference, pay_in_full, due_date, created_at')
      .order('period_start', { ascending: false })
      .limit(100),
  ]);

  const balanceOf = new Map((balances ?? []).map((b) => [b.account_id as string, b.balance as number | null]));
  const aliasOf = new Map((accounts ?? []).map((a) => [a.id, a]));
  // Cards: the latest statement's pay-in-full amount and due date (imports are sorted newest first).
  const latestOk = new Map<string, { pay_in_full: number | null; due_date: string | null }>();
  for (const i of imports ?? []) if (i.status === 'ok' && !latestOk.has(i.account_id)) latestOk.set(i.account_id, i);

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-2xl font-semibold tracking-tight">{t('accountsTitle')}</h1>

      {(accounts ?? []).length === 0 ? (
        <p className="text-muted-foreground">{t('accountsEmpty')}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {accounts!.map((a) => {
            const bal = balanceOf.get(a.id);
            return (
              <Card key={a.id}>
                <CardHeader>
                  <CardTitle className="flex items-baseline justify-between gap-2">
                    <span>{a.alias}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {a.last4 ? `…${a.last4}` : ''} {a.currency}
                    </span>
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {a.institutions?.name} · {t(a.type)}
                  </p>
                </CardHeader>
                <CardContent className="flex flex-col gap-1">
                  <p className="text-2xl font-semibold tabular-nums">
                    {bal === null || bal === undefined ? '—' : formatMoney(decimalToCents(bal), a.currency, lang)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {a.type === 'cash'
                      ? t('cashWalletLabel')
                      : a.data_through
                        ? `${t('since')} ${a.opening_date} · ${t('dataThrough')} ${a.data_through}`
                        : t('noData')}
                  </p>
                  {a.type === 'credit_card' && latestOk.get(a.id)?.pay_in_full != null && latestOk.get(a.id)?.due_date && (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {t('payInFull')}: {formatMoney(decimalToCents(latestOk.get(a.id)!.pay_in_full!), a.currency, lang)} · {t('dueDate')}:{' '}
                      {latestOk.get(a.id)!.due_date}
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('addAccount')}</CardTitle>
        </CardHeader>
        <CardContent>
          <AccountForm lang={lang} institutions={institutions ?? []} />
        </CardContent>
      </Card>

      {(imports ?? []).length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('importsTitle')}</h2>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('account')}</TableHead>
                  <TableHead>{t('period')}</TableHead>
                  <TableHead>{t('status')}</TableHead>
                  <TableHead className="text-right">{t('rows')}</TableHead>
                  <TableHead className="text-right">{t('added')}</TableHead>
                  <TableHead className="text-right">{t('duplicates')}</TableHead>
                  <TableHead className="text-right">{t('held')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {imports!.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>{aliasOf.get(i.account_id)?.alias ?? '—'}</TableCell>
                    <TableCell className="tabular-nums">
                      {i.period_start} → {i.period_end}
                    </TableCell>
                    <TableCell>
                      <Badge variant={i.status === 'ok' ? 'secondary' : 'destructive'}>{t(`status_${i.status}` as 'status_ok')}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{i.rows_in_file}</TableCell>
                    <TableCell className="text-right tabular-nums">{i.rows_added}</TableCell>
                    <TableCell className="text-right tabular-nums">{i.rows_duplicate}</TableCell>
                    <TableCell className="text-right tabular-nums">{i.rows_held}</TableCell>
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

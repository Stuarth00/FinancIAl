'use client';

import { useState, useTransition } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { translator, type Key, type Lang } from '@/lib/i18n';
import { decimalToCents, formatMoney } from '@/lib/money';
import { removeEntry } from './actions';

export type ManualEntry = {
  id: string;
  date: string;
  amount: number;
  currency: 'GTQ' | 'USD';
  description: string;
  status: string;
  account: string;
  category: string;
};

export function ManualList({ lang, entries }: { lang: Lang; entries: ManualEntry[] }) {
  const t = translator(lang);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2">
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('date')}</TableHead>
              <TableHead>{t('description')}</TableHead>
              <TableHead>{t('account')}</TableHead>
              <TableHead>{t('category')}</TableHead>
              <TableHead>{t('status')}</TableHead>
              <TableHead className="text-right">{t('amount')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="tabular-nums whitespace-nowrap">{e.date}</TableCell>
                <TableCell className="max-w-[14rem] truncate">{e.description || '—'}</TableCell>
                <TableCell>{e.account}</TableCell>
                <TableCell className="text-muted-foreground">{e.category || '—'}</TableCell>
                <TableCell>
                  <Badge variant={e.status === 'provisional' ? 'outline' : 'secondary'}>{t(`status_${e.status}` as Key)}</Badge>
                </TableCell>
                <TableCell className={`text-right tabular-nums ${e.amount > 0 ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
                  {formatMoney(decimalToCents(e.amount), e.currency, lang)}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await removeEntry(e.id);
                        setError(res.error);
                      })
                    }
                  >
                    {t('remove')}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { translator, type Key, type Lang } from '@/lib/i18n';
import { decimalToCents, formatMoney } from '@/lib/money';
import { selectClass } from '../accounts/account-form';
import { setCategory } from './actions';

export type CategoryOption = { id: string; name: string; group: 'essential' | 'discretionary' | 'income' | 'transfer'; hidden: boolean };
export type TxRow = {
  id: string;
  date: string;
  amount: number;
  currency: 'GTQ' | 'USD';
  description: string;
  merchant: string;
  account: string;
  kind: string;
  status: string;
  categoryId: string | null;
  categorySource: string | null;
  inReview: boolean;
  editable: boolean;
};

const GROUPS = ['essential', 'discretionary', 'income'] as const;

export function TransactionsTable({ lang, rows, categories }: { lang: Lang; rows: TxRow[]; categories: CategoryOption[] }) {
  const t = translator(lang);
  const [apply, setApply] = useState(true);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const nameOf = new Map(categories.map((c) => [c.id, c.name]));

  function change(row: TxRow, categoryId: string) {
    setMessage(null);
    start(async () => {
      const res = await setCategory(row.id, categoryId || null, apply && !!categoryId);
      if (res.error) setMessage(res.error);
      else if (apply && categoryId && res.applied > 1) setMessage(`${t('appliedTo')} ${res.applied} ${t('movements')} · ${row.merchant}`);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} />
          {t('applyToMerchant')}
        </label>
        {message && <p className="text-sm text-emerald-700 dark:text-emerald-400">{message}</p>}
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('date')}</TableHead>
              <TableHead>{t('description')}</TableHead>
              <TableHead>{t('account')}</TableHead>
              <TableHead className="text-right">{t('amount')}</TableHead>
              <TableHead>{t('category')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              // Income rows choose among income categories; spending rows among spending ones.
              const isIncome = r.kind === 'income';
              const choices = categories.filter((c) => (isIncome ? c.group === 'income' : c.group === 'essential' || c.group === 'discretionary'));
              return (
                <TableRow key={r.id} className={r.status === 'provisional' ? 'text-muted-foreground' : ''}>
                  <TableCell className="tabular-nums whitespace-nowrap">{r.date}</TableCell>
                  <TableCell className="max-w-[18rem] truncate" title={r.description}>
                    {r.description}
                    {r.status === 'provisional' && (
                      <Badge variant="outline" className="ml-2">
                        {t('status_provisional')}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{r.account}</TableCell>
                  <TableCell className={`text-right tabular-nums ${r.amount > 0 ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
                    {formatMoney(decimalToCents(r.amount), r.currency, lang)}
                  </TableCell>
                  <TableCell className="min-w-[12rem]">
                    {r.inReview ? (
                      <Badge variant="outline">{t('inReviewLabel')}</Badge>
                    ) : r.editable ? (
                      <div className="flex items-center gap-1.5">
                      <select
                        className={`${selectClass} ${r.categoryId ? '' : 'border-amber-500'}`}
                        value={r.categoryId ?? ''}
                        disabled={pending}
                        onChange={(e) => change(r, e.target.value)}
                        aria-label={t('category')}
                      >
                        <option value="">{t('noCategory')}</option>
                        {GROUPS.filter((g) => choices.some((c) => c.group === g)).map((g) => (
                          <optgroup key={g} label={t(`group_${g}` as Key)}>
                            {choices
                              .filter((c) => c.group === g && (!c.hidden || c.id === r.categoryId))
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                      {r.categorySource === 'ai' && (
                        <Badge variant="outline" title={t('aiSuggestHint')}>
                          {t('aiBadge')}
                        </Badge>
                      )}
                      </div>
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        {[
                          r.status === 'waivable'
                            ? t('kind_fee')
                            : r.status === 'held'
                              ? t('status_held')
                              : r.kind === 'transfer'
                                ? t('kind_transfer')
                                : r.kind === 'pending_pairing'
                                  ? t('kind_pending_pairing')
                                  : '',
                          r.categoryId ? (nameOf.get(r.categoryId) ?? '') : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

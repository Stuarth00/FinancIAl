'use client';

import { useState, useTransition } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { translator, type Key, type Lang } from '@/lib/i18n';
import { decimalToCents, formatMoney } from '@/lib/money';
import { answerReview, type ReviewChoice } from './actions';

export type ReviewItem = {
  id: string;
  reason: 'unknown_ach' | 'possible_cash' | 'unpaired_transfer' | 'near_miss' | 'unexpected_debit' | 'unmatched_manual';
  date: string;
  amount: number;
  currency: 'GTQ' | 'USD';
  description: string;
  account: string;
  merchantKey: string;
};

const CHOICES: Record<ReviewItem['reason'], ReviewChoice[]> = {
  unknown_ach: ['between_accounts', 'payment_person', 'cash_withdrawal', 'expense'],
  possible_cash: ['cash_withdrawal', 'expense', 'payment_person'],
  unpaired_transfer: ['between_accounts', 'expense'],
  near_miss: ['same', 'different'],
  unexpected_debit: ['between_accounts', 'payment_person', 'expense'],
  unmatched_manual: ['expense'],
};

export function ReviewList({ lang, items }: { lang: Lang; items: ReviewItem[] }) {
  const t = translator(lang);
  const [pending, start] = useTransition();
  const [done, setDone] = useState<Set<string>>(new Set());
  const [remember, setRemember] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  function answer(item: ReviewItem, choice: ReviewChoice) {
    setError(null);
    start(async () => {
      const canRemember = item.merchantKey && item.merchantKey !== 'DEBITO ACH' && item.reason !== 'near_miss';
      const res = await answerReview(item.id, choice, !!canRemember && (remember[item.id] ?? true));
      if (res.error) setError(res.error);
      else setDone((d) => new Set(d).add(item.id));
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <AnimatePresence initial={false}>
        {items
          .filter((i) => !done.has(i.id))
          .map((item) => {
            const canRemember = item.merchantKey && item.merchantKey !== 'DEBITO ACH' && item.reason !== 'near_miss';
            return (
              <motion.div key={item.id} layout exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }}>
                <Card>
                  <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <p className="text-xs font-medium text-muted-foreground">{t(`reason_${item.reason}` as Key)}</p>
                      <p className="truncate font-medium" title={item.description}>
                        {item.description}
                      </p>
                      <p className="text-sm text-muted-foreground tabular-nums">
                        {item.date} · {item.account} · {formatMoney(decimalToCents(item.amount), item.currency, lang)}
                      </p>
                      {canRemember && (
                        <label className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={remember[item.id] ?? true}
                            onChange={(e) => setRemember((r) => ({ ...r, [item.id]: e.target.checked }))}
                          />
                          {t('remember')} {item.merchantKey}
                        </label>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 sm:justify-end">
                      {CHOICES[item.reason].map((c) => (
                        <Button key={c} variant={c === CHOICES[item.reason][0] ? 'default' : 'outline'} size="sm" disabled={pending} onClick={() => answer(item, c)}>
                          {t(`choice_${c}` as Key)}
                        </Button>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
      </AnimatePresence>
    </div>
  );
}

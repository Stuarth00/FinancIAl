import { requireSession } from '@/lib/session';
import { ReviewList, type ReviewItem } from './review-list';

type Row = {
  id: string;
  reason: ReviewItem['reason'];
  transactions: {
    date: string;
    amount: number;
    currency: 'GTQ' | 'USD';
    raw_description: string;
    accounts: { alias: string } | null;
    merchants: { key: string } | null;
  } | null;
};

export default async function ReviewPage() {
  const { supabase, lang, t } = await requireSession();
  const { data } = await supabase
    .from('review_items')
    .select('id, reason, transactions(date, amount, currency, raw_description, accounts(alias), merchants(key))')
    .eq('state', 'open')
    .order('created_at')
    .returns<Row[]>();

  const items: ReviewItem[] = (data ?? [])
    .filter((r) => r.transactions)
    .map((r) => ({
      id: r.id,
      reason: r.reason,
      date: r.transactions!.date,
      amount: r.transactions!.amount,
      currency: r.transactions!.currency,
      description: r.transactions!.raw_description,
      account: r.transactions!.accounts?.alias ?? '',
      merchantKey: r.transactions!.merchants?.key ?? '',
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t('reviewTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('reviewIntro')}</p>
      </div>
      {items.length === 0 ? <p className="text-muted-foreground">{t('reviewEmpty')}</p> : <ReviewList lang={lang} items={items} />}
    </div>
  );
}

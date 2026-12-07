import { explainImportProblem } from '@/lib/import-problems';
import { requireSession } from '@/lib/session';
import { HeldFiles, type HeldFile } from './held-files';
import { ReviewList, type ReviewItem } from './review-list';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

type Row = {
  id: string;
  reason: ReviewItem['reason'];
  detail: { candidate_id?: string | null } | null;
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
    .select('id, reason, detail, transactions(date, amount, currency, raw_description, accounts(alias), merchants(key))')
    .eq('state', 'open')
    .order('created_at')
    .returns<Row[]>();

  // Files the database held because they did not reconcile or did not fit the ledger.
  const { data: held } = await supabase
    .from('imports')
    .select('id, period_start, period_end, rows_in_file, problems, created_at, accounts(alias)')
    .eq('status', 'needs_review')
    .order('created_at')
    .returns<{ id: string; period_start: string; period_end: string; rows_in_file: number; problems: string[]; created_at: string; accounts: { alias: string } | null }[]>();
  const heldFiles: HeldFile[] = (held ?? []).map((h) => ({
    id: h.id,
    account: h.accounts?.alias ?? '',
    period: `${h.period_start} → ${h.period_end}`,
    rows: h.rows_in_file,
    importedOn: h.created_at.slice(0, 10),
    reasons: h.problems.map((p) => explainImportProblem(p, lang)),
  }));

  // The bank movement an unconfirmed manual entry most likely is.
  const candidateIds = (data ?? []).map((r) => r.detail?.candidate_id).filter((x): x is string => !!x);
  const { data: candidates } = candidateIds.length
    ? await supabase.from('transactions').select('id, date, amount, raw_description').in('id', candidateIds)
    : { data: [] as { id: string; date: string; amount: number; raw_description: string }[] };
  const candidateOf = new Map((candidates ?? []).map((c) => [c.id as string, c]));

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
      candidate: r.detail?.candidate_id ? (candidateOf.get(r.detail.candidate_id) ?? null) : null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t('reviewTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('reviewIntro')}</p>
      </div>
      {heldFiles.length > 0 && <HeldFiles lang={lang} files={heldFiles} />}
      {items.length === 0 && heldFiles.length === 0 ? (
        <p className="text-muted-foreground">{t('reviewEmpty')}</p>
      ) : (
        items.length > 0 && <ReviewList lang={lang} items={items} />
      )}
    </div>
  );
}

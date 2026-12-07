import Link from 'next/link';
import { selectMerchantsForAI } from '@/lib/ai/redact';
import { requireSession } from '@/lib/session';
import { AiButton } from './ai-button';
import { selectClass } from '../accounts/account-form';
import { TransactionsTable, type CategoryOption, type TxRow } from './transactions-table';

type Raw = {
  id: string;
  date: string;
  amount: number;
  currency: 'GTQ' | 'USD';
  raw_description: string;
  kind: string;
  status: string;
  category_id: string | null;
  category_source: string | null;
  transfer_group: string | null;
  hint: string | null;
  source: string;
  merchants: { key: string } | null;
  accounts: { alias: string } | null;
};

// Reads the month, filter and account from the URL on every request: one user's ledger, never prerendered.
export const instant = false;

function monthBounds(m: string): [string, string] {
  const [y, mo] = m.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return [`${m}-01`, `${m}-${String(last).padStart(2, '0')}`];
}

export default async function TransactionsPage({ searchParams }: PageProps<'/transactions'>) {
  const { supabase, userId, lang, t } = await requireSession();
  const sp = await searchParams;

  // Months that have movements, newest first.
  const [{ data: newest }, { data: oldest }] = await Promise.all([
    supabase.from('transactions').select('date').order('date', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('transactions').select('date').order('date', { ascending: true }).limit(1).maybeSingle(),
  ]);
  const months: string[] = [];
  if (newest && oldest) {
    let [y, m] = (newest.date as string).slice(0, 7).split('-').map(Number);
    const stop = (oldest.date as string).slice(0, 7);
    for (let i = 0; i < 36; i++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      months.push(key);
      if (key <= stop) break;
      m -= 1;
      if (m === 0) {
        m = 12;
        y -= 1;
      }
    }
  }
  const month = typeof sp.m === 'string' && months.includes(sp.m) ? sp.m : months[0];
  const filter = sp.f === 'uncategorized' ? 'uncategorized' : 'all';
  const accountId = typeof sp.a === 'string' ? sp.a : '';
  const merchant = typeof sp.q === 'string' ? sp.q.trim().toUpperCase() : '';

  const [{ data: accounts }, { data: categories }, { data: reviews }] = await Promise.all([
    supabase.from('accounts').select('id, alias').order('created_at'),
    supabase.from('my_categories').select('id, name_es, name_en, group, hidden, sort').order('sort'),
    supabase.from('review_items').select('transaction_id').eq('state', 'open'),
  ]);

  let rows: Raw[] = [];
  if (month) {
    const [from, to] = monthBounds(month);
    let q = supabase
      .from('transactions')
      .select('id, date, amount, currency, raw_description, kind, status, category_id, category_source, transfer_group, hint, source, merchants(key), accounts(alias)')
      .gte('date', from)
      .lte('date', to)
      .neq('status', 'merged')
      .is('mirror_of', null)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false });
    if (accountId) q = q.eq('account_id', accountId);
    rows = (await q.returns<Raw[]>()).data ?? [];
  }

  const asking = new Set((reviews ?? []).map((r) => r.transaction_id as string));
  // Merchants the AI may be asked about: never asked, no rule, uncategorized spending; redacted.
  const [{ data: candidates }, { data: settings }] = await Promise.all([
    supabase.rpc('ai_merchant_candidates'),
    supabase.from('settings').select('own_name_patterns').eq('user_id', userId).maybeSingle(),
  ]);
  const aiCount = selectMerchantsForAI(
    ((candidates ?? []) as { merchant: string }[]).map((c) => c.merchant),
    (settings?.own_name_patterns as string[] | null) ?? [],
  ).send.length;
  const all: TxRow[] = rows.filter((r) => !merchant || (r.merchants?.key ?? '').toUpperCase() === merchant).map((r) => ({
    id: r.id,
    date: r.date,
    amount: r.amount,
    currency: r.currency,
    description: r.raw_description,
    merchant: r.merchants?.key ?? '',
    account: r.accounts?.alias ?? '',
    kind: r.kind,
    status: r.status,
    categoryId: r.category_id,
    categorySource: r.category_source,
    inReview: asking.has(r.id),
    editable: !r.transfer_group && !r.hint && (r.kind === 'expense' || r.kind === 'income') && (r.status === 'confirmed' || r.status === 'provisional'),
  }));
  const needs = all.filter((r) => r.editable && !r.categoryId && !r.inReview);
  const shown = filter === 'uncategorized' ? needs : all;
  const options: CategoryOption[] = (categories ?? []).map((c) => ({
    id: c.id as string,
    name: (lang === 'en' ? c.name_en : c.name_es) as string,
    group: c.group as CategoryOption['group'],
    hidden: !!c.hidden,
  }));

  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ ...(month ? { m: month } : {}), f: filter, ...(accountId ? { a: accountId } : {}), ...(merchant ? { q: merchant } : {}), ...patch });
    return `/transactions?${p.toString()}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{t('transactionsTitle')}</h1>
          <Link href="/categories" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
            {t('editCategories')}
          </Link>
        </div>
        <p className="text-sm text-muted-foreground">{t('transactionsIntro')}</p>
        {merchant && (
          <p className="text-sm">
            {merchant} ·{' '}
            <Link href={`/transactions?m=${month}&f=${filter}`} className="text-muted-foreground underline-offset-4 hover:underline">
              ✕
            </Link>
          </p>
        )}
      </div>

      <form className="flex flex-wrap items-center gap-3" action="/transactions">
        <select name="m" defaultValue={month} className={`${selectClass} w-auto`}>
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select name="a" defaultValue={accountId} className={`${selectClass} w-auto`}>
          <option value="">{t('allAccounts')}</option>
          {(accounts ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.alias}
            </option>
          ))}
        </select>
        <input type="hidden" name="f" value={filter} />
        {merchant && <input type="hidden" name="q" value={merchant} />}
        <button type="submit" className="h-8 rounded-lg border px-3 text-sm">
          OK
        </button>
        <div className="ml-auto flex gap-1 rounded-lg border p-0.5 text-sm">
          <Link href={link({ f: 'all' })} className={`rounded-md px-3 py-1 ${filter === 'all' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
            {t('allMovements')}
          </Link>
          <Link
            href={link({ f: 'uncategorized' })}
            className={`rounded-md px-3 py-1 ${filter === 'uncategorized' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
          >
            {t('uncategorized')} ({needs.length})
          </Link>
        </div>
      </form>

      {aiCount > 0 && <AiButton lang={lang} count={aiCount} />}

      {shown.length === 0 ? (
        <p className="text-muted-foreground">{t('noMovements')}</p>
      ) : (
        <TransactionsTable lang={lang} rows={shown} categories={options} />
      )}
    </div>
  );
}

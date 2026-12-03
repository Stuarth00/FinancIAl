import { requireSession } from '@/lib/session';
import { AddForm, type AddAccount, type AddCategory } from './add-form';
import { ManualList, type ManualEntry } from './manual-list';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

export default async function AddPage() {
  const { supabase, lang, t } = await requireSession();
  const [{ data: accounts }, { data: categories }, { data: entries }] = await Promise.all([
    supabase.from('accounts').select('id, alias, currency, type, last4').order('created_at'),
    supabase.from('my_categories').select('id, key, name_es, name_en, group, hidden, sort').order('sort'),
    supabase
      .from('transactions')
      .select('id, date, amount, currency, raw_description, status, category_id, accounts(alias)')
      .eq('source', 'manual')
      .is('mirror_of', null)
      .is('hint', null)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(30)
      .returns<
        { id: string; date: string; amount: number; currency: 'GTQ' | 'USD'; raw_description: string; status: string; category_id: string | null; accounts: { alias: string } | null }[]
      >(),
  ]);

  const addAccounts: AddAccount[] = (accounts ?? [])
    .map((a) => ({ id: a.id as string, label: `${a.alias}${a.last4 ? ` …${a.last4}` : ''} ${a.currency}`, type: a.type as string, currency: a.currency as 'GTQ' | 'USD' }))
    .sort((a, b) => (a.type === 'cash' ? -1 : b.type === 'cash' ? 1 : 0));
  // The user's own view of the list: their names, groups and hidden flags.
  const nameOf = new Map((categories ?? []).map((c) => [c.id as string, (lang === 'en' ? c.name_en : c.name_es) as string]));
  const addCategories: AddCategory[] = (categories ?? []).filter((c) => c.group !== 'transfer' && !c.hidden).map((c) => ({
    id: c.id as string,
    name: (lang === 'en' ? c.name_en : c.name_es) as string,
    group: c.group as AddCategory['group'],
  }));
  const list: ManualEntry[] = (entries ?? []).map((e) => ({
    id: e.id,
    date: e.date,
    amount: e.amount,
    currency: e.currency,
    description: e.raw_description,
    status: e.status,
    account: e.accounts?.alias ?? '',
    category: e.category_id ? (nameOf.get(e.category_id) ?? '') : '',
  }));

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t('addTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('addIntro')}</p>
      </div>
      <AddForm lang={lang} accounts={addAccounts} categories={addCategories} />
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t('recentManual')}</h2>
        {list.length === 0 ? <p className="text-sm text-muted-foreground">{t('noManual')}</p> : <ManualList lang={lang} entries={list} />}
      </section>
    </div>
  );
}

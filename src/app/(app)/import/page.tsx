import { requireSession } from '@/lib/session';
import { Importer, type ImportAccount } from './importer';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

export default async function ImportPage() {
  const { supabase, lang, t } = await requireSession();
  const { data } = await supabase
    .from('accounts')
    .select('id, alias, currency, last4, institutions(key)')
    .order('created_at')
    .returns<{ id: string; alias: string; currency: 'GTQ' | 'USD'; last4: string | null; institutions: { key: string } | null }[]>();

  const accounts: ImportAccount[] = (data ?? []).map((a) => ({
    id: a.id,
    alias: a.alias,
    currency: a.currency,
    last4: a.last4,
    institutionKey: a.institutions?.key ?? '',
  }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t('importTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('importIntro')}</p>
      </div>
      <Importer lang={lang} accounts={accounts} />
    </div>
  );
}

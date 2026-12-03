import Link from 'next/link';
import { requireSession } from '@/lib/session';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SettingsForm } from './settings-form';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

export default async function SettingsPage() {
  const { supabase, userId, lang, baseCurrency, t } = await requireSession();
  const { data } = await supabase.from('settings').select('own_name_patterns').eq('user_id', userId).maybeSingle();
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t('settingsTitle')}</h1>
        <Link href="/categories" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          {t('editCategories')}
        </Link>
      </div>
      <Card className="max-w-md">
        <CardHeader>
          <CardTitle>{t('settingsTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingsForm lang={lang} baseCurrency={baseCurrency} ownNames={(data?.own_name_patterns as string[] | null) ?? []} />
        </CardContent>
      </Card>
    </div>
  );
}

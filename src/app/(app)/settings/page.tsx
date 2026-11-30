import { requireSession } from '@/lib/session';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SettingsForm } from './settings-form';

export default async function SettingsPage() {
  const { lang, baseCurrency, t } = await requireSession();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t('settingsTitle')}</h1>
      <Card className="max-w-md">
        <CardHeader>
          <CardTitle>{t('settingsTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingsForm lang={lang} baseCurrency={baseCurrency} />
        </CardContent>
      </Card>
    </div>
  );
}

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { t } from '@/lib/i18n';
import { ForgotForm } from './forgot-form';

export const instant = false;

export default async function ForgotPage({ searchParams }: PageProps<'/login/forgot'>) {
  const { error } = await searchParams;
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-lg">{t('es', 'forgotTitle')}</CardTitle>
          <p className="text-sm text-muted-foreground">{t('es', 'forgotIntro')}</p>
        </CardHeader>
        <CardContent>
          <ForgotForm linkError={error === 'link'} />
        </CardContent>
      </Card>
    </main>
  );
}

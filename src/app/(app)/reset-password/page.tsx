import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { requireSession } from '@/lib/session';
import { ResetForm } from './reset-form';

export default async function ResetPasswordPage() {
  const { lang, t } = await requireSession();
  return (
    <Card className="mx-auto w-full max-w-sm">
      <CardHeader>
        <CardTitle className="text-lg">{t('forgotTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ResetForm lang={lang} />
      </CardContent>
    </Card>
  );
}

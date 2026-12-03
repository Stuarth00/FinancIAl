import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { requireSession } from '@/lib/session';
import { ResetForm } from './reset-form';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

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

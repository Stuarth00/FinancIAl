import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { t } from '@/lib/i18n';
import { AuthForm } from './auth-form';

export const instant = false;

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const { mode } = await searchParams;
  const signup = mode === 'signup';
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-lg">{signup ? t('es', 'signUpTitle') : t('es', 'signInTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <AuthForm mode={signup ? 'signup' : 'signin'} />
        </CardContent>
      </Card>
    </main>
  );
}

'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { t } from '@/lib/i18n';
import { requestPasswordReset, type AuthState } from '../actions';

export function ForgotForm({ linkError }: { linkError: boolean }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(requestPasswordReset, { error: null });
  return (
    <form action={action} className="flex flex-col gap-4">
      {linkError && (
        <Alert variant="destructive">
          <AlertDescription>El enlace expiró o ya se usó. Pide uno nuevo. / The link expired or was already used.</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">{t('es', 'email')}</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state.sent && <p className="text-sm text-emerald-700 dark:text-emerald-400">{t('es', 'linkSent')}</p>}
      <Button type="submit" disabled={pending} className="h-9">
        {t('es', 'sendLink')}
      </Button>
      <Link href="/login" className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
        {t('es', 'backToSignIn')}
      </Link>
    </form>
  );
}

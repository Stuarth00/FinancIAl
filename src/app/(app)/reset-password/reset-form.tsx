'use client';

import { useActionState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { translator, type Lang } from '@/lib/i18n';
import { updatePassword, type AuthState } from '../../login/actions';

export function ResetForm({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState<AuthState, FormData>(updatePassword, { error: null });
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">{t('newPassword')}</Label>
        <Input id="password" name="password" type="password" minLength={10} autoComplete="new-password" required />
        <p className="text-xs text-muted-foreground">{t('passwordHint')}</p>
      </div>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={pending} className="h-9">
        {t('savePassword')}
      </Button>
    </form>
  );
}

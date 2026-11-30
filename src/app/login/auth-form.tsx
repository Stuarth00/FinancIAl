'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { t } from '@/lib/i18n';
import { signIn, signUp, type AuthState } from './actions';

export function AuthForm({ mode }: { mode: 'signin' | 'signup' }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(mode === 'signin' ? signIn : signUp, { error: null });
  const lang = 'es';

  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">{t(lang, 'email')}</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">{t(lang, 'password')}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          minLength={mode === 'signup' ? 10 : undefined}
          autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
          required
        />
        {mode === 'signup' && <p className="text-xs text-muted-foreground">{t(lang, 'passwordHint')}</p>}
      </div>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={pending} className="h-9">
        {mode === 'signin' ? t(lang, 'signInButton') : t(lang, 'signUpButton')}
      </Button>
      <Link href={mode === 'signin' ? '/login?mode=signup' : '/login'} className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
        {mode === 'signin' ? t(lang, 'noAccountYet') : t(lang, 'haveAccount')}
      </Link>
      {mode === 'signin' && (
        <Link href="/login/forgot" className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
          {t(lang, 'forgotPassword')}
        </Link>
      )}
    </form>
  );
}

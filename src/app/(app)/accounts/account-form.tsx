'use client';

import { useActionState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { translator, type Lang } from '@/lib/i18n';
import { createAccount, type AccountFormState } from './actions';

export const selectClass =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';

export function AccountForm({ lang, institutions }: { lang: Lang; institutions: { id: string; name: string }[] }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState<AccountFormState, FormData>(createAccount, { error: null, ok: false });
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="institution_id">{t('bank')}</Label>
        <select id="institution_id" name="institution_id" className={selectClass} required>
          {institutions.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="type">{t('type')}</Label>
        <select id="type" name="type" className={selectClass} defaultValue="checking">
          {(['checking', 'savings', 'credit_card', 'cash'] as const).map((k) => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="currency">{t('currency')}</Label>
        <select id="currency" name="currency" className={selectClass} defaultValue="GTQ">
          <option value="GTQ">GTQ (Q)</option>
          <option value="USD">USD ($)</option>
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="last4">{t('last4')}</Label>
        <Input id="last4" name="last4" inputMode="numeric" maxLength={4} placeholder="1023" />
        <p className="text-xs text-muted-foreground">{t('last4Hint')}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="alias">{t('alias')}</Label>
        <Input id="alias" name="alias" placeholder="Monetaria G&T" required />
      </div>
      <div className="flex items-start pt-6">
        <Button type="submit" disabled={pending} className="h-8">
          {t('addAccount')}
        </Button>
      </div>
      {state.error && (
        <Alert variant="destructive" className="sm:col-span-2 lg:col-span-3">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

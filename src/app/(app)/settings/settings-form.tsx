'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { translator, type Lang } from '@/lib/i18n';
import { selectClass } from '../accounts/account-form';
import { savePreferences, type SettingsState } from './actions';

export function SettingsForm({ lang, baseCurrency, ownNames }: { lang: Lang; baseCurrency: 'GTQ' | 'USD'; ownNames: string[] }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState<SettingsState, FormData>(savePreferences, { error: null, ok: false });

  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="language">{t('language')}</Label>
        <select id="language" name="language" defaultValue={lang} className={selectClass}>
          <option value="es">Español</option>
          <option value="en">English</option>
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="base_currency">{t('baseCurrency')}</Label>
        <select id="base_currency" name="base_currency" defaultValue={baseCurrency} className={selectClass}>
          <option value="GTQ">GTQ (Q)</option>
          <option value="USD">USD ($)</option>
        </select>
        <p className="text-xs text-muted-foreground">{t('baseCurrencyHint')}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="own_names">{t('ownNames')}</Label>
        <textarea
          id="own_names"
          name="own_names"
          rows={3}
          defaultValue={ownNames.join('\n')}
          className="rounded-lg border border-input bg-transparent px-2.5 py-1.5 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        />
        <p className="text-xs text-muted-foreground">{t('ownNamesHint')}</p>
      </div>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state.ok && <p className="text-sm text-emerald-700 dark:text-emerald-400">{t('saved')}</p>}
      <Button type="submit" disabled={pending} className="h-8 self-start">
        {t('save')}
      </Button>
    </form>
  );
}

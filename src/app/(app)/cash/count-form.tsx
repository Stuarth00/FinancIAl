'use client';

import { useActionState, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { translator, type Lang } from '@/lib/i18n';
import { centsToDecimal, formatMoney } from '@/lib/money';
import { saveCount, type CountState } from './actions';

export function CountForm({ lang, expected }: { lang: Lang; expected: number }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState<CountState, FormData>(saveCount, { error: null, difference: null });
  const [other, setOther] = useState(false);

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <p className="font-medium">{t('countQuestion')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <form action={action}>
          <input type="hidden" name="counted" value={centsToDecimal(Math.max(expected, 0))} />
          <Button type="submit" disabled={pending || expected < 0}>
            {t('yesIHaveIt')}
          </Button>
        </form>
        {!other ? (
          <Button variant="outline" onClick={() => setOther(true)}>
            {t('iHave')}…
          </Button>
        ) : (
          <form action={action} className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">{t('iHave')} Q</span>
            <Input name="counted" inputMode="decimal" autoComplete="off" className="w-32" required autoFocus />
            <Button type="submit" variant="outline" disabled={pending}>
              {t('saveCount')}
            </Button>
          </form>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('countHint')}</p>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state.difference !== null && (
        <p className="text-sm text-emerald-700 dark:text-emerald-400 tabular-nums">
          {t('saved')} · {t('difference')}: {formatMoney(Math.round(state.difference * 100), 'GTQ', lang)}
        </p>
      )}
    </div>
  );
}

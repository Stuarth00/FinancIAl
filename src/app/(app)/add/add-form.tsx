'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { translator, type Key, type Lang } from '@/lib/i18n';
import { selectClass } from '../accounts/account-form';
import { addEntry, type AddState } from './actions';

export type AddAccount = { id: string; label: string; type: string; currency: 'GTQ' | 'USD' };
export type AddCategory = { id: string; name: string; group: 'essential' | 'discretionary' | 'income' };

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function AddForm({ lang, accounts, categories }: { lang: Lang; accounts: AddAccount[]; categories: AddCategory[] }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState<AddState, FormData>(addEntry, { error: null, status: null });
  const [direction, setDirection] = useState<'expense' | 'income'>('expense');
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const amountRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // After saving, keep account and date, clear the rest, and be ready for the next one.
  useEffect(() => {
    if (state.status) {
      const form = formRef.current;
      if (form) {
        (form.elements.namedItem('amount') as HTMLInputElement).value = '';
        (form.elements.namedItem('description') as HTMLInputElement).value = '';
      }
      amountRef.current?.focus();
    }
  }, [state]);

  const currency = accounts.find((a) => a.id === accountId)?.currency ?? 'GTQ';
  const shown = categories.filter((c) => (direction === 'income' ? c.group === 'income' : c.group !== 'income'));

  return (
    <Card>
      <CardContent className="pt-6">
        <form ref={formRef} action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <input type="hidden" name="direction" value={direction} />
          <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
            <div className="inline-flex w-fit rounded-lg border p-0.5" role="radiogroup">
              {(['expense', 'income'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={direction === d}
                  onClick={() => setDirection(d)}
                  className={`rounded-md px-3 py-1 text-sm ${direction === d ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
                >
                  {d === 'expense' ? t('expenseWord') : t('incomeWord')}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="amount">
              {t('amount')} ({currency === 'GTQ' ? 'Q' : '$'})
            </Label>
            <Input id="amount" name="amount" ref={amountRef} inputMode="decimal" autoComplete="off" placeholder="0.00" required autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="account_id">{t('account')}</Label>
            <select id="account_id" name="account_id" className={selectClass} value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.type === 'cash' ? t('cashWalletLabel') : a.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="category_id">{t('category')}</Label>
            <select id="category_id" name="category_id" className={selectClass} defaultValue="">
              <option value="">{t('noCategory')}</option>
              {(['essential', 'discretionary', 'income'] as const)
                .filter((g) => shown.some((c) => c.group === g))
                .map((g) => (
                  <optgroup key={g} label={g === 'essential' ? 'Esenciales / Essential' : g === 'discretionary' ? 'Discrecionales / Discretionary' : t('incomeWord')}>
                    {shown
                      .filter((c) => c.group === g)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="date">{t('date')}</Label>
            <Input id="date" name="date" type="date" defaultValue={today()} max={today()} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="description">{t('descriptionOptional')}</Label>
            <Input id="description" name="description" maxLength={120} autoComplete="off" />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={pending || !accountId} className="h-8">
              {t('add')}
            </Button>
          </div>
          {state.error && (
            <Alert variant="destructive" className="sm:col-span-2 lg:col-span-3">
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          )}
          {state.status && (
            <p className="text-sm text-emerald-700 dark:text-emerald-400 sm:col-span-2 lg:col-span-3">
              {t('added_ok')} · {t(`status_${state.status}` as Key)}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

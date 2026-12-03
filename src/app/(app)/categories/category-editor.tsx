'use client';

import { useActionState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { translator, type Lang } from '@/lib/i18n';
import { selectClass } from '../accounts/account-form';
import { deleteCategory, saveCategory, type CategoryState } from './actions';

export type EditableCategory = {
  id: string;
  isDefault: boolean;
  nameEs: string;
  nameEn: string;
  group: 'essential' | 'discretionary' | 'income' | 'transfer';
  hidden: boolean;
};

const initial: CategoryState = { error: null, ok: false };

export function CategoryEditor({ lang, category, all }: { lang: Lang; category: EditableCategory; all: EditableCategory[] }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState(saveCategory, initial);
  const [delState, delAction, deleting] = useActionState(deleteCategory, initial);
  const spending = category.group === 'essential' || category.group === 'discretionary';
  // Where a deleted category's movements can go: same kind (spending or income), not itself.
  const targets = all.filter((c) => c.id !== category.id && c.group !== 'transfer' && (c.group === 'income') === (category.group === 'income'));

  return (
    <div className="flex flex-col gap-2 p-3">
      <form action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={category.id} />
        <Input name="name_es" defaultValue={category.nameEs} aria-label={t('nameEs')} className="w-44" required />
        <Input name="name_en" defaultValue={category.nameEn} aria-label={t('nameEn')} className="w-44" required />
        {spending ? (
          <select name="group" defaultValue={category.group} className={`${selectClass} w-auto`} aria-label={t('category')}>
            <option value="essential">{t('group_essential')}</option>
            <option value="discretionary">{t('group_discretionary')}</option>
          </select>
        ) : (
          <input type="hidden" name="group" value={category.group} />
        )}
        {category.group !== 'transfer' && (
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <input type="checkbox" name="hidden" defaultChecked={category.hidden} />
            {t('hidden')}
          </label>
        )}
        {!category.isDefault && <Badge variant="secondary">{t('custom')}</Badge>}
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {t('save')}
        </Button>
        {state.ok && <span className="text-xs text-emerald-700 dark:text-emerald-400">{t('saved')}</span>}
        {state.error && <span className="text-xs text-destructive">{state.error}</span>}
      </form>
      {!category.isDefault && (
        <form action={delAction} className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="id" value={category.id} />
          <span className="text-muted-foreground">{t('deleteMoveTo')}</span>
          <select name="move_to" className={`${selectClass} w-auto`} defaultValue="">
            <option value="">{t('noCategory')}</option>
            {targets.map((c) => (
              <option key={c.id} value={c.id}>
                {lang === 'en' ? c.nameEn : c.nameEs}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="destructive" disabled={deleting}>
            {t('choice_delete')}
          </Button>
          {delState.error && <span className="text-xs text-destructive">{delState.error}</span>}
        </form>
      )}
    </div>
  );
}

export function NewCategory({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState(async (prev: CategoryState, formData: FormData) => {
    const result = await saveCategory(prev, formData);
    return result;
  }, initial);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('newCategory')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form action={action} className="flex flex-wrap items-center gap-2" key={state.ok ? 'saved' : 'editing'}>
          <Input name="name_es" placeholder={t('nameEs')} className="w-44" required />
          <Input name="name_en" placeholder={t('nameEn')} className="w-44" required />
          <select name="group" defaultValue="discretionary" className={`${selectClass} w-auto`}>
            <option value="essential">{t('group_essential')}</option>
            <option value="discretionary">{t('group_discretionary')}</option>
            <option value="income">{t('group_income')}</option>
          </select>
          <Button type="submit" size="sm" disabled={pending}>
            {t('add')}
          </Button>
          {state.error && <span className="text-xs text-destructive">{state.error}</span>}
        </form>
      </CardContent>
    </Card>
  );
}

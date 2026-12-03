import { requireSession } from '@/lib/session';
import { CategoryEditor, NewCategory, type EditableCategory } from './category-editor';

// One user's data on every request: never prerendered (see the (app) layout).
export const instant = false;

const ORDER = ['essential', 'discretionary', 'income', 'transfer'] as const;

export default async function CategoriesPage() {
  const { supabase, lang, t } = await requireSession();
  const { data } = await supabase.from('my_categories').select('id, key, is_default, name_es, name_en, group, hidden, sort').order('sort');
  const categories: EditableCategory[] = (data ?? []).map((c) => ({
    id: c.id as string,
    isDefault: !!c.is_default,
    nameEs: c.name_es as string,
    nameEn: c.name_en as string,
    group: c.group as EditableCategory['group'],
    hidden: !!c.hidden,
  }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t('categoriesTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('categoriesIntro')}</p>
      </div>
      {ORDER.map((g) => (
        <section key={g} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t(`group_${g}`)}</h2>
          <div className="flex flex-col divide-y rounded-lg border">
            {categories
              .filter((c) => c.group === g)
              .map((c) => (
                <CategoryEditor key={c.id} lang={lang} category={c} all={categories} />
              ))}
          </div>
        </section>
      ))}
      <NewCategory lang={lang} />
    </div>
  );
}

'use client';

import { useActionState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { translator, type Lang } from '@/lib/i18n';
import { classifyWithAI, type ClassifyState } from './ai-actions';

export function AiButton({ lang, count }: { lang: Lang; count: number }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState<ClassifyState, FormData>(() => classifyWithAI(), { error: null, categorized: 0, unsure: 0, sent: 0 });
  return (
    <form action={action} className="flex flex-col gap-1.5 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" size="sm" disabled={pending || count === 0}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          {t('aiSuggest')} ({count} {t('merchantsWord')})
        </Button>
        {state.sent > 0 && !state.error && (
          <span className="text-sm text-emerald-700 dark:text-emerald-400">
            {t('aiResult').replace('{n}', String(state.categorized)).replace('{u}', String(state.unsure))}
          </span>
        )}
        {state.error && <span className="text-sm text-destructive">{state.error}</span>}
      </div>
      <p className="text-xs text-muted-foreground">{t('aiSuggestHint')}</p>
    </form>
  );
}

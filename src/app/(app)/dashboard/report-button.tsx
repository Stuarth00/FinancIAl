'use client';

import { useActionState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { translator, type Lang } from '@/lib/i18n';
import { writeMonthlyReport, type ReportState } from './report-actions';

export function ReportButton({ lang, month, hasReport }: { lang: Lang; month: string; hasReport: boolean }) {
  const t = translator(lang);
  const [state, action, pending] = useActionState<ReportState, FormData>(writeMonthlyReport, { error: null, ok: false });
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="month" value={month} />
      <Button type="submit" variant={hasReport ? 'outline' : 'default'} disabled={pending} className="self-start">
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
        {pending ? t('writing') : hasReport ? t('rewriteReport') : t('writeReport')}
      </Button>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { FileWarning } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { translator, type Lang } from '@/lib/i18n';
import { discardHeldFile } from './actions';

export type HeldFile = { id: string; account: string; period: string; rows: number; importedOn: string; reasons: string[] };

/** Files the database held for review, each with why, in plain language. */
export function HeldFiles({ lang, files }: { lang: Lang; files: HeldFile[] }) {
  const t = translator(lang);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('heldFilesTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('heldFilesIntro')}</p>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {files.map((f) => (
        <Card key={f.id}>
          <CardContent className="flex flex-col gap-3 pt-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <FileWarning className="mt-0.5 size-5 text-destructive" aria-hidden />
                <div className="flex flex-col gap-0.5">
                  <p className="font-medium">
                    {f.account} · {f.period}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {f.rows} {t('rowsWord')} · {t('importedOn')} {f.importedOn}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const res = await discardHeldFile(f.id);
                    setError(res.error);
                  })
                }
              >
                {t('discardFile')}
              </Button>
            </div>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
              {f.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{t('heldFileFix')}</p>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

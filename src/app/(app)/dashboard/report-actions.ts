'use server';

import { revalidatePath } from 'next/cache';
import { buildPacket, checkReport, type ReportResponse } from '@/lib/ai/report';
import { callAi } from '@/lib/server/ai';
import { loadMonthAnalysis } from '@/lib/server/month-data';
import { requireSession } from '@/lib/session';

export type ReportState = { error: string | null; ok: boolean };

function localDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Writes the month's report (UC11). The packet and every answer are kept in insights, so a report
 * can be reproduced or questioned. A report that fails the number check is regenerated once (told
 * what was wrong), then discarded.
 */
export async function writeMonthlyReport(_prev: ReportState, formData: FormData): Promise<ReportState> {
  const { supabase, lang, baseCurrency } = await requireSession();
  const month = String(formData.get('month') ?? '');
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: 'Invalid month', ok: false };

  const packet = buildPacket(await loadMonthAnalysis(supabase, lang, baseCurrency, month, localDate()));
  const attempts: { problems: string[]; response: ReportResponse | null; error?: string }[] = [];
  let accepted: { response: ReportResponse; model: string } | null = null;

  for (let i = 0; i < 2 && !accepted; i++) {
    try {
      const previous = attempts.at(-1)?.problems;
      const res = await callAi<{ report: ReportResponse; model: string }>(supabase, {
        action: 'report',
        language: lang,
        packet: previous?.length ? { ...packet, previous_problems: previous } : packet,
      });
      const problems = checkReport(res.report, packet);
      attempts.push({ problems, response: res.report });
      if (problems.length === 0) accepted = { response: res.report, model: res.model };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      attempts.push({ problems: [], response: null, error: message });
      return { error: lang === 'en' ? `The AI could not write the report: ${message}` : `La IA no pudo escribir el informe: ${message}`, ok: false };
    }
  }

  const { error } = await supabase.from('insights').insert({
    period: `${month}-01`,
    base_currency: baseCurrency,
    type: accepted ? 'monthly_report' : 'monthly_report_discarded',
    payload: { packet, language: lang, model: accepted?.model ?? null, response: accepted?.response ?? null, attempts },
  });
  if (error) return { error: error.message, ok: false };
  revalidatePath('/dashboard');
  if (!accepted) {
    return {
      error:
        lang === 'en'
          ? 'The report did not pass the number check twice and was discarded. Try again in a moment.'
          : 'El informe no pasó la verificación de números dos veces y se descartó. Intenta de nuevo en un momento.',
      ok: false,
    };
  }
  return { error: null, ok: true };
}

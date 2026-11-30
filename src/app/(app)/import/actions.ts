'use server';

import { requireSession } from '@/lib/session';
import { ensureExchangeRates } from '@/lib/server/exchange-rates';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Called before saving a statement: loads the Banguat rates its dates need (a week of margin before,
 * for the "last published rate" rule), so base amounts and cross-currency pairing can be computed.
 * A failure here never blocks the import: rows keep an empty base amount until rates arrive.
 */
export async function prepareRates(periodStart: string, periodEnd: string): Promise<{ ok: boolean; message?: string }> {
  await requireSession();
  if (!ISO.test(periodStart) || !ISO.test(periodEnd) || periodEnd < periodStart) return { ok: false, message: 'Invalid period' };
  const from = new Date(`${periodStart}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 7);
  const fromIso = from.toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const toIso = periodEnd > today ? today : periodEnd;
  if (Date.parse(toIso) - Date.parse(fromIso) > 400 * 86_400_000) return { ok: false, message: 'Period too long' };
  try {
    await ensureExchangeRates(fromIso, toIso);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

import { createClient as createSupabaseClient } from '@supabase/supabase-js';

/**
 * Banguat reference rate (GTQ per USD), from its free SOAP web service. Only dates are sent; no
 * personal data leaves the server. Rates are shared reference data, so they are written with the
 * server-only secret key: users can read them but never write them.
 */

const ENDPOINT = 'https://www.banguat.gob.gt/variables/ws/TipoCambio.asmx';

function ddmmyyyy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export async function fetchBanguatRange(fromIso: string, toIso: string): Promise<{ date: string; rate: number }[]> {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">' +
    '<soap:Body><TipoCambioRango xmlns="http://www.banguat.gob.gt/variables/ws/">' +
    `<fechainit>${ddmmyyyy(fromIso)}</fechainit><fechafin>${ddmmyyyy(toIso)}</fechafin>` +
    '</TipoCambioRango></soap:Body></soap:Envelope>';
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '"http://www.banguat.gob.gt/variables/ws/TipoCambioRango"' },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Banguat answered ${res.status}`);
  const xml = await res.text();
  const out: { date: string; rate: number }[] = [];
  for (const m of xml.matchAll(/<Var>\s*<moneda>2<\/moneda>\s*<fecha>(\d{2})\/(\d{2})\/(\d{4})<\/fecha>\s*<venta>([\d.]+)<\/venta>/g)) {
    out.push({ date: `${m[3]}-${m[2]}-${m[1]}`, rate: Number(m[4]) });
  }
  return out;
}

/** Makes sure every day in [from, to] has a rate stored; fetches only when some are missing. */
export async function ensureExchangeRates(fromIso: string, toIso: string): Promise<{ fetched: number }> {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error('SUPABASE_SECRET_KEY is not set (server only)');
  const admin = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secret, { auth: { persistSession: false } });

  const days = Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000) + 1;
  const { count } = await admin
    .from('exchange_rates')
    .select('*', { count: 'exact', head: true })
    .eq('currency', 'USD')
    .gte('date', fromIso)
    .lte('date', toIso);
  if ((count ?? 0) >= days) return { fetched: 0 };

  const rates = await fetchBanguatRange(fromIso, toIso);
  if (rates.length === 0) return { fetched: 0 };
  const { error } = await admin
    .from('exchange_rates')
    .upsert(rates.map((r) => ({ date: r.date, currency: 'USD', rate: r.rate, source: 'banguat' })), { onConflict: 'date,currency' });
  if (error) throw error;
  return { fetched: rates.length };
}

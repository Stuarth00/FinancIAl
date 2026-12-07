/**
 * The AI Edge Function (SDD §8). It holds the model's API key, which never reaches the browser or the
 * repository, and is the only place a model is called. Requests must carry a signed-in user's token
 * (the platform verifies it). Inputs are checked to be what the SDD allows to leave: merchant names
 * for classification, aggregates for the report.
 */
import { providerFromEnv, type CategoryOption } from '../_shared/ai-provider.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * Only a signed-in user may spend model calls. The platform's own JWT check is not relied on (it can
 * be off locally): the caller's token is checked with Supabase Auth on every request.
 */
async function signedInUser(req: Request): Promise<string | null> {
  const auth = req.headers.get('authorization') ?? '';
  if (!/^Bearer\s+\S+/.test(auth)) return null;
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  if (!url || !key) return null;
  const res = await fetch(`${url}/auth/v1/user`, { headers: { authorization: auth, apikey: key }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return null;
  const user = await res.json();
  return typeof user?.id === 'string' ? user.id : null;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!(await signedInUser(req))) return json({ error: 'not_authenticated' }, 401);
  const provider = providerFromEnv();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  if (body.action === 'health') return json({ configured: !!provider, model: provider?.model ?? null });
  if (!provider) return json({ error: 'ai_not_configured' }, 503);

  try {
    if (body.action === 'classify') {
      const merchants = body.merchants;
      const categories = body.categories as CategoryOption[];
      if (!Array.isArray(merchants) || merchants.length === 0 || merchants.length > 200) return json({ error: 'invalid_merchants' }, 400);
      if (!merchants.every((m) => typeof m === 'string' && m.length > 0 && m.length <= 60)) return json({ error: 'invalid_merchants' }, 400);
      // A long run of digits is an account or reference number: such names must be redacted first.
      if (merchants.some((m) => /\d{5,}/.test(m as string))) return json({ error: 'unredacted_merchant' }, 400);
      if (!Array.isArray(categories) || categories.length === 0 || categories.length > 80) return json({ error: 'invalid_categories' }, 400);
      const results = await provider.classifyMerchants(merchants as string[], categories);
      return json({ results, model: provider.model });
    }

    if (body.action === 'report') {
      const language = body.language === 'en' ? 'en' : 'es';
      const packet = body.packet;
      const size = JSON.stringify(packet ?? null).length;
      if (!packet || typeof packet !== 'object' || size > 60_000) return json({ error: 'invalid_packet' }, 400);
      const report = await provider.writeMonthlyReport(packet, language);
      return json({ report, model: provider.model });
    }

    return json({ error: 'unknown_action' }, 400);
  } catch (e) {
    return json({ error: 'provider_error', message: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/**
 * What may leave for merchant classification (SDD §9: "categorization sends merchant keys only",
 * with names, account numbers and references removed). Transfers and payments between people never
 * go: they are not merchants, and their text carries people's names. Long digit runs (account or
 * reference numbers) are masked.
 */

const NOT_MERCHANTS = /^(CREDITO ACH|DEBITO ACH|ACH DE|TRANSF|DEPOSITO|PAGO TARJETA|PAGO POR INTERNET|PAGO INTERNET|CUOTA FONDO|CAPITALIZACION|CARGOS BONIFICABLES|CREDITO P\/|I\.S\.R\.)/;

export interface Selection {
  send: { original: string; sent: string }[];
  withheld: { merchant: string; reason: 'not_a_merchant' | 'own_name' | 'too_short' }[];
}

export function selectMerchantsForAI(merchants: string[], ownNamePatterns: string[]): Selection {
  const own = ownNamePatterns.map((p) => p.trim().toUpperCase()).filter(Boolean);
  const out: Selection = { send: [], withheld: [] };
  const seen = new Set<string>();
  for (const merchant of merchants) {
    const m = merchant.toUpperCase();
    if (NOT_MERCHANTS.test(m)) {
      out.withheld.push({ merchant, reason: 'not_a_merchant' });
      continue;
    }
    if (own.some((p) => m.includes(p))) {
      out.withheld.push({ merchant, reason: 'own_name' });
      continue;
    }
    const sent = m.replace(/\d{5,}/g, '#').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (sent.replace(/[^A-Z]/g, '').length < 3) {
      out.withheld.push({ merchant, reason: 'too_short' });
      continue;
    }
    if (seen.has(sent)) continue;
    seen.add(sent);
    out.send.push({ original: merchant, sent });
  }
  return out;
}

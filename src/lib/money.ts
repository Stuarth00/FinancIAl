/**
 * Money is handled as integer cents in TypeScript and as numeric(14,2) in Postgres.
 * Never parse amounts with parseFloat: "9,268.34" becomes 926834 through string work only.
 */

const AMOUNT_RE = /^(-)?(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})$/;

export function isAmount(s: string): boolean {
  return AMOUNT_RE.test(s.trim());
}

/** "9,268.34" -> 926834, "-2.95" -> -295. Throws on anything else. */
export function parseAmount(s: string): number {
  const m = AMOUNT_RE.exec(s.trim());
  if (!m) throw new Error(`Not an amount: "${s}"`);
  const [, minus, whole, frac] = m;
  const cents = Number(whole.replace(/,/g, '')) * 100 + Number(frac);
  if (!Number.isSafeInteger(cents)) throw new Error(`Amount out of range: "${s}"`);
  return minus ? -cents : cents;
}

/** 926834 -> "9268.34" (the format Postgres numeric accepts). */
export function centsToDecimal(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** "9268.34" or 9268.34 from Postgres -> 926834. */
export function decimalToCents(v: string | number): number {
  const s = typeof v === 'number' ? v.toFixed(2) : v;
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s.trim());
  if (!m) throw new Error(`Not a decimal: "${s}"`);
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '0').padEnd(2, '0'));
  return m[1] ? -cents : cents;
}

export function formatMoney(cents: number, currency: 'GTQ' | 'USD', locale: 'es' | 'en' = 'es'): string {
  const symbol = currency === 'GTQ' ? 'Q' : '$';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString();
  const frac = String(abs % 100).padStart(2, '0');
  // Guatemala writes 1,234.56 in both languages.
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  void locale;
  return `${cents < 0 ? '-' : ''}${symbol}${grouped}.${frac}`;
}

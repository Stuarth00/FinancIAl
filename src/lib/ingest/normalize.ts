/**
 * Merchant key: the cleaned name used to group purchases, match manual entries and build row keys.
 * MERCHANT\ADDRESS keeps the part before the backslash; card suffixes and installment prefixes go.
 */
export function merchantKey(description: string): string {
  let s = description
    .toUpperCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
  s = s.split('\\')[0];
  s = s.replace(/^CP\d{3}\s+\d{3}\/\d{3}\s*/, ''); // card installment prefix: CP001 001/006
  s = s.replace(/\s+(APPLEPAY|GTM)\s*[Q$]?$/, ''); // card channel suffixes
  s = s.replace(/^[^A-Z0-9]+/, ''); // a leading symbol (*TIGO GUATEMALA, & CAFE) is not part of the name
  s = s.replace(/\s+/g, ' ').trim();
  // A trailing ID that changes on every charge (SPOTIFY P4869A9C59): letters and digits mixed, 6+
  // characters. Without this, each month is a new merchant and no rule or recurrence can learn it.
  const withoutId = s.replace(/\s+(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,}$/, '');
  if (withoutId.length >= 3) s = withoutId;
  return s;
}

/** Installment marker on card rows: "CP001 001/006MAX ..." -> { n: 1, total: 6 }. */
export function installmentOf(description: string): { n: number; total: number } | null {
  const m = /^CP\d{3}\s+(\d{3})\/(\d{3})/.exec(description.trim().toUpperCase());
  return m ? { n: Number(m[1]), total: Number(m[2]) } : null;
}

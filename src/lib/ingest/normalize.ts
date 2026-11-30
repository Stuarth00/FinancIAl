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
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/** Installment marker on card rows: "CP001 001/006MAX ..." -> { n: 1, total: 6 }. */
export function installmentOf(description: string): { n: number; total: number } | null {
  const m = /^CP\d{3}\s+(\d{3})\/(\d{3})/.exec(description.trim().toUpperCase());
  return m ? { n: Number(m[1]), total: Number(m[2]) } : null;
}

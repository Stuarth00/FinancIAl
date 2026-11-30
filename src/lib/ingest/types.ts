export type Currency = 'GTQ' | 'USD';

/** One positioned word or phrase from a PDF page. y grows downwards from the top of the page. */
export interface TextItem {
  str: string;
  x: number;
  y: number;
  w: number;
}

export interface PageText {
  page: number;
  width: number;
  height: number;
  items: TextItem[];
}

export interface Line {
  y: number;
  items: TextItem[];
  text: string;
}

/** A row as every adapter must return it. Amounts are signed integer cents: expenses negative. */
export interface StandardRow {
  date: string; // ISO yyyy-mm-dd: the transaction date (purchase date on cards)
  postingDate: string | null; // cards only
  description: string; // raw text, kept so files can be re-parsed
  merchantKey: string; // cleaned key, computed by the adapter that knows the layout
  amount: number;
  balance: number | null; // running balance when the file has one
  bankRef: string | null;
  currency: Currency;
}

export interface DeclaredTotals {
  creditCount: number;
  debitCount: number;
  creditTotal: number;
  debitTotal: number;
}

export interface ParsedStatement {
  profileKey: string; // matches import_profiles.key
  institutionKey: string; // matches institutions.key
  docType: 'statement' | 'movements';
  accountNumber: string;
  currency: Currency;
  periodStart: string;
  periodEnd: string;
  opening: number;
  closing: number;
  declared: DeclaredTotals | null;
  rows: StandardRow[];
  warnings: string[];
}

export interface Adapter {
  key: string;
  institutionKey: string;
  label: string;
  detect(pages: PageText[]): boolean;
  parse(pages: PageText[]): ParsedStatement;
}

export interface Check {
  name: string;
  ok: boolean;
  expected?: number;
  actual?: number;
  detail?: string;
}

export interface Validation {
  ok: boolean;
  checks: Check[];
  /** closing - (opening + sum of rows), in cents. 0 when it reconciles. */
  difference: number;
}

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

/**
 * What the layout itself says a row is, when it says anything:
 * - waivable_charge: the card's cargos bonificables, synthesized on the cut-off date (SDD section 5)
 * - waivable_credit: CREDITO P/CARGOS BONIFICABLES, cancelling the previous cycle's waivable charge
 * - interest / interest_tax: fund interest and the ISR withheld on it (both income, net of ISR)
 */
export type RowHint = 'waivable_charge' | 'waivable_credit' | 'interest' | 'interest_tax';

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
  hint?: RowHint | null;
  installment?: { n: number; total: number } | null;
}

export interface DeclaredTotals {
  creditCount: number | null;
  debitCount: number | null;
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
  /** Cards: the amount that avoids interest, and when it is due (stored as a positive amount). */
  payInFull?: number | null;
  dueDate?: string | null;
  rows: StandardRow[];
  warnings: string[];
}

export type AccountType = 'checking' | 'savings' | 'credit_card' | 'cash';

export interface Adapter {
  key: string;
  institutionKey: string;
  /** The kind of account this layout belongs to, used to offer creating a missing account. */
  accountType: AccountType;
  label: string;
  detect(pages: PageText[]): boolean;
  /** One statement per account in the file: a dual-currency card yields one for GTQ and one for USD. */
  parse(pages: PageText[]): ParsedStatement[];
}

/** A CSV layout. The file is decoded before it reaches the adapter (BAC uses Windows-1252). */
export interface CsvAdapter {
  key: string;
  institutionKey: string;
  accountType: AccountType;
  label: string;
  detect(text: string): boolean;
  /** downloadedOn: the file's own date (yyyy-mm-dd); a month-to-date export covers up to it. */
  parse(text: string, meta: { downloadedOn: string }): ParsedStatement[];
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

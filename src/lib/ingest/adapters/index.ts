import type { Adapter, CsvAdapter, PageText } from '../types';
import { bacSavingsCsv } from './bac-savings-csv';
import { gtCard } from './gt-card';
import { gtChecking } from './gt-checking';
import { gtFund } from './gt-fund';

/** Every coded adapter. Adding a bank layout means adding one entry here and one import_profiles row. */
export const adapters: Adapter[] = [gtChecking, gtCard, gtFund];

export function detectAdapter(pages: PageText[]): Adapter | null {
  return adapters.find((a) => a.detect(pages)) ?? null;
}

/** CSV layouts. A generic column mapping per bank comes later; BAC's three blocks need their own reader. */
export const csvAdapters: CsvAdapter[] = [bacSavingsCsv];

export function detectCsvAdapter(text: string): CsvAdapter | null {
  return csvAdapters.find((a) => a.detect(text)) ?? null;
}

/** Bank CSVs from Guatemala come in Windows-1252; a file that is valid UTF-8 is read as UTF-8. */
export function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Account numbers are compared by their last four digits, ignoring dashes and spaces. */
export function last4Of(accountNumber: string): string {
  return accountNumber.replace(/\D/g, '').slice(-4);
}

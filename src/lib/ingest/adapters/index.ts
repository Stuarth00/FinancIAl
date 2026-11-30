import type { Adapter, PageText } from '../types';
import { gtChecking } from './gt-checking';

/** Every coded adapter. Adding a bank layout means adding one entry here and one import_profiles row. */
export const adapters: Adapter[] = [gtChecking];

export function detectAdapter(pages: PageText[]): Adapter | null {
  return adapters.find((a) => a.detect(pages)) ?? null;
}

/** Account numbers are compared by their last four digits, ignoring dashes and spaces. */
export function last4Of(accountNumber: string): string {
  return accountNumber.replace(/\D/g, '').slice(-4);
}

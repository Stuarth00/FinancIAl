import type { Adapter, PageText } from '../types';
import { gtCard } from './gt-card';
import { gtChecking } from './gt-checking';
import { gtFund } from './gt-fund';

/** Every coded adapter. Adding a bank layout means adding one entry here and one import_profiles row. */
export const adapters: Adapter[] = [gtChecking, gtCard, gtFund];

export function detectAdapter(pages: PageText[]): Adapter | null {
  return adapters.find((a) => a.detect(pages)) ?? null;
}

/** Account numbers are compared by their last four digits, ignoring dashes and spaces. */
export function last4Of(accountNumber: string): string {
  return accountNumber.replace(/\D/g, '').slice(-4);
}

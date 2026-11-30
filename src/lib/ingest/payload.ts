import { centsToDecimal } from '../money';
import type { ParsedStatement } from './types';

/** Arguments for the import_statement database function. Only standard rows leave the device, never the file. */
export function toImportArgs(accountId: string, fileHash: string, s: ParsedStatement) {
  return {
    p_account_id: accountId,
    p_profile_key: s.profileKey,
    p_file_hash: fileHash,
    p_statement: {
      currency: s.currency,
      period_start: s.periodStart,
      period_end: s.periodEnd,
      opening: centsToDecimal(s.opening),
      closing: centsToDecimal(s.closing),
    },
    p_rows: s.rows.map((r) => ({
      date: r.date,
      posting_date: r.postingDate,
      description: r.description,
      merchant_key: r.merchantKey,
      amount: centsToDecimal(r.amount),
      balance: r.balance === null ? null : centsToDecimal(r.balance),
      bank_ref: r.bankRef,
    })),
  };
}

export interface ImportResult {
  status: 'ok' | 'needs_review' | 'unverified' | 'duplicate_file';
  import_id: string;
  rows_in_file?: number;
  added?: number;
  duplicates?: number;
  held?: number;
  difference?: number;
  problems?: string[];
}

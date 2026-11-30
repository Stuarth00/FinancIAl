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
      pay_in_full: s.payInFull == null ? null : centsToDecimal(s.payInFull),
      due_date: s.dueDate ?? null,
    },
    p_rows: s.rows.map((r) => ({
      date: r.date,
      posting_date: r.postingDate,
      description: r.description,
      merchant_key: r.merchantKey,
      amount: centsToDecimal(r.amount),
      balance: r.balance === null ? null : centsToDecimal(r.balance),
      bank_ref: r.bankRef,
      hint: r.hint ?? null,
      installment_n: r.installment?.n ?? null,
      installment_total: r.installment?.total ?? null,
    })),
  };
}

/**
 * Each statement in a file gets its own fingerprint: a dual-currency card file holds two statements
 * (GTQ and USD) for two accounts, and each must be recognizable on its own when imported again.
 */
export async function statementHash(fileHash: string, s: ParsedStatement, partsInFile: number): Promise<string> {
  if (partsInFile === 1) return fileHash;
  const data = new TextEncoder().encode(`${fileHash}:${s.currency}:${s.accountNumber}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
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

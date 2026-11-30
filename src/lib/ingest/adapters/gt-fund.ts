import { isAmount, parseAmount } from '../../money';
import { groupLines } from '../lines';
import { merchantKey } from '../normalize';
import type { Adapter, Currency, PageText, ParsedStatement, StandardRow } from '../types';

/**
 * Banco G&T Continental, Fondo de Ahorro statement (PDF, quarterly).
 *
 * Most labels are images, so the text layer holds only values. From the 2026 samples:
 *   "06-28-0915842-4"                 account number
 *   "FONDO DE AHORRO"                 product
 *   "01/07/2026  30/09/2026"          period
 *   "DÉBITO A CUENTA SALDO ANTERIOR X" opening balance
 *   rows  dd/mm/yyyy | description | debit or credit, told apart by position | balance
 *   "Q X" after the rows              closing balance
 * Interest (CAPITALIZACION DE INTERESES) and the tax withheld on it (I.S.R. S/INT. CAPITALIZADOS) are
 * both income, so the month shows interest net of ISR (SDD section 7).
 */

const DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const ACCOUNT = /^\d{2}-\d{2}-\d{6,8}-\d$/;

/** Right edge beyond this share of the page width means the credit column: debit ~0.67, credit ~0.79. */
const CREDIT_EDGE = 0.73;

function iso(s: string): string {
  const m = DATE.exec(s.trim())!;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function detect(pages: PageText[]): boolean {
  if (pages.length === 0) return false;
  const lines = groupLines(pages[0]);
  return lines.some((l) => l.text === 'FONDO DE AHORRO') && lines.some((l) => l.text.includes('SALDO ANTERIOR'));
}

function parse(pages: PageText[]): ParsedStatement[] {
  const warnings: string[] = [];
  const first = groupLines(pages[0]);

  const accountNumber = pages[0].items.find((i) => ACCOUNT.test(i.str.trim()))?.str.trim() ?? '';
  if (!accountNumber) warnings.push('Account number not found');

  const periodLine = first.find((l) => l.items.length === 2 && l.items.every((i) => DATE.test(i.str.trim())));
  if (!periodLine) throw new Error('Statement period not found');
  const periodStart = iso(periodLine.items[0].str);
  const periodEnd = iso(periodLine.items[1].str);

  const openingLine = first.find((l) => l.text.includes('SALDO ANTERIOR'));
  const openingText = openingLine?.items[openingLine.items.length - 1].str ?? '';
  if (!isAmount(openingText)) throw new Error('Opening balance not found');
  const opening = parseAmount(openingText);

  const currency: Currency = pages[0].items.some((i) => i.str.trim() === '$') ? 'USD' : 'GTQ';

  const rows: StandardRow[] = [];
  let running = opening;
  let closing: number | null = null;
  let afterRows = false;

  for (const page of pages) {
    for (const line of groupLines(page)) {
      const items = line.items;
      const last = items[items.length - 1];
      if (items.length >= 4 && DATE.test(items[0].str.trim()) && isAmount(last.str) && isAmount(items[items.length - 2].str)) {
        const amountItem = items[items.length - 2];
        const abs = parseAmount(amountItem.str);
        const balance = parseAmount(last.str);
        const description = items
          .slice(1, -2)
          .map((i) => i.str.trim())
          .join(' ');
        const byPosition = (amountItem.x + amountItem.w) / page.width > CREDIT_EDGE ? 1 : -1;
        let sign: 1 | -1;
        if (running + abs === balance) sign = 1;
        else if (running - abs === balance) sign = -1;
        else {
          sign = byPosition;
          warnings.push(`Running balance breaks at ${iso(items[0].str)} "${description}"`);
        }
        if (sign !== byPosition) warnings.push(`Column position disagrees with balance at ${iso(items[0].str)} "${description}"`);
        running = balance;
        afterRows = true;

        const upper = description.toUpperCase();
        rows.push({
          date: iso(items[0].str),
          postingDate: null,
          description,
          merchantKey: merchantKey(description),
          amount: sign * abs,
          balance,
          bankRef: null,
          currency,
          hint: upper.includes('CAPITALIZACION DE INTERESES') ? 'interest' : upper.startsWith('I.S.R.') ? 'interest_tax' : null,
          installment: null,
        });
        continue;
      }
      // The closing balance follows the rows as "Q 17,862.63".
      if (afterRows && items.length === 2 && /^[Q$]$/.test(items[0].str.trim()) && isAmount(items[1].str)) {
        closing = parseAmount(items[1].str);
      }
    }
  }
  if (closing === null) {
    closing = rows.length ? rows[rows.length - 1].balance! : opening;
    warnings.push('Closing balance not printed; using the last running balance');
  }

  return [
    {
      profileKey: gtFund.key,
      institutionKey: gtFund.institutionKey,
      docType: 'statement',
      accountNumber,
      currency,
      periodStart,
      periodEnd,
      opening,
      closing,
      declared: null,
      rows,
      warnings,
    },
  ];
}

export const gtFund: Adapter = {
  key: 'gt_fund_pdf_v1',
  institutionKey: 'gt_continental',
  accountType: 'savings',
  label: 'G&T Continental — Fondo de Ahorro (PDF)',
  detect,
  parse,
};

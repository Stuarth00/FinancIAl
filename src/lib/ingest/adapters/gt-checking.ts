import { isAmount, parseAmount } from '../../money';
import { findLine, groupLines, valueAfter } from '../lines';
import { merchantKey } from '../normalize';
import type { Adapter, Currency, Line, PageText, ParsedStatement, StandardRow } from '../types';

/**
 * Banco G&T Continental, monetary account statement (PDF, one calendar month).
 *
 * Layout (from the August to October 2026 samples):
 *   header   "-OCTUBRE 2026-", "Cuenta No.: 029-0150102-3", "Moneda: QUETZAL"
 *   summary  "Saldo inicial: X  Saldo final: Y", "No. de créditos N  No. de débitos M",
 *            "Valor créditos: X  Valor débitos: Y"
 *   rows     day | channel | reference | description (1 or 2 parts) | debit or credit | balance
 *   first row of page 1 is "Saldo Anterior <balance>".
 * Amounts are right-aligned, and page 2 uses a smaller font with shifted columns, so columns are
 * told apart by the right edge relative to the page width; the running balance confirms each sign.
 */

const MONTHS: Record<string, number> = {
  ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7, AGOSTO: 8,
  SEPTIEMBRE: 9, SETIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12,
};
const PERIOD_RE = new RegExp(`-\\s*(${Object.keys(MONTHS).join('|')})\\s+(\\d{4})\\s*-`);

/** Right edge beyond this share of the page width means the credit column (debit ~0.81, credit ~0.90). */
const CREDIT_EDGE = 0.855;

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function iso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function currencyOf(text: string): Currency {
  const t = text.toUpperCase();
  if (t.includes('QUETZAL')) return 'GTQ';
  if (t.includes('DOLAR') || t.includes('DÓLAR')) return 'USD';
  throw new Error(`Unknown currency "${text}"`);
}

function isRowLine(line: Line): boolean {
  const first = line.items[0];
  const last = line.items[line.items.length - 1];
  return line.items.length >= 4 && /^\d{2}$/.test(first.str.trim()) && first.x < 25 && isAmount(last.str);
}

function detect(pages: PageText[]): boolean {
  if (pages.length === 0) return false;
  const text = groupLines(pages[0]).map((l) => l.text).join('\n');
  return (
    text.includes('Saldo inicial:') &&
    text.includes('Saldo promedio del mes:') &&
    text.includes('No. de créditos') &&
    text.includes('Cuenta No.:') &&
    PERIOD_RE.test(text)
  );
}

function parse(pages: PageText[]): ParsedStatement[] {
  return [parseOne(pages)];
}

function parseOne(pages: PageText[]): ParsedStatement {
  const warnings: string[] = [];
  const first = groupLines(pages[0]);

  const periodLine = findLine(first, (l) => PERIOD_RE.test(l.text));
  if (!periodLine) throw new Error('Statement month not found');
  const [, monthName, yearText] = PERIOD_RE.exec(periodLine.text)!;
  const month = MONTHS[monthName];
  const year = Number(yearText);

  const accountLine = findLine(first, (l) => l.text.startsWith('Cuenta No.:'));
  const currencyLine = findLine(first, (l) => l.text.startsWith('Moneda:'));
  if (!accountLine || !currencyLine) throw new Error('Account number or currency not found');
  const accountNumber = valueAfter(accountLine, 'Cuenta No.:') ?? '';
  const currency = currencyOf(valueAfter(currencyLine, 'Moneda:') ?? '');

  const balancesLine = findLine(first, (l) => l.text.startsWith('Saldo inicial:'));
  const countsLine = findLine(first, (l) => l.text.startsWith('No. de créditos'));
  const totalsLine = findLine(first, (l) => l.text.startsWith('Valor créditos:'));
  if (!balancesLine || !countsLine || !totalsLine) throw new Error('Statement summary not found');

  const opening = parseAmount(valueAfter(balancesLine, 'Saldo inicial:') ?? '');
  const closing = parseAmount(valueAfter(balancesLine, 'Saldo final:') ?? '');
  const declared = {
    creditCount: Number(valueAfter(countsLine, 'No. de créditos')),
    debitCount: Number(valueAfter(countsLine, 'No. de débitos')),
    creditTotal: parseAmount(valueAfter(totalsLine, 'Valor créditos:') ?? ''),
    debitTotal: parseAmount(valueAfter(totalsLine, 'Valor débitos:') ?? ''),
  };

  const previousLine = findLine(first, (l) => l.text.startsWith('Saldo Anterior'));
  if (previousLine) {
    const prev = parseAmount(previousLine.items[previousLine.items.length - 1].str);
    if (prev !== opening) warnings.push(`"Saldo Anterior" ${prev} differs from "Saldo inicial" ${opening}`);
  }

  const rows: StandardRow[] = [];
  let running = opening;
  const maxDay = lastDay(year, month);

  for (const page of pages) {
    for (const line of groupLines(page)) {
      if (!isRowLine(line)) continue;
      const items = line.items;
      const day = Number(items[0].str);
      if (day < 1 || day > maxDay) {
        warnings.push(`Page ${page.page}: day ${day} outside ${monthName} ${year}`);
        continue;
      }
      const balanceItem = items[items.length - 1];
      const amountItem = items[items.length - 2];
      if (!isAmount(amountItem.str)) {
        warnings.push(`Page ${page.page}: row without an amount on ${day}: "${line.text}"`);
        continue;
      }
      const middle = items.slice(1, -2);
      const refIdx = middle.findIndex((i) => /^\d{3,}$/.test(i.str.trim()));
      const bankRef = refIdx >= 0 ? middle[refIdx].str.trim() : null;
      const descParts = middle.slice(refIdx + 1).map((i) => i.str.trim());
      const description = descParts.join(' ');

      const abs = parseAmount(amountItem.str);
      const balance = parseAmount(balanceItem.str);

      // Sign: the running balance decides; the column position must agree.
      const byPosition = (amountItem.x + amountItem.w) / page.width > CREDIT_EDGE ? 1 : -1;
      let sign: 1 | -1;
      if (running + abs === balance) sign = 1;
      else if (running - abs === balance) sign = -1;
      else {
        sign = byPosition;
        warnings.push(`Page ${page.page}: running balance breaks at ${iso(year, month, day)} "${description}"`);
      }
      if (sign !== byPosition) {
        warnings.push(`Page ${page.page}: column position disagrees with balance at ${iso(year, month, day)} "${description}"`);
      }
      running = balance;

      rows.push({
        date: iso(year, month, day),
        postingDate: null,
        description,
        merchantKey: merchantKey(descParts[0] ?? description),
        amount: sign * abs,
        balance,
        bankRef,
        currency,
      });
    }
  }

  return {
    profileKey: gtChecking.key,
    institutionKey: gtChecking.institutionKey,
    docType: 'statement',
    accountNumber,
    currency,
    periodStart: iso(year, month, 1),
    periodEnd: iso(year, month, maxDay),
    opening,
    closing,
    declared,
    rows,
    warnings,
  };
}

export const gtChecking: Adapter = {
  key: 'gt_checking_pdf_v1',
  institutionKey: 'gt_continental',
  accountType: 'checking',
  label: 'G&T Continental — Cuenta monetaria (PDF)',
  detect,
  parse,
};

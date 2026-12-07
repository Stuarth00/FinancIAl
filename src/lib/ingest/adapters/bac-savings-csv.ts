import { isAmount, parseAmount } from '../../money';
import { merchantKey } from '../normalize';
import type { CsvAdapter, Currency, ParsedStatement, StandardRow } from '../types';

/**
 * BAC Credomatic, "Transacciones del mes" (CSV, Windows-1252, month to date). Three blocks:
 *   account line   Número de Clientes, Nombre, Producto, Moneda, Saldo Inicial, Saldo en Libros, …, Fecha
 *                  (Fecha is the opening balance's date: the last day of the previous month)
 *   Detalle de Estado Bancario   date, reference, code, description, debit, credit, balance
 *   Resumen de Estado Bancario   counts and totals per code, then "Total"
 * Fields are separated by a comma and a space, so a thousands comma inside a number is not a split.
 * The reference is not always unique (TF rows show 99999); such rows fall back to date + amount + text.
 */

const DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function fields(line: string): string[] {
  return line.split(/,\s/).map((f) => f.trim().replace(/,$/, '').trim());
}

function iso(s: string): string {
  const m = DATE.exec(s.trim());
  if (!m) throw new Error(`Not a date: "${s}"`);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function money(s: string): number {
  const t = s.trim();
  if (!isAmount(t)) throw new Error(`Not an amount: "${s}"`);
  return parseAmount(t);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthEnd(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function detect(text: string): boolean {
  return text.includes('Detalle de Estado Bancario') && text.includes('Saldo en Libros') && text.includes('Número de Clientes');
}

function parse(text: string, meta: { downloadedOn: string }): ParsedStatement[] {
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/);

  const headerIdx = lines.findIndex((l) => l.startsWith('Número de Clientes'));
  if (headerIdx < 0) throw new Error('Account line not found');
  const header = fields(lines[headerIdx]);
  const values = fields(lines[headerIdx + 1] ?? '');
  const col = (name: string) => values[header.indexOf(name)] ?? '';

  const accountNumber = col('Producto');
  const currencyText = col('Moneda').toUpperCase();
  const currency: Currency = currencyText === 'QTZ' || currencyText === 'GTQ' ? 'GTQ' : currencyText === 'USD' ? 'USD' : (() => {
    throw new Error(`Unknown currency "${currencyText}"`);
  })();
  const opening = money(col('Saldo Inicial'));
  const closing = money(col('Saldo en Libros'));
  // "Fecha" is not reliably the opening balance's date: a mid-November download said 31/10, while
  // the full November report downloaded on 7 Dec said 30/11 with the same November rows. The rows
  // decide the month; the header date is only a fallback for a file with no rows.
  const headerDate = iso(col('Fecha'));

  const detailIdx = lines.findIndex((l) => l.trim() === 'Detalle de Estado Bancario');
  const rows: StandardRow[] = [];
  for (let i = detailIdx + 2; i < lines.length && lines[i].trim() !== ''; i++) {
    const [date, ref, code, description, debit, credit, balance] = fields(lines[i]);
    if (!DATE.test(date ?? '')) continue;
    const amount = money(credit) - money(debit);
    const bankRef = !ref || /^9+$/.test(ref) ? null : `${code}-${ref}`;
    const upper = (description ?? '').toUpperCase();
    rows.push({
      date: iso(date),
      postingDate: null,
      description,
      merchantKey: merchantKey(description),
      amount,
      balance: money(balance),
      bankRef,
      currency,
      // Savings interest and the tax withheld on it: income, net of tax (SDD §7, as for the fund).
      hint: /^INTERESES\b/.test(upper) ? 'interest' : /^RETENCION IMPUESTO/.test(upper) ? 'interest_tax' : null,
      installment: null,
    });
  }

  let declared: ParsedStatement['declared'] = null;
  const totalLine = lines.find((l) => fields(l)[0] === 'Total');
  if (totalLine) {
    const [, debitCount, debitTotal, creditCount, creditTotal] = fields(totalLine);
    declared = { debitCount: Number(debitCount), debitTotal: money(debitTotal), creditCount: Number(creditCount), creditTotal: money(creditTotal) };
  } else {
    warnings.push('Resumen de Estado Bancario totals not found');
  }

  // The month is the rows' month (the opening balance is that month's first). It covers up to the
  // download, within that month: a download after the month ended covers the whole month (SDD R11).
  const months = new Set(rows.map((r) => r.date.slice(0, 7)));
  if (months.size > 1) warnings.push(`Rows span ${months.size} months (${[...months].sort().join(', ')})`);
  const firstRow = rows.reduce((min, r) => (r.date < min ? r.date : min), rows[0]?.date ?? '');
  const periodStart = firstRow ? `${firstRow.slice(0, 7)}-01` : addDays(headerDate, 1);
  const lastRow = rows.reduce((max, r) => (r.date > max ? r.date : max), periodStart);
  let periodEnd = meta.downloadedOn < monthEnd(periodStart) ? meta.downloadedOn : monthEnd(periodStart);
  if (periodEnd < lastRow) {
    warnings.push(`File date ${meta.downloadedOn} is before its last row (${lastRow}); coverage ends at the last row`);
    periodEnd = lastRow;
  }

  return [
    {
      profileKey: bacSavingsCsv.key,
      institutionKey: bacSavingsCsv.institutionKey,
      docType: 'movements',
      accountNumber,
      currency,
      periodStart,
      periodEnd,
      opening,
      closing,
      declared,
      rows,
      warnings,
    },
  ];
}

export const bacSavingsCsv: CsvAdapter = {
  key: 'bac_savings_csv_v1',
  institutionKey: 'bac',
  accountType: 'savings',
  label: 'BAC Credomatic — Transacciones del mes (CSV)',
  detect,
  parse,
};

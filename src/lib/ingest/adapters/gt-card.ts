import { isAmount, parseAmount } from '../../money';
import { groupLines } from '../lines';
import { installmentOf, merchantKey } from '../normalize';
import type { Adapter, Currency, Line, PageText, ParsedStatement, StandardRow, TextItem } from '../types';

/**
 * Banco G&T Continental, credit card statement (PDF, one cut-off cycle, Quetzales and Dólares).
 *
 * Layout (from the September to November 2026 samples):
 *   summary   SALDO ANTERIOR / +CONSUMOS/DÉBITOS / -PAGOS/CRÉDITOS / +CARGOS Y COMISIONES /
 *             CARGOS BONIFICABLES / SALDO TOTAL, with a Q column and a $ column
 *   payment   FECHA DE CORTE, FECHA MÁXIMA DE PAGO, PAGO CONTADO (Q and $)
 *   rows      purchase date dd-mm-yyyy | posting date dd-MMM-yyyy or dd-mm-yyyy | description |
 *             debit (purchases) or credit (payments), told apart by position
 *   blocks    the Quetzales rows end at "Sub - total Quetzales", the Dólares rows at "Sub - total Dólares"
 *
 * Signs follow the ledger: the card balance is a debt, so it is negative; purchases are negative and
 * payments positive. The waivable charge (cargos bonificables) is added as a row on the cut-off date
 * so the ledger closes at the total balance (SDD section 5, card waivable interest).
 */

const MONTHS: Record<string, number> = {
  JAN: 1, ENE: 1, FEB: 2, MAR: 3, APR: 4, ABR: 4, MAY: 5, JUN: 6, JUL: 7,
  AUG: 8, AGO: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DEC: 12, DIC: 12,
};
const DATE_NUM = /^(\d{2})-(\d{2})-(\d{4})$/;
const DATE_MON = /^(\d{2})-([A-Z]{3})-(\d{4})$/;

/** Right edge beyond this share of the page width means the credit (payments) column: debit ~0.74, credit ~0.89. */
const CREDIT_EDGE = 0.81;

function toIso(s: string): string | null {
  const t = s.trim().toUpperCase();
  let m = DATE_NUM.exec(t);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = DATE_MON.exec(t);
  if (m && MONTHS[m[2]]) return `${m[3]}-${String(MONTHS[m[2]]).padStart(2, '0')}-${m[1]}`;
  return null;
}

/** "- 2.95" (a credit balance) and "1,720.92" both parse. */
function amountOf(s: string): number | null {
  const t = s.trim().replace(/^-\s+/, '-');
  return isAmount(t) ? parseAmount(t) : null;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function minusOneMonth(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1));
  const last = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 0)).getUTCDate();
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** The first amount on a summary line whose left edge falls inside [from, to). */
function amountIn(line: Line | undefined, from: number, to: number): number | null {
  if (!line) return null;
  for (const i of line.items) {
    if (i.x >= from && i.x < to) {
      const a = amountOf(i.str);
      if (a !== null) return a;
    }
  }
  return null;
}

/** A date printed near a label: same height within a few points, to its right. */
function dateNear(items: TextItem[], label: string): string | null {
  const l = items.find((i) => i.str.trim() === label);
  if (!l) return null;
  const candidates = items
    .filter((i) => i.x > l.x && Math.abs(i.y - l.y) < 6 && toIso(i.str))
    .sort((a, b) => Math.abs(a.y - l.y) - Math.abs(b.y - l.y));
  return candidates.length ? toIso(candidates[0].str) : null;
}

function detect(pages: PageText[]): boolean {
  if (pages.length === 0) return false;
  const text = groupLines(pages[0]).map((l) => l.text).join('\n');
  return text.includes('ESTADO DE CUENTA - TARJETA') && text.includes('RESUMEN DE ESTADO DE CUENTA') && text.includes('FECHA DE CORTE');
}

function parse(pages: PageText[]): ParsedStatement[] {
  const warnings: string[] = [];
  const first = groupLines(pages[0]);
  const lineStarting = (label: string) => first.find((l) => l.items[0]?.str.trim() === label);

  // Summary columns: Q values start around x 195-215, $ values around x 255-280 (left block);
  // the payment block on the right holds Q around x 445-475 and $ around x 520-540.
  const summary = (label: string) => {
    const line = lineStarting(label);
    return { GTQ: amountIn(line, 150, 240), USD: amountIn(line, 240, 300) };
  };
  const previous = summary('SALDO ANTERIOR');
  const purchases = summary('+CONSUMOS/DÉBITOS');
  const payments = summary('-PAGOS/CRÉDITOS');
  const charges = summary('+CARGOS Y COMISIONES');
  const waivable = summary('CARGOS BONIFICABLES');
  const total = summary('SALDO TOTAL');
  const payLine = first.find((l) => l.text.includes('PAGO CONTADO'));
  const payInFull = { GTQ: amountIn(payLine, 420, 500), USD: amountIn(payLine, 500, 570) };

  const cut = dateNear(pages[0].items, 'FECHA DE CORTE');
  const due = dateNear(pages[0].items, 'FECHA MÁXIMA DE PAGO');
  if (!cut) throw new Error('Cut-off date (FECHA DE CORTE) not found');
  const periodStart = addDays(minusOneMonth(cut), 1);

  const cardLine = first.find((l) => /\d{4}-\d{2}XX-XXXX-\d{4}/.test(l.text));
  const cardNumber = cardLine ? /\d{4}-\d{2}XX-XXXX-(\d{4})/.exec(cardLine.text)![1] : '';
  if (!cardNumber) warnings.push('Card number not found');

  // Rows, assigned to a currency when their block's "Sub - total" line closes.
  const rows: Record<Currency, StandardRow[]> = { GTQ: [], USD: [] };
  const subtotals: Partial<Record<Currency, { debit: number; credit: number }>> = {};
  let pending: StandardRow[] = [];

  for (const page of pages) {
    for (const line of groupLines(page)) {
      const items = line.items;
      if (line.text.startsWith('Sub - total')) {
        const currency: Currency | null = line.text.includes('Quetzales') ? 'GTQ' : line.text.includes('Dólares') ? 'USD' : null;
        if (!currency) continue;
        const amounts = items.map((i) => ({ i, a: amountOf(i.str) })).filter((x) => x.a !== null);
        const debit = amounts.find((x) => (x.i.x + x.i.w) / page.width <= CREDIT_EDGE)?.a ?? 0;
        const credit = amounts.find((x) => (x.i.x + x.i.w) / page.width > CREDIT_EDGE)?.a ?? 0;
        subtotals[currency] = { debit: debit!, credit: credit! };
        for (const r of pending) r.currency = currency;
        rows[currency].push(...pending);
        pending = [];
        continue;
      }

      if (items.length < 4) continue;
      const purchase = DATE_NUM.test(items[0].str.trim()) && items[0].x < 130 ? toIso(items[0].str) : null;
      const posting = purchase ? toIso(items[1].str) : null;
      const last = items[items.length - 1];
      const abs = amountOf(last.str);
      if (!purchase || !posting || abs === null) continue;

      const descItems = items.slice(2, -1).filter((i) => !/^[Q$]$/.test(i.str.trim()));
      // The currency marker is a column of its own, but is sometimes glued to the text ("APPLEPAYQ").
      const description = descItems
        .map((i) => i.str.trim())
        .join(' ')
        .replace(/(APPLEPAY|GTM|\s)\s?[Q$]$/, '$1')
        .trim();
      const isCredit = (last.x + last.w) / page.width > CREDIT_EDGE;
      const upper = description.toUpperCase();

      pending.push({
        date: purchase,
        postingDate: posting,
        description,
        merchantKey: merchantKey(description),
        amount: isCredit ? abs : -abs,
        balance: null,
        bankRef: null,
        currency: 'GTQ', // set when the block closes
        hint: upper.startsWith('CREDITO P/CARGOS BONIFICABLES') ? 'waivable_credit' : null,
        installment: installmentOf(description),
      });
    }
  }
  if (pending.length) warnings.push(`${pending.length} rows after the last "Sub - total" line were ignored`);

  const statements: ParsedStatement[] = [];
  for (const currency of ['GTQ', 'USD'] as const) {
    const prev = previous[currency];
    const tot = total[currency];
    if (prev === null || tot === null) {
      warnings.push(`${currency}: summary not found`);
      continue;
    }
    const list = rows[currency];
    const w = waivable[currency] ?? 0;
    if (w !== 0) {
      list.push({
        date: cut,
        postingDate: cut,
        description: 'CARGOS BONIFICABLES',
        merchantKey: 'CARGOS BONIFICABLES',
        amount: -w,
        balance: null,
        bankRef: null,
        currency,
        hint: 'waivable_charge',
        installment: null,
      });
    }
    const c = charges[currency] ?? 0;
    if (c !== 0) warnings.push(`${currency}: "+CARGOS Y COMISIONES" is ${c / 100}; check that a row carries it`);

    const st = subtotals[currency];
    if (st && purchases[currency] !== null && st.debit !== purchases[currency]) {
      warnings.push(`${currency}: rows subtotal ${st.debit / 100} differs from the summary's purchases ${purchases[currency]! / 100}`);
    }
    if (st && payments[currency] !== null && st.credit !== payments[currency]) {
      warnings.push(`${currency}: rows subtotal ${st.credit / 100} differs from the summary's payments ${payments[currency]! / 100}`);
    }

    statements.push({
      profileKey: gtCard.key,
      institutionKey: gtCard.institutionKey,
      docType: 'statement',
      accountNumber: cardNumber,
      currency,
      periodStart,
      periodEnd: cut,
      // The bank prints the debt as positive; the ledger stores it negative (0 - x avoids -0).
      opening: 0 - prev,
      closing: 0 - tot,
      declared: {
        creditCount: null,
        debitCount: null,
        creditTotal: payments[currency] ?? 0,
        debitTotal: (purchases[currency] ?? 0) + w,
      },
      payInFull: payInFull[currency],
      dueDate: due,
      rows: list,
      warnings: [...warnings],
    });
  }
  return statements;
}

export const gtCard: Adapter = {
  key: 'gt_card_pdf_v1',
  institutionKey: 'gt_continental',
  accountType: 'credit_card',
  label: 'G&T Continental — Tarjeta de crédito (PDF)',
  detect,
  parse,
};

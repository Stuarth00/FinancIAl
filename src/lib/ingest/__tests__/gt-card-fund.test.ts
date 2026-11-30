import { describe, expect, it } from 'vitest';
import { detectAdapter } from '../adapters';
import { gtCard } from '../adapters/gt-card';
import { gtFund } from '../adapters/gt-fund';
import { validateStatement } from '../validate';
import type { PageText, TextItem } from '../types';

/** Synthetic statements with the real layouts' positions and invented merchants. */
function page(n: number, build: (add: (str: string, x: number, y: number, w?: number) => void) => void): PageText {
  const items: TextItem[] = [];
  build((str, x, y, w = str.length * 4.4) => items.push({ str, x, y, w }));
  return { page: n, width: 612, height: 792, items };
}
/** Right-aligned amount ending at `right`. */
const ra = (add: (s: string, x: number, y: number, w?: number) => void, s: string, right: number, y: number) =>
  add(s, right - s.length * 4.4, y, s.length * 4.4);

describe('G&T card adapter', () => {
  // Quetzales: previous 1,000.00 + purchases 150.50 - payments 1,020.00 (incl. waivable credit 20.00) + waivable 12.34 = 142.84
  // Dólares: previous credit balance - 2.95 + 50.00 - 47.05 = 0.00
  const p1 = page(1, (add) => {
    add('ESTADO DE CUENTA - TARJETA MASTER CARD INTERNACIONAL', 47.7, 38);
    add('RESUMEN DE ESTADO DE CUENTA', 101.1, 177);
    add('09-SEP-2026', 472.4, 192);
    add('FECHA DE CORTE', 336, 194);
    add('SALDO ANTERIOR', 68.8, 204); add('1,000.00', 198.5, 204); add('- 2.95', 264.3, 204); add('2.95', 269.2, 204);
    add('FECHA MÁXIMA DE PAGO', 336, 206); add('04-OCT-2026', 473.1, 206);
    add('+CONSUMOS/DÉBITOS', 64.6, 216); add('150.50', 200.4, 216); add('50.00', 260.2, 216);
    add('-PAGOS/CRÉDITOS', 66.4, 227); add('1,020.00', 198, 227); add('47.05', 263.1, 227);
    add('+CARGOS Y COMISIONES', 65.1, 238); add('0.00', 209.2, 238); add('0.00', 268.4, 238);
    add('CARGOS BONIFICABLES', 69.1, 250); add('12.34', 206.2, 250); add('0.00', 268.4, 250);
    add('PAGO CONTADO', 336, 263); add('130.50', 456.1, 263); add('0.00', 533.2, 263);
    add('SALDO TOTAL', 70.3, 272); add('142.84', 199.5, 272); add('0.00', 267.2, 272);
    add('5183-22XX-XXXX-1111', 55.4, 662); add('PERSONA PRUEBA', 144.5, 662);
    add('08-08-2026', 77.7, 671); add('10-AUG-2026', 180.4, 671); add('CAFE INVENTADO\\ZONA 1 APPLEPAYQ', 242.6, 671); ra(add, '30.50', 450, 671);
  });
  const p2 = page(2, (add) => {
    add('05-09-2026', 86.2, 72); add('05-09-2026', 182, 72); add('CP001 001/006TIENDA INVENTADA\\16 CALLE', 240.7, 72); add('Q', 401.8, 72); ra(add, '120.00', 450, 72);
    add('30-08-2026', 86, 81); add('30-AUG-2026', 177.8, 81); add('PAGO POR INTERNET', 240.7, 81); add('Q', 505.5, 81); ra(add, '1,000.00', 545, 81);
    add('09-09-2026', 86.1, 89); add('09-09-2026', 181.8, 89); add('CREDITO P/CARGOS BONIFICABLES', 240.7, 89); add('Q', 505.5, 89); ra(add, '20.00', 545, 89);
    add('Sub - total Quetzales', 240.7, 98); add('Q', 401.8, 98); ra(add, '150.50', 450, 98); add('Q', 505.5, 98); ra(add, '1,020.00', 545, 98);
    add('5183-22XX-XXXX-1111', 60.7, 115); add('PERSONA PRUEBA', 150, 115);
    add('20-08-2026', 86.4, 124); add('21-AUG-2026', 180.4, 124); add('SERVICIO INVENTADO\\USA', 240.7, 124); add('$', 402.2, 124); ra(add, '50.00', 450, 124);
    add('30-08-2026', 86, 132); add('30-AUG-2026', 177.8, 132); add('PAGO INTERNET MON. CRUZADA', 240.7, 132); add('$', 505.9, 132); ra(add, '47.05', 545, 132);
    add('Sub - total Dólares', 240.7, 141); add('$', 402.2, 141); ra(add, '50.00', 450, 141); add('$', 505.9, 141); ra(add, '47.05', 545, 141);
  });

  it('detects the card layout and returns one statement per currency', () => {
    expect(detectAdapter([p1, p2])?.key).toBe('gt_card_pdf_v1');
    const [q, d] = gtCard.parse([p1, p2]);
    expect(q.currency).toBe('GTQ');
    expect(d.currency).toBe('USD');
    expect(q.periodStart).toBe('2026-08-10');
    expect(q.periodEnd).toBe('2026-09-09');
    expect(q.dueDate).toBe('2026-10-04');
    expect(q.payInFull).toBe(13050);
    expect(q.accountNumber).toBe('1111');
  });

  it('stores the debt as negative, adds the waivable charge, and reconciles each currency', () => {
    const [q, d] = gtCard.parse([p1, p2]);
    expect(q.opening).toBe(-100000);
    expect(q.closing).toBe(-14284);
    expect(d.opening).toBe(295);
    expect(d.closing).toBe(0);
    expect(q.rows.map((r) => [r.amount, r.hint ?? null])).toEqual([
      [-3050, null],
      [-12000, null],
      [100000, null],
      [2000, 'waivable_credit'],
      [-1234, 'waivable_charge'],
    ]);
    expect(validateStatement(q).ok).toBe(true);
    expect(validateStatement(d).ok).toBe(true);
    expect(q.warnings).toEqual([]);
  });

  it('keeps both dates, strips the glued currency marker and reads installments', () => {
    const [q] = gtCard.parse([p1, p2]);
    expect(q.rows[0]).toMatchObject({ date: '2026-08-08', postingDate: '2026-08-10', merchantKey: 'CAFE INVENTADO' });
    expect(q.rows[0].description.endsWith('APPLEPAY')).toBe(true);
    expect(q.rows[1]).toMatchObject({ merchantKey: 'TIENDA INVENTADA', installment: { n: 1, total: 6 } });
  });
});

describe('G&T fund adapter', () => {
  const p = page(1, (add) => {
    add('PERSONA PRUEBA', 318.6, 49);
    add('06-28-0000001-4', 416.4, 107);
    add('FONDO DE AHORRO', 49, 232);
    add('01/07/2026', 418, 288); add('30/09/2026', 516.9, 288);
    add('DÉBITO A CUENTA', 175.4, 333); add('SALDO', 380.3, 333); add('ANTERIOR', 420, 333); add('1,000.00', 499.2, 333);
    add('Q', 360.3, 429); add('Q', 438.8, 429); add('Q', 518.8, 429);
    add('15/07/2026', 51, 441); add('CAPITALIZACION', 136.6, 441); add('INV.', 208.6, 441); add('PERIODICA', 232.6, 441); ra(add, '500.00', 485, 441); ra(add, '1,500.00', 565, 441);
    add('31/07/2026', 51, 449); add('CAPITALIZACION', 136.6, 449); add('DE', 208.6, 449); add('INTERESES', 223, 449); ra(add, '10.00', 485, 449); ra(add, '1,510.00', 565, 449);
    add('31/07/2026', 51, 456); add('I.S.R.', 136.6, 456); add('S/INT.', 170.2, 456); add('CAPITALIZADOS', 203.8, 456); ra(add, '1.00', 413, 456); ra(add, '1,509.00', 565, 456);
    add('Q', 503.3, 691); add('1,509.00', 526.7, 691);
  });

  it('reads period, balances and signs, and tags interest and ISR', () => {
    expect(detectAdapter([p])?.key).toBe('gt_fund_pdf_v1');
    const [s] = gtFund.parse([p]);
    expect(s).toMatchObject({ periodStart: '2026-07-01', periodEnd: '2026-09-30', opening: 100000, closing: 150900, currency: 'GTQ' });
    expect(s.rows.map((r) => [r.amount, r.hint ?? null])).toEqual([
      [50000, null],
      [1000, 'interest'],
      [-100, 'interest_tax'],
    ]);
    expect(validateStatement(s).ok).toBe(true);
    expect(s.warnings).toEqual([]);
  });
});

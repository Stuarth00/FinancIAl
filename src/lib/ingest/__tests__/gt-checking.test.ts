import { describe, expect, it } from 'vitest';
import { gtChecking } from '../adapters/gt-checking';
import { detectAdapter, last4Of } from '../adapters';
import { validateStatement } from '../validate';
import { merchantKey, installmentOf } from '../normalize';
import { parseAmount, centsToDecimal, decimalToCents } from '../../money';
import type { PageText, TextItem } from '../types';

/**
 * Synthetic G&T checking statement: same positions as the real layout, invented people and merchants.
 * Page 1 uses 12pt rows; page 2 uses the smaller font with shifted columns, like the real file.
 */
type Row = { day: string; channel: string; ref: string; desc: string[]; amount: string; credit: boolean; balance: string };

function page1(rows: Row[], summary: { opening: string; closing: string; cc: number; dc: number; ct: string; dt: string }): PageText {
  const items: TextItem[] = [];
  const add = (str: string, x: number, y: number, w = str.length * 5) => items.push({ str, x, y, w });
  add('0000-0000000-0', 418.9, 19);
  add('PERSONA DE PRUEBA', 32.3, 129);
  add('Cuenta No.:', 32.3, 138); add('000-0001234-5', 83.8, 138);
  add('Moneda:', 32.3, 147); add('QUETZAL', 83.8, 147);
  add('-OCTUBRE', 247.4, 194); add('2026-', 312.2, 194);
  add('Saldo inicial:', 32.2, 239); add(summary.opening, 144.3, 239); add('Saldo final:', 230.2, 239); add(summary.closing, 342.3, 239); add('Saldo promedio del mes:', 410.2, 239); add('1,000.00', 567.3, 239);
  add('No. de créditos', 32.2, 248); add(String(summary.cc), 171.6, 248); add('No. de débitos', 230.2, 248); add(String(summary.dc), 365, 248);
  add('Valor créditos:', 32.2, 257); add(summary.ct, 144.3, 257); add('Valor débitos:', 230.2, 257); add(summary.dt, 337.7, 257);
  add('Saldo Anterior', 156.3, 337); add(summary.opening, 575.1, 337, 30);
  rows.forEach((r, i) => {
    const y = 348 + i * 12;
    add(r.day, 11.9, y); add(r.channel, 31.3, y); add(r.ref, 115.9, y); add(r.desc[0], 157.7, y);
    if (r.desc[1]) add(r.desc[1], 234.3, y);
    // Right-aligned amounts: debit column ends near 493, credit near 550, balance near 605.
    const w = r.amount.length * 4.4;
    add(r.amount, (r.credit ? 550 : 493) - w, y, w);
    const bw = r.balance.length * 4.4;
    add(r.balance, 605 - bw, y, bw);
  });
  add('Página 1', 48.8, 757);
  return { page: 1, width: 612, height: 792, items };
}

function page2(rows: Row[]): PageText {
  const items: TextItem[] = [];
  const add = (str: string, x: number, y: number, w = str.length * 4) => items.push({ str, x, y, w });
  add('PERSONA DE PRUEBA', 36.3, 140);
  add('Cuenta No.:', 36.3, 157); add('000-0001234-5', 87.8, 157);
  add('-OCTUBRE', 264.9, 197); add('2026-', 324.4, 197);
  rows.forEach((r, i) => {
    const y = 251 + i * 7;
    add(r.day, 9.4, y); add(r.channel, 31.6, y); add(r.ref, 120.9, y); add(r.desc[0], 159.8, y);
    if (r.desc[1]) add(r.desc[1], 222, y);
    const w = r.amount.length * 4.4;
    add(r.amount, (r.credit ? 555 : 496) - w, y, w);
    const bw = r.balance.length * 4.4;
    add(r.balance, 612 - bw, y, bw);
  });
  add('Pagina 2', 50.4, 752);
  return { page: 2, width: 612, height: 792, items };
}

const rowsP1: Row[] = [
  { day: '01', channel: 'Compensacion G', ref: '10000001', desc: ['CREDITO ACH PERSONAUNO'], amount: '40.00', credit: true, balance: '1,040.00' },
  { day: '01', channel: 'Departamento 5', ref: '600001', desc: ['CAFE INVENTADO\\ZONA 10 CIUDAD'], amount: '30.91', credit: false, balance: '1,009.09' },
  { day: '06', channel: 'Departamento 5', ref: '190001', desc: ['CAJERO INVENTADO 2', 'GUATEMALA'], amount: '300.00', credit: false, balance: '709.09' },
  { day: '15', channel: 'Compensacion G', ref: '50000001', desc: ['CREDITO ACH PERSONADOS'], amount: '4,488.02', credit: true, balance: '5,197.11' },
];
const rowsP2: Row[] = [
  { day: '29', channel: 'Cob.Cta.Ajena', ref: '246001', desc: ['Pago Tarjeta Master Card'], amount: '3,920.93', credit: false, balance: '1,276.18' },
  { day: '31', channel: 'Departamento 5', ref: '600002', desc: ['CAFE INVENTADO\\ZONA 10 CIUDAD'], amount: '30.91', credit: false, balance: '1,245.27' },
];
const summary = { opening: '1,000.00', closing: '1,245.27', cc: 2, dc: 4, ct: '4,528.02', dt: '4,282.75' };

describe('G&T checking adapter', () => {
  const pages = [page1(rowsP1, summary), page2(rowsP2)];

  it('detects the layout', () => {
    expect(detectAdapter(pages)?.key).toBe('gt_checking_pdf_v1');
    expect(gtChecking.detect([{ page: 1, width: 612, height: 792, items: [{ str: 'otro banco', x: 1, y: 1, w: 1 }] }])).toBe(false);
  });

  it('reads header, rows and signs across both page layouts', () => {
    const s = gtChecking.parse(pages)[0];
    expect(s.periodStart).toBe('2026-10-01');
    expect(s.periodEnd).toBe('2026-10-31');
    expect(s.currency).toBe('GTQ');
    expect(last4Of(s.accountNumber)).toBe('2345');
    expect(s.rows).toHaveLength(6);
    expect(s.rows.map((r) => r.amount)).toEqual([4000, -3091, -30000, 448802, -392093, -3091]);
    expect(s.rows[2].description).toBe('CAJERO INVENTADO 2 GUATEMALA');
    expect(s.rows[2].merchantKey).toBe('CAJERO INVENTADO 2');
    expect(s.rows[1].merchantKey).toBe('CAFE INVENTADO');
    expect(s.rows[4].date).toBe('2026-10-29');
    expect(s.rows[4].bankRef).toBe('246001');
    expect(s.warnings).toEqual([]);
  });

  it('reconciles a correct statement', () => {
    const v = validateStatement(gtChecking.parse(pages)[0]);
    expect(v.ok).toBe(true);
    expect(v.difference).toBe(0);
  });

  it('flags a statement whose rows do not add up', () => {
    const broken = [page1(rowsP1, { ...summary, closing: '1,245.28' }), page2(rowsP2)];
    const v = validateStatement(gtChecking.parse(broken)[0]);
    expect(v.ok).toBe(false);
    expect(v.difference).toBe(1);
    expect(v.checks.find((c) => c.name === 'opening_plus_rows_equals_closing')?.ok).toBe(false);
  });

  it('warns when a row breaks the running balance', () => {
    const bad = rowsP2.map((r, i) => (i === 0 ? { ...r, balance: '1,276.19' } : r));
    const s = gtChecking.parse([page1(rowsP1, summary), page2(bad)])[0];
    expect(s.warnings.some((w) => w.includes('running balance breaks'))).toBe(true);
    expect(validateStatement(s).ok).toBe(false);
  });
});

describe('money', () => {
  it('parses and formats without floats', () => {
    expect(parseAmount('9,268.34')).toBe(926834);
    expect(parseAmount('-2.95')).toBe(-295);
    expect(parseAmount('0.10')).toBe(10);
    expect(() => parseAmount('9.268,34')).toThrow();
    expect(centsToDecimal(-295)).toBe('-2.95');
    expect(centsToDecimal(926834)).toBe('9268.34');
    expect(decimalToCents('9268.3')).toBe(926830);
    expect(decimalToCents('-0.05')).toBe(-5);
  });
});

describe('merchant keys', () => {
  it('cleans card and checking descriptions', () => {
    expect(merchantKey('SUPER LA TORRE ATANASI\\DIAGONAL 19- APPLEPAYQ')).toBe('SUPER LA TORRE ATANASI');
    expect(merchantKey('PEDIDOSYA FOOD\\19 CALLE 11-73 Z10\\GU GTM Q')).toBe('PEDIDOSYA FOOD');
    expect(merchantKey('CP001 001/006MAX LA ESTACION\\16 CALLE EN')).toBe('MAX LA ESTACION');
    expect(merchantKey('Pago Tarjeta Master Card')).toBe('PAGO TARJETA MASTER CARD');
    // A per-charge ID is not part of the merchant; codes that are the whole name or mid-name stay.
    expect(merchantKey('Spotify P4869A9C59\\Birger Jarlsgata')).toBe('SPOTIFY');
    expect(merchantKey('SPOTIFY P460EE57CF')).toBe('SPOTIFY');
    expect(merchantKey('CAFE BARISTA CB111 EL\\BLV EL NARANJ')).toBe('CAFE BARISTA CB111 EL');
    expect(merchantKey('SG4979PRF9601247')).toBe('SG4979PRF9601247');
    expect(merchantKey('BUDARE MAS 58')).toBe('BUDARE MAS 58');
    // A leading symbol is not part of the name: *TIGO and TIGO are the same merchant.
    expect(merchantKey('*Tigo Guatemala\\Guatemala\\GUATEMALA')).toBe('TIGO GUATEMALA');
    expect(merchantKey('& CAFE SA CC MIRAFLORE')).toBe('CAFE SA CC MIRAFLORE');
    expect(merchantKey('DLC*UBER RIDES\\BURGERWEESHUISPAD 30')).toBe('DLC*UBER RIDES');
    expect(installmentOf('CP001 001/006MAX LA ESTACION')).toEqual({ n: 1, total: 6 });
    expect(installmentOf('PAGO POR INTERNET')).toBeNull();
  });
});

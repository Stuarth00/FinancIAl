import { describe, expect, it } from 'vitest';
import { decodeCsv, detectCsvAdapter } from '../adapters';
import { bacSavingsCsv } from '../adapters/bac-savings-csv';
import { validateStatement } from '../validate';

/** Synthetic BAC "Transacciones del mes": same blocks and separators as the real export, invented data. */
const csv = [
  'Número de Clientes, Nombre, Producto, Moneda, Saldo Inicial, Saldo en Libros, Retenidos y Diferidos, Saldo Disponible, Fecha, STBGAV, STBUNC, Mensaje1, Mensaje2 ',
  '1234567, PERSONA DE PRUEBA, 900001234, QTZ, -10.00, 1,964.01, 0.00, 1964.01, 31/10/2026, 0.00, 0.00, ,  ',
  '',
  'Detalle de Estado Bancario',
  'Fecha de Transacción, Referencia de Transacción, Código de Transacción, Descripción de Transacción, Débito de Transacción, Crédito de Transacción, Balance de Transacción ',
  '05/11/2026, 456000001, MC, ACH DE PERSONA DE PRUEBA , 0.00, 2,000.00, 1990.00 ',
  '09/11/2026, 99999, TF, SEGURO INVENTADO               , 25.99, 0.00, 1964.01 ',
  '',
  'Resumen de Estado Bancario',
  'Código Transacción Totales , Cantidad Débitos Totales, Montos Débitos Totales, Cantidad Créditos Totales, Montos Créditos Totales ',
  'MC, 0, 0.00, 1, 2000.00 ',
  'TF, 1, 25.99, 0, 0.00 ',
  'Total, 1, 25.99, 1, 2000.00 ',
].join('\r\n');

describe('BAC savings CSV adapter', () => {
  it('decodes Windows-1252 and detects the layout', () => {
    const bytes = Uint8Array.from([...csv].map((ch) => (ch === 'ú' ? 0xfa : ch === 'ó' ? 0xf3 : ch === 'é' ? 0xe9 : ch.charCodeAt(0))));
    const text = decodeCsv(bytes);
    expect(text.startsWith('Número de Clientes')).toBe(true);
    expect(detectCsvAdapter(text)?.key).toBe('bac_savings_csv_v1');
  });

  it('reads the account line, rows and totals, and reconciles', () => {
    const [s] = bacSavingsCsv.parse(csv, { downloadedOn: '2026-11-18' });
    expect(s).toMatchObject({ accountNumber: '900001234', currency: 'GTQ', periodStart: '2026-11-01', periodEnd: '2026-11-18', opening: -1000, closing: 196401 });
    expect(s.rows.map((r) => [r.date, r.amount, r.bankRef, r.merchantKey])).toEqual([
      ['2026-11-05', 200000, 'MC-456000001', 'ACH DE PERSONA DE PRUEBA'],
      ['2026-11-09', -2599, null, 'SEGURO INVENTADO'],
    ]);
    expect(validateStatement(s).ok).toBe(true);
  });

  it('takes the month from the rows, not the header date (a full month downloaded later says 30/11)', () => {
    const later = csv
      .replace('31/10/2026, 0.00', '30/11/2026, 0.00')
      .replace('1,964.01, 0.00, 1964.01', '1,964.32, 0.00, 1964.32')
      .replace(
        "09/11/2026, 99999, TF, SEGURO INVENTADO               , 25.99, 0.00, 1964.01 ",
        [
          '09/11/2026, 99999, TF, SEGURO INVENTADO               , 25.99, 0.00, 1964.01 ',
          '30/11/2026, 113061077, 3O, INTERESES                      , 0.00, 0.35, 1964.36 ',
          '30/11/2026, 113061078, 3Q, RETENCION IMPUESTO DEFINITIVO  , 0.04, 0.00, 1964.32 ',
        ].join('\r\n'),
      )
      .replace('Total, 1, 25.99, 1, 2000.00', 'Total, 2, 26.03, 2, 2000.35');
    const [s] = bacSavingsCsv.parse(later, { downloadedOn: '2026-12-07' });
    expect(s).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-11-30', opening: -1000, closing: 196432 });
    expect(s.rows.map((r) => r.hint ?? null)).toEqual([null, null, 'interest', 'interest_tax']);
    expect(validateStatement(s).ok).toBe(true);
  });

  it('covers the month only up to the download, and never past the month', () => {
    expect(bacSavingsCsv.parse(csv, { downloadedOn: '2026-12-02' })[0].periodEnd).toBe('2026-11-30');
    const early = bacSavingsCsv.parse(csv, { downloadedOn: '2026-11-07' })[0];
    expect(early.periodEnd).toBe('2026-11-09');
    expect(early.warnings.length).toBe(1);
  });
});

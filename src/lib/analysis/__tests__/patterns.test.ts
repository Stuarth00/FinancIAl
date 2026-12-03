import { describe, expect, it } from 'vitest';
import { antSpends, cashByMonth, median, recurringCharges, unusualMonth, type Row } from '../patterns';

let n = 0;
const r = (date: string, amount: number, over: Partial<Row> = {}): Row => ({
  id: `t${++n}`,
  accountId: 'checking',
  date,
  amount,
  kind: amount < 0 ? 'expense' : 'income',
  categoryId: 'coffee',
  group: 'discretionary',
  merchant: 'CAFE INVENTADO',
  description: 'CAFE INVENTADO',
  account: 'Monetaria',
  installment: false,
  hint: null,
  ...over,
});

describe('ant-spends', () => {
  const rows = [
    ...[1, 3, 8, 15, 22].map((d) => r(`2026-10-${String(d).padStart(2, '0')}`, -3000, { merchant: 'UBER', categoryId: 'ride' })), // 5 × Q30
    r('2026-10-02', -9000, { merchant: 'UBER', categoryId: 'ride' }), // above the ceiling: not small
    ...[4, 9, 14].map((d) => r(`2026-10-${String(d).padStart(2, '0')}`, -2000, { merchant: 'CAFE A' })), // 3 at one café…
    r('2026-10-20', -1500, { merchant: 'CAFE B' }), // …1 at another: 4 small coffees by category
    ...[5, 6, 7, 10].map((d) => r(`2026-10-${String(d).padStart(2, '0')}`, -2500, { merchant: 'LA TORRE', group: 'essential', categoryId: 'groceries' })), // essential: never ant
    r('2026-10-11', -100000, { merchant: 'ZARA', categoryId: 'shopping' }),
    r('2026-09-11', -3000, { merchant: 'UBER', categoryId: 'ride' }), // another month
  ];

  it('finds merchant habits first, then category habits from what is left; essentials never', () => {
    const a = antSpends(rows, '2026-10', 7500);
    expect(a.habits.map((h) => [h.type, h.key, h.count, h.total])).toEqual([
      ['merchant', 'UBER', 5, 15000],
      ['category', 'coffee', 4, 7500],
    ]);
    expect(a.habits[0]).toMatchObject({ average: 3000, yearly: 180000 });
    expect(a.habits[0].transactionIds).toHaveLength(5);
  });

  it('reports the share of discretionary spending and the top habits', () => {
    const a = antSpends(rows, '2026-10', 7500);
    expect(a.discretionaryTotal).toBe(15000 + 9000 + 7500 + 100000);
    expect(a.antTotal).toBe(22500);
    expect(a.share).toBeCloseTo(22500 / 131500);
    expect(a.top.map((h) => h.key)).toEqual(['UBER', 'coffee']);
  });
});

describe('recurring charges', () => {
  const rows = [
    r('2026-08-25', -7633, { merchant: 'SPOTIFY', categoryId: 'subs' }),
    r('2026-09-25', -7641, { merchant: 'SPOTIFY', categoryId: 'subs' }),
    r('2026-10-26', -7650, { merchant: 'SPOTIFY', categoryId: 'subs' }),
    r('2026-09-04', -4000, { merchant: 'SEGUROS' }),
    r('2026-10-04', -4000, { merchant: 'SEGUROS' }),
    r('2026-11-05', -4800, { merchant: 'SEGUROS' }), // +20%: a price change
    ...['08-01', '08-03', '08-09', '08-20', '09-02', '09-05'].map((d) => r(`2026-${d}`, -2600, { merchant: 'UBER' })),
    r('2026-09-05', -21583, { merchant: 'MAX', installment: true }),
    r('2026-10-05', -21583, { merchant: 'MAX', installment: true }),
    r('2026-11-05', -21583, { merchant: 'MAX', installment: true }),
    r('2026-08-08', -1000, { merchant: 'VISTARES' }),
    r('2026-09-29', -1000, { merchant: 'VISTARES' }),
    r('2026-10-11', -1000, { merchant: 'VISTARES' }),
  ];

  it('finds monthly charges of a steady amount, not frequent purchases, installments or irregular ones', () => {
    const found = recurringCharges(rows, '2026-11-20');
    expect(found.map((x) => x.merchant).sort()).toEqual(['SEGUROS', 'SPOTIFY']);
    const spotify = found.find((x) => x.merchant === 'SPOTIFY')!;
    expect(spotify).toMatchObject({ amount: 7650, count: 3, priceChange: null, stale: false });
    expect(spotify.cadenceDays).toBeGreaterThanOrEqual(30);
    expect(spotify.transactionIds).toHaveLength(3);
  });

  it('flags a price change above 3%, and a charge not seen for two cycles', () => {
    const seguros = recurringCharges(rows, '2026-11-20').find((x) => x.merchant === 'SEGUROS')!;
    expect(seguros.priceChange).toEqual({ from: 4000, to: 4800, date: '2026-11-05' });
    expect(recurringCharges(rows, '2027-02-20').find((x) => x.merchant === 'SPOTIFY')?.stale).toBe(true);
  });
});

describe('unusual months', () => {
  const months = ['2026-06', '2026-07', '2026-08', '2026-09'];
  const rows = [
    ...[10000, 12000, 11000].map((v, i) => r(`${months[i]}-10`, -v, { categoryId: 'delivery' })),
    r('2026-09-10', -30000, { categoryId: 'delivery' }),
    ...[5000, 5000, 5000].map((v, i) => r(`${months[i]}-12`, -v, { categoryId: 'phone' })),
    r('2026-09-12', -5200, { categoryId: 'phone' }), // +4% on a flat past: under the 10% margin
  ];

  it('flags a category above median + 2 × MAD of the complete months before', () => {
    const u = unusualMonth(rows, '2026-09', new Set(months));
    expect(u.status).toBe('ok');
    expect(u.findings.map((f) => [f.bucket, f.total, f.median, f.mad])).toEqual([['delivery', 30000, 11000, 1000]]);
    expect(u.findings[0].threshold).toBe(13000);
    expect(u.findings[0].transactionIds).toHaveLength(1);
  });

  it('needs 4 complete months, and the month itself complete', () => {
    expect(unusualMonth(rows, '2026-09', new Set(['2026-08', '2026-09']))).toMatchObject({ status: 'not_enough_months', monthsAvailable: 2 });
    expect(unusualMonth(rows, '2026-09', new Set(months.slice(0, 3)))).toMatchObject({ status: 'month_incomplete' });
  });

  it('computes medians', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('unitemized cash', () => {
  it('splits each month into withdrawn, logged and unlogged cash, with their movements', () => {
    const rows = [
      r('2026-10-20', -5000, { accountId: 'wallet', categoryId: 'groceries' }),
      r('2026-10-06', -45000, { accountId: 'wallet', categoryId: null, hint: 'cash_unitemized' }),
      r('2026-09-19', -50000, { accountId: 'wallet', categoryId: null, hint: 'cash_unitemized' }),
      r('2026-10-07', -9999, { accountId: 'checking' }),
    ];
    const cash = cashByMonth(rows, 'wallet', [
      { id: 'w1', date: '2026-10-06', amount: 30000 },
      { id: 'w2', date: '2026-10-19', amount: 50000 },
      { id: 'w3', date: '2026-09-19', amount: 50000 },
    ]);
    expect(cash.map((c) => [c.month, c.withdrawn, c.itemized, c.unitemized])).toEqual([
      ['2026-10', 80000, 5000, 45000],
      ['2026-09', 50000, 0, 50000],
    ]);
    expect(cash[0].withdrawalIds).toEqual(['w1', 'w2']);
    expect(cash[0].unitemizedIds).toHaveLength(1);
  });
});

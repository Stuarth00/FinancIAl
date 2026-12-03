import { describe, expect, it } from 'vitest';
import { covers, monthRange, monthState, monthlySeries, summarize, trends, type AccountCoverage, type TotalRow } from '../month';

const acct = (over: Partial<AccountCoverage>): AccountCoverage => ({
  accountId: 'a',
  alias: 'Monetaria',
  type: 'checking',
  currency: 'GTQ',
  gates: true,
  openingDate: '2026-08-01',
  dataThrough: '2026-10-31',
  ...over,
});

const row = (month: string, bucket: string, kind: 'expense' | 'income', confirmed: number, provisional = 0): TotalRow => ({
  month,
  bucket,
  categoryId: bucket.length > 20 ? bucket : null,
  kind,
  confirmed,
  provisional,
  movements: 1,
  missingRate: 0,
});

describe('month completeness', () => {
  const checking = acct({});
  const card = acct({ accountId: 'c', alias: 'Tarjeta', type: 'credit_card', openingDate: '2026-08-10', dataThrough: '2026-11-09' });
  const fund = acct({ accountId: 'f', alias: 'Fondo', type: 'savings', gates: false, openingDate: '2026-01-01', dataThrough: '2026-09-30' });

  it('needs every gating account to span the whole month', () => {
    expect(covers(card, '2026-09')).toBe(true);
    expect(covers(card, '2026-08')).toBe(false); // starts on the 10th
    expect(monthState([checking, card, fund], '2026-08')).toMatchObject({ state: 'partial' });
    expect(monthState([checking, card, fund], '2026-08').missing.map((a) => a.alias)).toEqual(['Tarjeta']);
    expect(monthState([checking, card, fund], '2026-10').state).toBe('complete');
    expect(monthState([checking, card, fund], '2026-11').missing.map((a) => a.alias)).toEqual(['Monetaria', 'Tarjeta']);
  });

  it('ignores accounts that do not gate, and months before any history', () => {
    expect(monthState([checking, card, fund], '2026-10').missing).toEqual([]); // the fund ends in September
    expect(monthState([checking, card], '2026-05').state).toBe('no_data');
  });

  it('lists months in order', () => {
    expect(monthRange('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
});

describe('monthly summary', () => {
  const rows = [
    row('2026-10', 'groceries', 'expense', -30000),
    row('2026-10', 'delivery', 'expense', -10000, -2500),
    row('2026-10', 'unitemized', 'expense', -10000),
    row('2026-10', 'shopping', 'expense', 2000), // a refund lowers its category
    row('2026-10', 'salary', 'income', 400000, 0),
    row('2026-10', 'interest', 'income', 0, 5000),
    row('2026-09', 'groceries', 'expense', -99999),
  ];

  it('adds income and spending, and shows provisional amounts apart', () => {
    const s = summarize(rows, '2026-10');
    expect(s.expenses).toBe(48000);
    expect(s.income).toBe(400000);
    expect(s.net).toBe(352000);
    expect(s.savingsRate).toBeCloseTo(0.88);
    expect(s.provisionalExpenses).toBe(2500);
    expect(s.provisionalIncome).toBe(5000);
  });

  it('ranks spending by bucket with shares, refunds netted', () => {
    const s = summarize(rows, '2026-10');
    expect(s.spending.map((b) => [b.bucket, b.amount])).toEqual([
      ['groceries', 30000],
      ['delivery', 10000],
      ['unitemized', 10000],
      ['shopping', -2000],
    ]);
    expect(s.spending[0].share).toBeCloseTo(30000 / 48000);
  });

  it('has no savings rate without income', () => {
    expect(summarize([row('2026-10', 'groceries', 'expense', -100)], '2026-10').savingsRate).toBeNull();
  });
});

describe('trends', () => {
  const rows = [
    ...['2026-06', '2026-07', '2026-08'].map((m, i) => row(m, 'delivery', 'expense', -(10000 + i * 1000))), // 100, 110, 120
    row('2026-09', 'delivery', 'expense', -15000),
    row('2026-09', 'travel', 'expense', -50000),
  ];

  it('compares with the month before and the average of the 3 complete months before', () => {
    const t = trends(rows, '2026-09', new Set(['2026-06', '2026-07', '2026-08']));
    const d = t.list.find((x) => x.bucket === 'delivery')!;
    expect(t.baseMonths).toEqual(['2026-08', '2026-07', '2026-06']);
    expect(d).toMatchObject({ current: 15000, previous: 12000, average: 11000 });
    expect(d.changeVsAverage).toBeCloseTo(4000 / 11000);
    expect(t.list.find((x) => x.bucket === 'travel')).toMatchObject({ average: 0, changeVsAverage: null });
  });

  it('gives no average with fewer than 3 complete months, and no previous when it was partial', () => {
    const t = trends(rows, '2026-09', new Set(['2026-07', '2026-08']));
    expect(t.list.find((x) => x.bucket === 'delivery')).toMatchObject({ average: null, previous: 12000 });
    const t2 = trends(rows, '2026-09', new Set(['2026-06', '2026-07']));
    expect(t2.list.find((x) => x.bucket === 'delivery')?.previous).toBeNull();
  });

  it('builds the monthly series', () => {
    expect(monthlySeries(rows, ['2026-08', '2026-09'])).toEqual([
      { month: '2026-08', income: 0, expenses: 12000 },
      { month: '2026-09', income: 0, expenses: 65000 },
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { selectMerchantsForAI } from '../redact';
import { buildPacket, checkReport, renderReport, type ReportResponse } from '../report';

const packet = buildPacket({
  month: '2026-10',
  complete: true,
  currency: 'GTQ',
  summary: {
    income: 460302,
    expenses: 506823,
    net: -46521,
    savingsRate: -0.101,
    provisionalIncome: 0,
    provisionalExpenses: 0,
    spending: [{ bucket: 'delivery', categoryId: 'delivery', amount: 40000, share: 0.08 }],
    incomeBy: [],
    missingRate: 0,
  },
  trends: [{ bucket: 'delivery', categoryId: 'delivery', current: 40000, previous: 30000, average: null, changeVsAverage: null }],
  ant: {
    ceiling: 7500,
    habits: [{ type: 'merchant', key: 'DLC*UBER RIDES', categoryId: 'ride', count: 14, total: 52146, average: 3725, yearly: 625752, transactionIds: [] }],
    top: [],
    antTotal: 52146,
    discretionaryTotal: 200000,
    share: 0.26,
  },
  recurring: [
    {
      merchant: 'CAFE BARISTA CB111 EL',
      categoryId: null,
      amount: 7650,
      count: 3,
      cadenceDays: 31,
      first: '2026-08-25',
      last: '2026-10-26',
      nextExpected: '2026-11-26',
      yearly: 90073,
      priceChange: null,
      stale: false,
      transactionIds: [],
    },
  ],
  unusual: { status: 'not_enough_months', monthsAvailable: 2, monthsNeeded: 4, baseMonths: [], findings: [] },
  unitemizedCash: 0,
  categoryName: (b) => (b === 'delivery' ? 'Delivery' : b),
});

const good: ReportResponse = {
  summary: 'En {{month.name}} gastaste {{totals.spending}} y ganaste {{totals.income}}: gastaste más de lo que ganaste.',
  findings: [
    { text: '{{ant.dlc_uber_rides.name}} sumó {{ant.dlc_uber_rides.total}} en viajes cortos.', metric: 'ant.dlc_uber_rides' },
    { text: 'Tu tasa de ahorro fue {{totals.savings_rate}}.', metric: 'totals.savings_rate' },
  ],
  suggestions: [{ ref: 'ant.dlc_uber_rides', habit: 'Viajes cortos en {{ant.dlc_uber_rides.name}}', change: 'Camina o agrupa los viajes de menos de dos kilómetros.', saving: 'ant.dlc_uber_rides.yearly' }],
};

describe('the packet', () => {
  it('turns every number and name into a fact the model can only point at', () => {
    expect(packet.facts['totals.spending']).toMatchObject({ type: 'money', value: 506823 });
    // Spending more than earning is a positive "overspent" figure, never a negative net.
    expect(packet.facts['totals.overspent'].value).toBe(46521);
    expect(packet.facts['totals.net']).toBeUndefined();
    expect(packet.facts['ant.dlc_uber_rides.yearly'].value).toBe(625752);
    expect(packet.facts['rec.cafe_barista_cb111_el.name'].value).toBe('CAFE BARISTA CB111 EL');
    expect(packet.rows).toEqual({ ant: ['ant.dlc_uber_rides'], recurring: ['rec.cafe_barista_cb111_el'] });
  });
});

describe('the number check', () => {
  it('passes a report that uses only placeholders', () => {
    expect(checkReport(good, packet)).toEqual([]);
  });

  it('rejects a digit written outside a placeholder, even inside a name', () => {
    const bad = { ...good, summary: 'Gastaste Q5,068.23 en octubre.' };
    expect(checkReport(bad, packet)).toContain('summary: a digit outside a placeholder');
    const name = { ...good, findings: [{ text: 'CAFE BARISTA CB111 EL cobró {{rec.cafe_barista_cb111_el.amount}}.', metric: 'rec.cafe_barista_cb111_el' }] };
    expect(checkReport(name, packet)).toContain('findings[0]: a digit outside a placeholder');
  });

  it('rejects unknown placeholders and suggestions not tied to a row and its yearly cost', () => {
    expect(checkReport({ ...good, summary: 'Ahorraste {{totals.savings}}.' }, packet)).toContain('summary: unknown placeholder {{totals.savings}}');
    const generic = { ...good, suggestions: [{ ref: 'cat.delivery', habit: 'Comida', change: 'Gasta menos en comida.', saving: 'cat.delivery.current' }] };
    const problems = checkReport(generic, packet);
    expect(problems).toContain('suggestions[0]: ref "cat.delivery" is not an ant-spend or recurring row');
    expect(problems).toContain('suggestions[0]: saving "cat.delivery.current" is not that row\'s yearly cost');
  });
});

describe('rendering', () => {
  it('fills placeholders with code-formatted values in the chosen language', () => {
    const es = renderReport(good, packet, 'es');
    expect(es.summary).toBe('En octubre de 2026 gastaste Q5,068.23 y ganaste Q4,603.02: gastaste más de lo que ganaste.');
    expect(es.findings[1].text).toBe('Tu tasa de ahorro fue -10%.');
    expect(es.suggestions[0].saving).toBe('Q6,257.52');
    expect(renderReport(good, packet, 'en').summary.startsWith('En October 2026')).toBe(true);
  });
});

describe('what may be sent for classification', () => {
  it('sends merchants only: no transfers, no payments between people, no own name, no long numbers', () => {
    const s = selectMerchantsForAI(
      ['HACE', 'CREDITO ACH PEDRO.JACINTO.BA', 'DEBITO ACH', 'TRANSF. DESDE CTA.67-1312-8', 'CREDITO ACH SALVADORSALVADORCEDR', 'TIENDA 1234567 ZONA', 'SG4979PRF9601247', 'GOOD FOODS'],
      ['SALVADORSALVADORCEDR'],
    );
    expect(s.send.map((x) => x.sent)).toEqual(['HACE', 'TIENDA # ZONA', 'SG4979PRF#', 'GOOD FOODS']);
    expect(s.withheld.map((w) => w.reason)).toEqual(['not_a_merchant', 'not_a_merchant', 'not_a_merchant', 'not_a_merchant']);
  });
});

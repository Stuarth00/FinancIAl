/**
 * The monthly report (SDD §8). Code builds a packet of computed facts; the model writes text in which
 * every number, date, month and name is a placeholder {{key}} pointing at a fact; code checks the
 * text (no digit outside a placeholder, every placeholder known, every suggestion tied to a real
 * ant-spend or recurring row and its yearly cost) and fills the placeholders in. A report that fails
 * the check is regenerated once, then discarded.
 */
import type { MonthSummary, CategoryTrend } from '../analysis/month';
import type { AntReport, Recurring, UnusualReport } from '../analysis/patterns';
import { formatMoney } from '../money';

export type FactType = 'money' | 'percent' | 'count' | 'month' | 'text';
export interface Fact {
  type: FactType;
  value: number | string; // money in cents; percent as a ratio (0.25)
  about: string;
}

export interface Packet {
  month: string; // yyyy-mm
  complete: boolean;
  currency: 'GTQ' | 'USD';
  facts: Record<string, Fact>;
  rows: { ant: string[]; recurring: string[] }; // ids a suggestion may refer to
  previous_problems?: string[];
}

export interface ReportResponse {
  summary: string;
  findings: { text: string; metric: string }[];
  suggestions: { ref: string; habit: string; change: string; saving: string }[];
}

function slug(s: string, used: Set<string>): string {
  const base = s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 28) || 'x';
  let out = base;
  for (let i = 2; used.has(out); i++) out = `${base}_${i}`;
  used.add(out);
  return out;
}

export interface PacketInput {
  month: string;
  complete: boolean;
  currency: 'GTQ' | 'USD';
  summary: MonthSummary;
  trends: CategoryTrend[];
  ant: AntReport;
  recurring: Recurring[];
  unusual: UnusualReport;
  unitemizedCash: number;
  categoryName: (bucket: string) => string;
}

/** The facts the model may mention, all computed here. Names are facts too: some contain digits. */
export function buildPacket(input: PacketInput): Packet {
  const facts: Record<string, Fact> = {};
  const add = (key: string, type: FactType, value: number | string, about: string) => {
    facts[key] = { type, value, about };
  };
  const s = input.summary;
  add('month.name', 'month', input.month, 'the month this report is about');
  add('totals.income', 'money', s.income, 'confirmed income this month');
  add('totals.spending', 'money', s.expenses, 'confirmed spending this month');
  if (s.net >= 0) add('totals.net', 'money', s.net, 'income minus spending: what was saved');
  else add('totals.overspent', 'money', -s.net, 'how much more was spent than earned (a positive amount: do not add a minus sign or the word negative)');
  if (s.savingsRate !== null) add('totals.savings_rate', 'percent', s.savingsRate, 'share of income saved (negative: overspent)');
  if (input.unitemizedCash) add('totals.unitemized_cash', 'money', input.unitemizedCash, 'cash spent without being logged');
  if (s.provisionalExpenses) add('totals.provisional_spending', 'money', s.provisionalExpenses, 'manual entries not yet confirmed by a statement');

  const usedCat = new Set<string>();
  for (const t of input.trends.filter((x) => x.current > 0).slice(0, 8)) {
    const k = `cat.${slug(t.bucket.length > 30 ? input.categoryName(t.bucket) : t.bucket, usedCat)}`;
    add(`${k}.name`, 'text', input.categoryName(t.bucket), 'category name');
    add(`${k}.current`, 'money', t.current, 'spent in this category this month');
    const share = s.spending.find((b) => b.bucket === t.bucket)?.share;
    if (share !== undefined) add(`${k}.share`, 'percent', share, "this category's share of the month's spending");
    if (t.previous !== null) add(`${k}.previous`, 'money', t.previous, 'spent in this category the month before');
    if (t.average !== null) add(`${k}.average`, 'money', t.average, 'average of the 3 complete months before');
  }

  const used = new Set<string>();
  const antIds: string[] = [];
  if (input.ant.habits.length) {
    add('ant.total', 'money', input.ant.antTotal, 'all ant-spends this month');
    if (input.ant.share !== null) add('ant.share', 'percent', input.ant.share, 'ant-spends as a share of discretionary spending');
  }
  for (const h of input.ant.habits.slice(0, 5)) {
    const id = `ant.${slug(h.type === 'merchant' ? h.key : input.categoryName(h.key), used)}`;
    antIds.push(id);
    add(`${id}.name`, 'text', h.type === 'merchant' ? h.key : input.categoryName(h.key), h.type === 'merchant' ? 'merchant of this small, frequent habit' : 'category of this small, frequent habit');
    add(`${id}.count`, 'count', h.count, 'purchases this month');
    add(`${id}.average`, 'money', h.average, 'average ticket');
    add(`${id}.total`, 'money', h.total, 'spent on it this month');
    add(`${id}.yearly`, 'money', h.yearly, 'the same habit over 12 months (what changing it could save)');
  }
  const recIds: string[] = [];
  for (const r of input.recurring.slice(0, 6)) {
    const id = `rec.${slug(r.merchant, used)}`;
    recIds.push(id);
    add(`${id}.name`, 'text', r.merchant, 'recurring charge (subscription or fixed payment)');
    add(`${id}.amount`, 'money', r.amount, 'latest charge');
    add(`${id}.yearly`, 'money', r.yearly, 'what it costs a year');
    add(`${id}.cadence`, 'count', r.cadenceDays, 'days between charges');
    if (r.priceChange) {
      add(`${id}.price_from`, 'money', r.priceChange.from, 'price before the change');
      add(`${id}.price_to`, 'money', r.priceChange.to, 'price after the change');
    }
  }
  const usedU = new Set<string>();
  for (const f of input.unusual.findings.slice(0, 4)) {
    const id = `unusual.${slug(input.categoryName(f.bucket), usedU)}`;
    add(`${id}.name`, 'text', input.categoryName(f.bucket), 'category unusually high this month');
    add(`${id}.total`, 'money', f.total, 'spent this month');
    add(`${id}.usual`, 'money', f.median, 'its usual month (median)');
  }

  return { month: input.month, complete: input.complete, currency: input.currency, facts, rows: { ant: antIds, recurring: recIds } };
}

const PLACEHOLDER = /\{\{\s*([a-z0-9_.]+)\s*\}\}/g;

/** The number check, and the rest of the schema rules. Empty means the report may be shown. */
export function checkReport(r: ReportResponse, p: Packet): string[] {
  const problems: string[] = [];
  const texts: [string, string][] = [
    ['summary', r.summary ?? ''],
    ...(r.findings ?? []).map((f, i) => [`findings[${i}]`, f.text ?? ''] as [string, string]),
    ...(r.suggestions ?? []).flatMap((s, i) => [[`suggestions[${i}].habit`, s.habit ?? ''], [`suggestions[${i}].change`, s.change ?? '']] as [string, string][]),
  ];
  if (!r.summary?.trim()) problems.push('summary is empty');
  if ((r.findings ?? []).length > 5) problems.push('more than 5 findings');
  if ((r.suggestions ?? []).length > 3) problems.push('more than 3 suggestions');
  for (const [where, text] of texts) {
    for (const m of text.matchAll(PLACEHOLDER)) if (!p.facts[m[1]]) problems.push(`${where}: unknown placeholder {{${m[1]}}}`);
    const outside = text.replace(PLACEHOLDER, '');
    if (/[0-9]/.test(outside)) problems.push(`${where}: a digit outside a placeholder`);
    if (/\{\{|\}\}/.test(outside)) problems.push(`${where}: a malformed placeholder`);
  }
  const rowIds = new Set([...p.rows.ant, ...p.rows.recurring]);
  (r.findings ?? []).forEach((f, i) => {
    const ok = !!p.facts[f.metric] || rowIds.has(f.metric) || Object.keys(p.facts).some((k) => k.startsWith(`${f.metric}.`));
    if (!ok) problems.push(`findings[${i}]: metric "${f.metric}" is not in the packet`);
  });
  (r.suggestions ?? []).forEach((s, i) => {
    if (!rowIds.has(s.ref)) problems.push(`suggestions[${i}]: ref "${s.ref}" is not an ant-spend or recurring row`);
    const saving = s.saving?.replace(/^\{\{\s*|\s*\}\}$/g, '');
    if (!saving || saving !== `${s.ref}.yearly` || p.facts[saving]?.type !== 'money') {
      problems.push(`suggestions[${i}]: saving "${s.saving}" is not that row's yearly cost`);
    }
  });
  return problems;
}

const MONTHS = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

export function formatFact(f: Fact, currency: 'GTQ' | 'USD', lang: 'es' | 'en'): string {
  switch (f.type) {
    case 'money':
      return formatMoney(Number(f.value), currency, lang);
    case 'percent':
      return `${Math.round(Number(f.value) * 100)}%`;
    case 'count':
      return String(f.value);
    case 'month': {
      const [y, m] = String(f.value).split('-').map(Number);
      return lang === 'es' ? `${MONTHS.es[m - 1]} de ${y}` : `${MONTHS.en[m - 1]} ${y}`;
    }
    default:
      return String(f.value);
  }
}

/** Fills every placeholder with its fact, formatted by code. */
export function renderText(text: string, p: Packet, lang: 'es' | 'en'): string {
  return text.replace(PLACEHOLDER, (_, key: string) => (p.facts[key] ? formatFact(p.facts[key], p.currency, lang) : `{{${key}}}`));
}

export interface RenderedReport {
  summary: string;
  findings: { text: string; metric: string }[];
  suggestions: { habit: string; change: string; saving: string; ref: string }[];
}

export function renderReport(r: ReportResponse, p: Packet, lang: 'es' | 'en'): RenderedReport {
  return {
    summary: renderText(r.summary, p, lang),
    findings: r.findings.map((f) => ({ text: renderText(f.text, p, lang), metric: f.metric })),
    suggestions: r.suggestions.map((s) => ({
      ref: s.ref,
      habit: renderText(s.habit, p, lang),
      change: renderText(s.change, p, lang),
      saving: renderText(`{{${s.saving.replace(/^\{\{\s*|\s*\}\}$/g, '')}}}`, p, lang),
    })),
  };
}

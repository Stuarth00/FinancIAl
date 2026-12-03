'use client';

import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { translator, type Lang } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';

export type SeriesPoint = { month: string; income: number; expenses: number; complete: boolean; selected: boolean };

/**
 * Income vs spending per month: two series, one y-axis, grouped bars (dataviz: thin marks, 4px
 * rounded data-ends, 2px gap, recessive grid, legend + hover tooltip; the table below is the
 * accessible view). Partial months are drawn lighter and marked in the axis label.
 */
export function MonthlyChart({ lang, data, currency }: { lang: Lang; data: SeriesPoint[]; currency: 'GTQ' | 'USD' }) {
  const t = translator(lang);
  const fmt = (cents: number) => formatMoney(cents, currency, lang);
  const label = (m: string) => {
    const p = data.find((d) => d.month === m);
    return p && !p.complete ? `${m.slice(5)}/${m.slice(2, 4)}*` : `${m.slice(5)}/${m.slice(2, 4)}`;
  };

  return (
    <div className="h-64 w-full" role="img" aria-label={t('monthlyChart')}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
          <XAxis dataKey="month" tickFormatter={label} tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted-foreground)" />
          <YAxis
            tickFormatter={(v: number) => (Math.abs(v) >= 100000 ? `${Math.round(v / 100000)}k` : `${Math.round(v / 100)}`)}
            tickLine={false}
            axisLine={false}
            width={40}
            fontSize={12}
            stroke="var(--muted-foreground)"
          />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
            formatter={(v, name) => [fmt(Number(v)), name === 'income' ? t('incomeLabel') : t('spendingLabel')]}
            labelFormatter={(m) => {
              const p = data.find((d) => d.month === m);
              return `${m}${p && !p.complete ? ` · ${t('partialShort')}` : ''}`;
            }}
            contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--popover-foreground)', fontSize: 12 }}
          />
          <Legend formatter={(name) => (name === 'income' ? t('incomeLabel') : t('spendingLabel'))} wrapperStyle={{ fontSize: 12, color: 'var(--foreground)' }} />
          <Bar dataKey="income" name="income" fill="var(--series-income)" radius={[4, 4, 0, 0]} maxBarSize={22}>
            {data.map((d) => (
              <Cell key={d.month} fillOpacity={d.complete ? 1 : 0.4} stroke={d.selected ? 'var(--foreground)' : undefined} />
            ))}
          </Bar>
          <Bar dataKey="expenses" name="expenses" fill="var(--series-spending)" radius={[4, 4, 0, 0]} maxBarSize={22}>
            {data.map((d) => (
              <Cell key={d.month} fillOpacity={d.complete ? 1 : 0.4} stroke={d.selected ? 'var(--foreground)' : undefined} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

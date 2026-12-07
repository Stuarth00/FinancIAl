/**
 * The one interface every AI call goes through (SDD §8). Changing provider means one new
 * implementation of AIProvider; nothing else changes. The provider never sees a statement: it gets
 * merchant names for classification and computed aggregates for the report, and it never does
 * arithmetic (every number in the report is a placeholder that code fills in).
 */

export interface CategoryOption {
  key: string;
  name: string;
  group: 'essential' | 'discretionary' | 'income';
}

export interface MerchantAnswer {
  merchant: string;
  category: string | null; // a key from the list, or null when not confident
}

export interface MonthlyReport {
  summary: string;
  findings: { text: string; metric: string }[];
  suggestions: { ref: string; habit: string; change: string; saving: string }[];
}

export interface AIProvider {
  readonly model: string;
  classifyMerchants(merchants: string[], categories: CategoryOption[]): Promise<MerchantAnswer[]>;
  writeMonthlyReport(packet: unknown, language: 'es' | 'en'): Promise<MonthlyReport>;
}

const CLASSIFY_SYSTEM = `You file merchant names from Guatemalan bank and card statements into a fixed list of categories.
- Answer only with a category key from the list, or null.
- When you are not confident, answer null: a wrong category is worse than none.
- Names are upper case, without accents, and often cut at about 22 characters.
- Payments to people and transfers are not in the list: answer null for them.`;

function reportSystem(language: 'es' | 'en'): string {
  return `You explain one month of a person's spending, using only the computed figures you are given.
Write in ${language === 'es' ? 'Spanish (Guatemala), using "tú"' : 'English'}. Plain, friendly, direct.

Hard rules:
1. Never write a digit (0-9). Every amount, percentage, count, date or month name you mention is a placeholder {{key}} with a key from "facts", exactly as written there. If you need a small count, write it as a word.
2. Never compute a number yourself (no sums, differences or percentages): only the facts given.
3. "summary": 3 to 4 sentences on what happened this month.
4. "findings": up to 5 items. Each "metric" is the fact key the finding is about.
5. "suggestions": up to 3, only for rows of the ant-spend or recurring tables. "ref" is that row's id, "habit" names it, "change" proposes one concrete change, and "saving" is the fact key of what that row costs a year. No generic advice such as "spend less on food".
6. Explain spending only: never recommend loans, cards, investments or other financial products.`;
}

const CLASSIFY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    results: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          merchant: { type: 'STRING' },
          category: { type: 'STRING', nullable: true },
          confident: { type: 'BOOLEAN' },
        },
        required: ['merchant', 'category', 'confident'],
      },
    },
  },
  required: ['results'],
};

const REPORT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    findings: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { text: { type: 'STRING' }, metric: { type: 'STRING' } }, required: ['text', 'metric'] },
    },
    suggestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { ref: { type: 'STRING' }, habit: { type: 'STRING' }, change: { type: 'STRING' }, saving: { type: 'STRING' } },
        required: ['ref', 'habit', 'change', 'saving'],
      },
    },
  },
  required: ['summary', 'findings', 'suggestions'],
};

export class GeminiProvider implements AIProvider {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  private async generate<T>(system: string, user: string, schema: unknown, temperature: number): Promise<T> {
    const request = () =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature },
        }),
        signal: AbortSignal.timeout(60_000),
      });
    // Busy (429) or temporarily unavailable (5xx): try again twice, after 2 s and 5 s.
    let res = await request();
    for (const wait of [2000, 5000]) {
      if (res.status !== 429 && res.status < 500) break;
      await new Promise((r) => setTimeout(r, wait));
      res = await request();
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
    if (!text) throw new Error(`Gemini returned no content (${data?.candidates?.[0]?.finishReason ?? 'unknown'})`);
    return JSON.parse(text) as T;
  }

  async classifyMerchants(merchants: string[], categories: CategoryOption[]): Promise<MerchantAnswer[]> {
    const out = await this.generate<{ results: { merchant: string; category: string | null; confident: boolean }[] }>(
      CLASSIFY_SYSTEM,
      JSON.stringify({ categories, merchants }),
      CLASSIFY_SCHEMA,
      0,
    );
    const keys = new Set(categories.map((c) => c.key));
    const asked = new Set(merchants);
    return (out.results ?? [])
      .filter((r) => asked.has(r.merchant))
      .map((r) => ({ merchant: r.merchant, category: r.confident && r.category && keys.has(r.category) ? r.category : null }));
  }

  async writeMonthlyReport(packet: unknown, language: 'es' | 'en'): Promise<MonthlyReport> {
    return await this.generate<MonthlyReport>(reportSystem(language), JSON.stringify(packet), REPORT_SCHEMA, 0.4);
  }
}

export function providerFromEnv(): AIProvider | null {
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) return null;
  return new GeminiProvider(key, Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite');
}

# Personal Finance Tracker

Reads bank statements, builds a reconciled transaction ledger, and explains where the money goes.
The design is in `SDD — Personal Finance Tracker.md`; it is the source of truth.

Status: milestones 1–6 (ledger, all current banks, manual entries and cash, categories, dashboard, patterns).

## Run locally

Requires Node 24, Docker Desktop (running) and the Supabase CLI.

```bash
npm install                 # also copies the pdf.js worker into public/
supabase start              # local Postgres, Auth and API; applies supabase/migrations
cp .env.example .env.local  # fill in the publishable key printed by `supabase status`
npm run dev                 # http://localhost:3000
```

Then: create a user at `/login?mode=signup`, add the account in **Accounts** (last 4 digits of the
account number, ignoring dashes), and import statements in **Import**. The PDF is read in the browser;
only the standard rows are sent to the database.

## Checks

```bash
npm test                    # unit tests on synthetic statements
npm run check:samples       # real statements in asset/ reconcile (local only, prints totals, never rows)
npm run check:m1            # end-to-end against the local stack: imports, duplicates, continuity, RLS
npm run check:m2            # cards, fund, transfer pairing, waivable interest, review queue
npm run check:m3            # BAC CSV, manual entries, cash wallet and counts, start from a balance
npm run check:m4            # categorization: seed rules, corrections, a new month needs < 10 fixes
npm run check:m5            # dashboard numbers: completeness, totals, provisional, base currency
npm run check:m6            # patterns: ant-spends, recurring charges, unusual months, unitemized cash
```

`asset/` holds real statements and is git-ignored, along with every `.pdf` and `.csv` outside
`tests/fixtures/`. Never commit real bank data.

## Layout

| Path | What it is |
| --- | --- |
| `src/lib/ingest/adapters/` | One adapter per bank layout (`gt-checking.ts`), registered in `index.ts` |
| `src/lib/ingest/` | PDF text extraction, merchant keys, reconciliation, the payload sent to the database |
| `src/lib/money.ts` | Amounts as integer cents; never floats |
| `supabase/migrations/` | Schema with Row Level Security, reference data, `import_statement`, `set_preferences` |
| `src/app/(app)/` | Signed-in screens: accounts, import, preferences |
| `scripts/` | Local checks against the real samples and the local stack |

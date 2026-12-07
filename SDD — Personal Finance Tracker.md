# SDD — Personal Finance Tracker

Nov 24, 2026 · @Cedric

## 1. Overview

A personal finance app that reads bank files (statement PDFs or CSV exports) from all your banks and accounts, adds optional manual entries, turns them into a clean transaction ledger, and explains where the money goes: the trend per category, the small frequent purchases that add up (ant-spends, *gastos hormiga*), and concrete ways to cut them.

The core design rule: **code computes every number, the AI only explains them.** Parsing, totals, trends and pattern detection are deterministic and testable. The language model is used for two things only: classifying merchants the rules do not know, and writing the monthly explanation from already-computed figures.

A note on expectations: with one person's statements (roughly 30 to 150 transactions a month) the "data science" here is descriptive statistics, not machine learning. Trends need at least 3 months of statements; seasonality needs 12.

**Success criteria**

- Every imported statement reconciles: opening balance + sum of transactions = closing balance, in the account's own currency.
- No transfer between your own accounts is counted as spending.
- At least 90% of transactions are categorized automatically after 3 months of corrections.
- The current month is always visible: confirmed and provisional amounts, with the date each account's data runs through.
- The monthly report is ready within 2 minutes of the month's last import.
- Every figure in the AI text can be traced to a computed metric.

## 2. Scope and decisions

Version 1 runs on your computer, covers all your banks and accounts in GTQ and USD, and takes bank files plus optional manual entries. It is a multi-user SaaS from the start: every user signs in and sees only their own data. Phase 2 moves it to Supabase.

**Phases**

- **Phase 1, local:** database and files on your computer; AI through a hosted model's API, with redacted data.
- **Phase 2, Supabase:** hosted database and sign-in, and phone access; the AI stays as it is.

**In scope (phase 1)**

- Any number of banks and accounts: checking, savings, credit card and a cash wallet, each in GTQ or USD.
- Import statement PDFs and CSV exports, through one adapter per bank layout.
- Manual quick-add for cash and for the current month, confirmed later by the bank file.
- A starting point the user chooses: import past statements, or start from today's balances.
- Categorization with corrections the app remembers.
- Monthly view in a base currency, trends, ant-spends, recurring charges and unusual months.
- A monthly explanation written by a hosted AI model through its API, in the language chosen in preferences.

**Out of scope (phase 1)**

- Direct bank connection or scraping online banking.
- Budgets, goals, investments, debt planning.
- A native mobile app; phone access comes in phase 2 as a web app.
- Predictive models, which are not reliable on a few months of one person's data.

**Decisions** (all decided; the review round of 24 Nov is at the end of section 10)

| Topic | Decision | Status |
| --- | --- | --- |
| Data sources | Both: bank files are the source of truth; manual entries stay provisional until a file confirms them. G&T offers no export between statements, so its current month comes from manual entries until the monthly PDF arrives | Decided |
| Starting point | The user chooses: import past statements, or start from today's balances | Decided |
| Banks and accounts | Any number per user, with one adapter per bank file layout | Decided |
| File formats | PDF (real text, not scanned) and CSV; no Excel | Decided |
| Overlapping files | Month-to-date downloads (BAC) and the file that closes the month can cover the same dates; each transaction is stored once | Decided |
| Currencies | GTQ and USD; one currency per account; USD purchases on a card are kept in USD | Decided |
| Exchange rate | Banguat daily reference rate for reports, using the last published rate on days without one; reconciliation in each account's own currency | Decided |
| Preferences | The user picks the language (Spanish or English) and the base currency (GTQ or USD); changing the base currency recalculates every transaction's base amount | Decided |
| Database | PostgreSQL from day one, through the local Supabase stack | Decided |
| Hosting | Multi-user SaaS from version 1: sign-in, Row Level Security and per-user data; developed locally, then hosted on Supabase. Opening it to other people (privacy policy, account deletion, more bank adapters) is a phase 2 milestone | Decided |
| Shared data | Shared by all users: exchange rates, banks, coded PDF adapters, seed rules and default categories. Everything else is per user, including AI merchant categories; sharing them for public merchants (Uber, McDonald's) is a later option | Decided |
| AI model | Google Gemini API from phase 1 (billing-enabled project), key in Supabase, behind one interface, redacted data only | Decided |
| Stack | Next.js + TypeScript, Tailwind CSS, shadcn/ui with 21st.dev components, Motion, Lucide icons; files read in the browser; file storage only if needed later; code in a GitHub repository managed by the owner | Decided |

## 3. Use cases and requirements

The app answers four questions each month: where did the money go, what changed, what is leaking, and what to do about it. At any time it also answers a fifth: how is this month going so far.

| # | Use case | Requirement |
| --- | --- | --- |
| UC1 | Set up accounts | Add banks and accounts with type, currency, last 4 digits and an alias, plus a cash wallet; set preferences for language (Spanish or English) and base currency (GTQ or USD) |
| UC2 | Choose a starting point | Import past statements, or enter each account's balance today and start from there |
| UC3 | Import a file | Upload a PDF or CSV file for any account; preview the rows and the balance check before saving |
| UC4 | Quick-add | Record an expense or income in under 10 seconds: amount, currency, account or cash, category |
| UC5 | Review matches | See which manual entries a file confirmed, and resolve the ones it did not |
| UC6 | Fix a category | Change a category; the app offers to apply it to that merchant from now on |
| UC7 | See the month | Income, expenses, savings rate and spend by category in the base currency, with provisional amounts shown apart and each account's data-through date |
| UC8 | See the trend | Each category against its own previous complete months, with a 3-month average |
| UC9 | Find ant-spends | Small, frequent, non-essential purchases by merchant, with monthly and yearly cost |
| UC10 | Find recurring charges | Subscriptions and fixed payments, including price changes |
| UC11 | Read the explanation | A short AI-written report: what happened, why it matters, 3 suggestions |
| UC12 | Re-import safely | The same or an overlapping file creates no duplicates |

**Non-functional requirements**

- Correctness first: a statement that does not reconcile is saved as "needs review" and kept out of analysis.
- Bank-agnostic core: adding a bank means adding an adapter or a CSV mapping, nothing else.
- Provisional data is always labeled, never silently mixed with confirmed data.
- Private by default: phase 1 keeps everything on your computer, and original files are never uploaded in phase 2.
- Reproducible and explainable: the same inputs give the same numbers, and every insight links to its transactions.

## 4. Architecture

One pipeline from file to report, the same in both phases: phase 1 runs it on your computer, phase 2 moves the database, sign-in and app to Supabase. Each stage reads from the one before it and writes to the ledger or to `insights`.

&#91;embedded content: architecture · 7 components, 2 AI calls\]

Only the two highlighted components call the AI model, always through one interface: a hosted model reached through its API, sent redacted data only. Ingestion, the ledger and the analysis run entirely in code, so the numbers stay correct even with AI switched off.

| Component | Responsibility |
| --- | --- |
| Ingestion | Run the bank's adapter, validate balances, deduplicate, match manual entries, pair transfers (section 5) |
| Categorizer | Apply user rules, seed rules, then AI for unknown merchants (section 7) |
| Ledger | PostgreSQL, local Supabase now and hosted later; the single source of truth (section 6) |
| Analysis | Compute monthly metrics in the base currency and detect patterns (section 7) |
| Report writer | Turn the metrics packet into an explanation, then check its numbers (section 8) |
| Dashboard | Import files, quick-add, review matches and categories, charts, monthly report |

## 5. Data sources and ingestion

Every source from every bank enters through the same pipeline: an adapter turns the file into standard rows, and everything after the adapter is bank-agnostic. Reconciliation stays the hard check.

**Three sources, three roles**

| Source | Delay | Verified by | Role |
| --- | --- | --- | --- |
| Monthly statement (PDF or CSV) | Up to about 5 weeks for a purchase early in the period | Opening balance + transactions = closing balance | Source of truth; closes the period |
| Month-to-date download (BAC CSV) | Only as old as your last download | Its own totals and running balance | Keeps the BAC month up to date; a download made after month end that covers the whole month closes that month |
| Manual quick-add | None | Nothing, until a file matches it | Cash and live tracking; provisional until matched |

**No exports between statements at G&T.** The GTC app lists each movement (date, description, AUT. number, amount) but has no download button and no date range. Between statements, G&T's current month comes only from manual entries. The monthly PDF confirms them, and any entry it does not match within the window (date or amount) stays flagged for the user to confirm. No daily or partial report is imported.

**Starting point.** Importing past statements gives trends from day one, since a trend needs about 3 complete months. Starting from today needs each account's balance on that day; statement rows dated before the starting point are ignored, and the statement reconciles from the starting point onward.

**Adapters, one per bank layout**

- An adapter reads one bank's document type. A checking statement and a card statement from the same bank are two adapters, so the work grows with layouts, not with accounts.
- **CSV:** one generic importer plus a saved mapping per bank: the columns for date, description, debit and credit (or a signed amount) and balance, the date format, the decimal separator, and rows to skip. Set up once in the app, no code.
- **PDF:** a coded template per layout that reads words by position, since statement tables rarely have borders.
- **Detection:** the app recognizes the bank from header text or CSV columns, and the account from its last 4 digits. It asks once when unsure, then remembers.
- **Unknown layouts:** until an adapter exists, import that bank's CSV through a mapping, or track the account manually. There is no AI extractor: the model never reads a statement.

**Pipeline**

1. **Fingerprint the file.** A SHA-256 hash already in the database stops the import.
2. **Detect** the bank, document type and account.
3. **Run the adapter** to get standard rows: date, description, amount, currency, and balance when present. Card rows carry the purchase date (used for analysis) and the posting date (kept).
4. **Normalize.** ISO dates, signed decimals (expenses negative), and a merchant key cleaned from the description.
5. **Validate.** A statement must reconcile in the account's own currency. A movements export is checked against its running balance if it has one; otherwise it stays unverified until a statement covers those dates. A file that continues an earlier one must also start from the balance the ledger already holds for that date.
6. **Deduplicate.** See Overlapping reports below: each transaction is stored once, however many files contain it.
7. **Match manual entries.** A provisional entry is confirmed by a bank row in the same account, dated within 3 days, with the same amount (within 3% when the currencies differ). The bank's amount and date win; a category the user picked wins. An entry with no match, or a near match off on date or amount, is flagged for the user to confirm, never merged silently.
8. **Pair transfers.** An outflow from one of your accounts and an inflow of the same or equivalent amount (within 3% when the currencies differ) into another within 3 days become one transfer, not spending. This covers card payments, moves between banks and GTQ to USD changes; ATM withdrawals become transfers into the cash wallet.
9. **Save or flag.** Reconciled files are saved as `ok`, unverified exports as `unverified`, anything else as `needs_review` with the difference shown. The account's data-through date moves forward.

Once a statement closes a period, manual entries still unmatched in that account are listed for review: a typo, a duplicate, or a purchase logged under the wrong account.

**Overlapping reports.** A BAC download on the 10th and another on the 20th both contain the 1st to the 10th, and the download after month end contains everything again. Every transaction is still stored once:

1. **Key each row.** Use the bank's reference number when the file has one; otherwise account + date + amount + merchant key.
2. **Count, don't just compare.** For each key, the app counts how often it appears in the new file and in the ledger, and adds only the difference. Two identical purchases on the same day appear twice in one file, so both are kept; the same purchase in two downloads adds nothing.
3. **Hold near misses.** A row with no exact match but a twin within 3 days (dated the 15th in one download and the 16th in the next) is held for review instead of added.
4. **Close the month.** When the file that closes the month arrives (the monthly statement, or the BAC download made after month end), the whole month must reconcile to its closing balance, which proves nothing was missed or doubled.

**Built in milestone 3 (30 Nov 2026)**

- **Cash wallet (GTQ only).** Created from the Cash page. Every withdrawal answered as cash gets a mirror row in the wallet, linked to the bank row as one transfer.
- **Cash counts (the owner's proposal, 30 Nov).** The app shows what the wallet should hold: starting balance + withdrawals − logged cash spending − earlier gaps. The owner confirms it ("Sí, la tengo") or enters the real amount. Less cash than expected records the gap as unitemized cash, assigned oldest-first: cash is assumed spent in the month it was withdrawn, and what is still held comes from the latest withdrawals, so a first count covering several months does not land in the current one. More cash than expected raises the wallet's starting balance (cash from before tracking), never income.
- **Manual entries.** Cash entries are confirmed at once; bank entries stay provisional until a statement row of the same amount, within 3 days, confirms them. The entry's category moves to the bank row, so a manual "payment to Juan" also answers that DEBITO ACH. An entry the statement did not confirm is asked once its dates are covered, with the closest bank movement offered: it is this movement, it was cash, delete, or keep.
- **Start from today's balance.** The balance online banking shows now already includes today's movements, so the ledger counts from tomorrow. A statement that straddles the start keeps only the rows from the start and reconciles from the entered balance; one that ends the day before the start and closes at that balance extends the history backwards. A card's entered debt is stored negative.
- **Forgot password.** The reset email (Mailpit locally) links to /auth/callback, which turns its one-time code into a session, then to /reset-password.

**Cash wallet.** An ATM withdrawal moves money from the bank account into the cash wallet; it is not spending. Expenses marked as paid in cash draw down the wallet, so they are never matched one by one against a withdrawal: a Q500 withdrawal can fund many small purchases over several days. Whatever the manual entries do not account for shows each month as unitemized cash.

**Coverage.** Each account shows the date its data runs through, and a calendar month is complete when every active account covers its last day. Accounts whose movements are only paired transfers (Fondo de Ahorro, BAC savings) do not decide whether a month is complete, so the quarterly Fondo statement never holds a month back. Card statements usually close mid-month, so analysis groups by transaction date (the purchase date on cards), never by statement.

**Where parsing runs.** In the browser. The file is read on your device, and only the standard rows go to the database, where one function re-checks balances, deduplicates, matches and pairs transfers in a single transaction. The original file is never uploaded; file storage can be added later if needed.

**Money rules.** Store amounts as decimals, never floats, in the account's own currency. Keep the raw description so files can be re-parsed later.

**First two layouts (from October 2026 samples).** Both are real-text PDFs, and both reconcile to the cent.

|  | Checking account (QUETZAL) | MasterCard, Banco G&T Continental |
| --- | --- | --- |
| Period | Calendar month (October 2026) | Cut-off cycle: 10 Oct to 9 Nov 2026 (also reviewed: 10 Aug to 9 Sep 2026) |
| Dates | Day only (01 to 31); month and year come from the header | Purchase date always dd-mm-yyyy; posting date mixes dd-MMM-yyyy (10-AUG-2026) and dd-mm-yyyy (01-09-2026) in the same column. Both are stored; analysis uses the purchase date |
| Debit or credit | Separate columns, told apart by position; the running balance confirms each sign | Separate columns, told apart by position; no running balance |
| Row key | Bank reference number on every row | No reference: date + amount + merchant |
| Built-in checks | Opening 9,268.34 + credits 4,603.02 - debits 10,073.79 = closing 3,797.57; counts of credits (4) and debits (37); running balance on every row | Per currency: previous balance + purchases - payments = pay in full; + waivable charge = total balance. November: 800.61 + 5,029.06 - 3,983.63 = 1,846.04, + 91.13 = 1,937.17. September: 1,720.92 + 1,821.79 - 2,501.40 = 1,041.31, + 29.79 = 1,071.10; the rows add up to both subtotals |
| Currency | One, stated in the header | Separate Quetzales and Dólares blocks, each with its own subtotal; each block reconciles on its own (September in USD: -2.95 + 200.00 - 197.05 = 0.00) |
| Merchant text | MERCHANT\\ADDRESS: keep the part before the backslash | Same, plus APPLEPAY or GTM suffixes and the installment prefix (CP001 001/006) to strip |
| Special rows | DEBITO ACH with no payee; CUOTA FONDO; card payment | Installments (CP001 001/006); waivable interest and its credit (CREDITO P/CARGOS BONIFICABLES); USD balance paid from quetzales (PAGO INTERNET MON. CRUZADA) |

Transfer pairing works on real data: the checking row Pago Tarjeta Master Card Q3,920.93 on 29 Oct matches the card's PAGO POR INTERNET Q3,920.93 on 29-10-2026. Page headers and footers repeat and are skipped, and column positions shift between pages, so the parser reads positions per page. The card parser stops at each block's "Sub - total" line; the page that breaks down how payments were applied, and the notices page, are not rows.

**Card waivable interest (cargos bonificables).** Each card statement shows a waivable charge: interest that is waived if the pay-in-full amount is paid by the due date. Confirmed on the September statement: the payment breakdown (page 3) applies interest 42.94 + principal at cut-off 1,677.98 = 1,720.92, exactly the previous balance. So the previous balance is the previous statement's *total*, including last cycle's waivable charge, and this cycle's CREDITO P/CARGOS BONIFICABLES 42.94 cancels it. The amount varies each cycle (42.94 in August, 29.79 in September, 91.13 in November, about 92.62 in the current cycle). Rules:

- Each statement's waivable charge is stored as a card row on the cut-off date, kind `fee`, status `waivable`. It never counts as spending. The ledger closes at the total balance (1,071.10), so the next statement's opening matches; the pay-in-full amount (1,041.31) is checked as well.
- A CREDITO P/CARGOS BONIFICABLES row is linked to the waivable row it cancels; both are excluded from totals. It is never income.
- If the next statement does not credit it back, the waivable row becomes a confirmed fee under Fees and interest.
- The history of waivable charges (amount per cycle, waived or charged) is computed by code. The AI may explain it, never estimate it.
- The statement's due date and pay-in-full amount are stored, so the app can warn when payments from checking fall short of that amount before the due date.

**Third layout: G&T Fondo de Ahorro.** A quarterly statement (1 Jul to 30 Sep 2026) with full dd/mm/yyyy dates, a debit column, a credit column and a running balance. It reconciles: 14,662.83 + 3,000.00 deposits + 222.00 interest - 22.20 tax withheld (ISR) = 17,862.63. Each CAPITALIZACION INV. PERIODICA Q500 on the 15th and 30th pairs with the checking row CUOTA FONDO, whose description carries the fund's account number, so the pairing is automatic. Interest counts as income and the withheld tax as a fee, not as spending.

**Fourth layout: BAC savings, Transacciones del mes (CSV).** Downloaded from online banking rather than sent monthly, so it is month-to-date and the same transactions arrive in several downloads; the overlapping-reports rules handle that.

- **Encoding:** Windows-1252, not UTF-8; decoded explicitly or accents break.
- **Three blocks, not one table:** an account line (opening balance, book balance, available balance, date), then Detalle de Estado Bancario with the transactions, then Resumen de Estado Bancario with counts and totals per transaction code. The adapter splits on those headings, so a generic column mapping does not fit; BAC gets its own adapter.
- **Rows:** dd/mm/yyyy date, reference, code (MC, TF), description padded with spaces, debit, credit, running balance. Values have a space after each comma.
- **Checks:** opening -16.55 + credits 1,500.00 - debits 35.99 = 1,447.46, plus counts and totals per code, plus the running balance.
- **Row key:** the reference is not always unique (TF rows show 99999), so the key falls back to date + amount + description for those.
- **Pairing:** the credit ACH DE CEDRIC ESTUARDO SALVAD Q1,500 comes from your own name, so it pairs with a matching DEBITO ACH in G&T checking, and that ACH leaves the review queue on its own.
- **Month close:** BAC sends no statement. A download made after month end that covers the whole month closes that month.

**Your accounts**

| Account | Bank | Role | Files |
| --- | --- | --- | --- |
| Checking (main, GTQ) | G&T Continental | Day-to-day spending; receives the salary transfer | Monthly PDF, sample reviewed; the app shows movements but cannot export them |
| MasterCard | G&T Continental | Card purchases, paid from checking | Monthly PDF, samples reviewed (September and November 2026 cut-offs) |
| Fondo de Ahorro | G&T Continental | Untouched savings, Q500 twice a month from checking | Quarterly PDF, sample reviewed |
| Savings | BAC | Savings; deposits only, from G&T checking; tracked from November 2026 | Month-to-date CSV when there are movements; adapter deferred until one exists (29 Nov) |
| Salary account | Banco Industrial | Receives the salary, forwards it to checking | Not imported (decided) |

**Salary account (decided).** The Banco Industrial account is not imported in phase 1. A credit from your own name is first paired with an outflow from another of your accounts; if it pairs, it is a transfer (for example money moved back from BAC or the Fondo). Until every one of your accounts has data up to 3 days past its date, it waits as pending pairing and counts nowhere. If it is still unpaired then, it is salary income (CREDITO ACH SALVADORSALVADORCEDR), counted once. This is a personal rule of this user, not a built-in seed rule. Add a BI adapter later only if money starts staying there, or if the forward often slips into the next month, which would put income in the wrong month.

**Review queue.** Any row the app cannot classify with confidence goes to a review queue instead of being guessed: for example a round debit at TELUS PRADERA 2, or a DEBITO ACH with no payee. You confirm it once (cash withdrawal, transfer to one of your accounts, payment to a person, bill) and the answer becomes a rule where the description allows it: TELUS PRADERA 2 is then always a cash withdrawal. A DEBITO ACH has no description to learn from, so each one is asked, unless an inflow in one of your other accounts pairs with it first. Held rows have the `held` status and do not count until confirmed; each open item (near miss, unpaired transfer, unmatched manual entry, unexpected BAC debit) is a row in `review_items`.

**Built in milestone 2 (29 Nov 2026), from the real files**

- **Card periods follow the posting date.** A cycle covers what posted between cut-offs, so a purchase can predate it (bought 08-08, posted 10-08). Balances and coverage use the posting date; analysis keeps the purchase date.
- **Waivable credits can arrive split.** October's 29.79 was credited as 1.79 + 28.00. Each charge is settled against the sum of the credits in the next statement: equal, and both stay waivable; smaller, and charge and credits become confirmed fees, so the net is what was charged. Settlement is recomputed per account, so statements can be imported in any order. The October statement confirmed the rule: total 800.61, pay in full 737.91, waivable 62.70.
- **Transfer rules (seed).** PAGO TARJETA (checking) and PAGO POR INTERNET / PAGO INTERNET MON. CRUZADA (card) are card payments; CUOTA FONDO (checking) and CAPITALIZACION INV. (fund) are savings. A rule-made transfer waiting for its counterpart counts nowhere, and is asked about only when the counterpart account's history covers its date (a fund deposit from before checking was tracked never is).
- **Pairing in practice.** The USD payment PAGO INTERNET MON. CRUZADA $197.05 pairs with checking's Q1,529.11 on the same day: the implied rate of 7.76 sits 1.8% from Banguat's 7.62, inside the 3%.
- **Your name in transfers** is a preference (Preferencias), one pattern per line, so the salary rule (R19) is personal and editable.
- **Possible cash withdrawals.** A checking debit that is a multiple of Q100, written as a place and a city with no MERCHANT\ADDRESS part (TELUS PRADERA 2 GUATEMALA), at a merchant no rule knows, is asked once; "remember" turns the answer into a rule. Purchases with an address (ATANASIO DL\DIAGONAL 3) are not asked.
- **Exchange rates** come from Banguat's TipoCambioRango (reference rate for every calendar day) and are written server-side with the secret key, since they are shared.
- **BAC adapter (built 30 Nov, after being deferred on 29 Nov; corrected 7 Dec).** Built from the real "Transacciones del mes" export (Consolidada.csv was the balance summary). The header's "Fecha" is not reliable: a mid-November download said 31/10, while the full November report downloaded on 7 Dec said 30/11 with the same November rows. The rows decide the month; coverage runs to the file's own date (the browser's last-modified date), never past that month. BAC's INTERESES and RETENCION IMPUESTO DEFINITIVO rows are interest net of tax, as for the fund. A file the database holds for review now appears in Revisión, explained, with a discard button. BAC writes the owner's name as "ACH DE CEDRIC ESTUARDO SALVAD", so it is a second line under "your name in transfers".
- **Unexpected debits on savings.** A debit on a savings account that no transfer, rule or layout hint explains is asked (SDD #23); the BAC savings insurance (Q35.99) is the first.
- **Former salary.** CREDITO ACH GRUPOORIONBACK (August and September 2026) was salary from a former employer and does not recur. It counts as income now; a personal rule will file it under Salary when categories are built (milestone 4).

## 6. Data model

Twelve tables cover phase 1. Transactions are the only large one, and every other table hangs off them. Because the app is multi-user, every table that holds personal data has `user_id` and Row Level Security from version 1. Shared reference data (exchange rates, institutions, coded import profiles, seed rules, default categories) has an empty `user_id` and is read-only to users.

| Table | Key fields | Purpose |
| --- | --- | --- |
| `settings` | user\_id, language (es, en), base\_currency (GTQ, USD) | One row per user |
| `institutions` | id, name | Banks, plus one for cash (shared) |
| `accounts` | id, institution\_id, type (checking, savings, credit\_card, cash), currency (GTQ, USD), last4, alias, opening\_balance, opening\_date, data\_through, gates\_completeness | One row per account, or per currency of a dual-currency card |
| `import_profiles` | id, user\_id (empty for coded adapters), institution\_id, doc\_type, format (pdf, csv), parser\_version, column\_mapping (JSON) | How to read each bank's files; CSV mappings are per user |
| `imports` | id, account\_id, profile\_id, file\_hash, period\_start, period\_end, opening\_balance, closing\_balance, pay\_in\_full, due\_date, status (ok, unverified, needs\_review) | One row per imported file |
| `transactions` | id, account\_id, import\_id (empty for manual), date, posting\_date, amount, currency, amount\_base, raw\_description, bank\_ref, merchant\_id, category\_id, kind, source (file, manual), status, merged\_into, transfer\_group, offset\_of, installment (n/total), fingerprint, category\_source | The ledger |
| `review_items` | id, transaction\_id, reason (near\_miss, unpaired\_transfer, unmatched\_manual, unexpected\_debit, unknown\_ach), state (open, resolved), resolution | The review queue |
| `exchange_rates` | date, currency, rate, source | Banguat daily rate in GTQ per USD (shared) |
| `merchants` | id, user\_id, key, display\_name, default\_category\_id | Cleaned merchant names per user, shared across that user's banks. Per user because some keys are people's names (CREDITO ACH from a person) |
| `categories` | id, key, user\_id (empty for defaults), name\_es, name\_en, group (essential, discretionary, income, transfer), hidden | Default list plus each user's own; editable (section 7) |
| `rules` | id, user\_id (empty for seed), pattern, category\_id, created\_from (user, seed) | Merchant or keyword to category |
| `insights` | id, period, base\_currency, type, payload (JSON), created\_at | Computed metrics and the AI report per month |

**Fields that matter**

- `amount` and `currency` are what reconcile; `amount_base` is what reports add up. It is converted at the Banguat rate of the transaction date and stored, so old reports never shift. Changing the base currency recalculates `amount_base` for every row; past `insights` keep the currency they were written in.
- `date` is the purchase date on cards and the transaction date elsewhere; `posting_date` is kept for card rows.
- `kind`: `expense`, `income`, `transfer`, `fee`, `pending_pairing`. Card payments, moves between your banks, currency changes and ATM withdrawals are all `transfer`, linked in pairs by `transfer_group`, and none of them counts as spending. `pending_pairing` is a credit from your own name waiting to be paired or declared salary; it counts nowhere.
- `status`: a file row is `confirmed`. A manual entry in a bank account is `provisional` until a file row matches it, then `merged`, pointing to that row through `merged_into` so it is counted once; cash wallet entries are `confirmed` when entered, since no file will ever confirm them. A row waiting in the review queue is `held`. A card's waivable interest is `waivable` until the next statement credits it (the credit points to it through `offset_of`, and neither counts) or charges it (it becomes `confirmed`).
- Card balances are stored as negative numbers: the amount owed is a debt.
- `installment`: each installment counts as an expense when it posts, and installments are kept out of recurring-charge detection.
- `category_source`: `rule`, `ai` or `user`. A user's choice is never overwritten.
- `accounts.data_through`: drives the coverage labels and month completeness.
- `categories.group`: ant-spend detection only looks at `discretionary`.
- `insights.payload`: the exact numbers the AI received, kept so any report can be audited later.

## 7. Categorization and pattern analysis

Categorization runs as a cascade from cheapest and most certain to least; analysis is plain statistics over the categorized ledger.

**Categorization cascade**

1. **User rules.** A merchant you have corrected before always gets your category, and a manual entry keeps the category picked when it was added.
2. **Seed rules.** Keyword patterns for obvious cases: supermarkets, fuel, telecom, streaming, bank fees, salary.
3. **AI classification.** Unknown merchants are sent in one batch with the fixed category list. The answer is stored on the merchant, so each merchant costs one call, once.
4. **Uncategorized.** Anything the model is unsure about is left for you to label. A wrong category is worse than an empty one.

**Categories**

| Group | Español | English | Examples |
| --- | --- | --- | --- |
| Essential | Supermercado | Groceries | La Torre, Walmart, PriceSmart |
| Essential | Vivienda | Housing | Rent, maintenance |
| Essential | Servicios | Utilities | Electricity, water, gas |
| Essential | Teléfono e internet | Phone and internet | Tigo, Claro |
| Essential | Combustible y transporte | Fuel and transport | Gas stations, parking, tolls |
| Essential | Salud | Health | Pharmacy, doctor, lab |
| Essential | Educación | Education | Tuition, courses, books |
| Essential | Seguros | Insurance | Health, car |
| Essential | Comisiones e intereses | Fees and interest | Bank fees, card interest actually charged |
| Discretionary | Restaurantes | Eating out | Sit-down meals |
| Discretionary | Café y antojos | Coffee and snacks | Coffee shops, convenience stores |
| Discretionary | Delivery | Food delivery | Delivery apps |
| Discretionary | Transporte por app | Ride-hailing | Uber, inDrive |
| Discretionary | Suscripciones | Subscriptions | Streaming, apps, cloud |
| Discretionary | Compras | Shopping | Clothes, electronics, Amazon |
| Discretionary | Entretenimiento | Entertainment | Cinema, events, games |
| Discretionary | Cuidado personal | Personal care | Barber, gym |
| Discretionary | Regalos y donaciones | Gifts and donations | |
| Discretionary | Viajes | Travel | Flights, hotels |
| Discretionary | Pagos a personas | Payments to people | Direct transfers (DEBITO ACH) confirmed in review |
| Income | Salario | Salary | Salary credit from your own name, unpaired |
| Income | Intereses | Interest | Fondo interest, net of ISR |
| Income | Otros ingresos | Other income | |
| Transfer | Entre mis cuentas | Between my accounts | Checking and BAC, GTQ and USD |
| Transfer | Pago de tarjeta | Card payment | Checking to MasterCard |
| Transfer | Retiro de efectivo | Cash withdrawal | ATM, TELUS PRADERA 2 |
| Transfer | Ahorro | Savings | CUOTA FONDO to Fondo de Ahorro |

- Every category has a fixed internal key; names are labels in each language. Renaming never breaks rules or history.
- The user can add, hide or move a category to another group (for example, Ride-hailing to essential takes it out of ant-spend detection).
- Transfer categories can be renamed but not moved or deleted, because transfer pairing depends on them.
- Deleting a category that has transactions asks where to move them.
- A refund lowers its original category; it is not income.
- Unitemized cash is a computed line, not a category.
- Fund interest is recorded net of ISR: both statement rows (interest 222.00 and ISR -22.20) are stored so the statement reconciles, and both count as income under Interest, so the month shows 199.80. ISR is not an expense.
- Card interest counts under Fees and interest only when it is actually charged (section 5, card waivable interest).

**Built in milestone 4 (30 Nov 2026)**

- **Merchant keys drop per-charge IDs.** Spotify arrived as SPOTIFY P4869A9C59, P47440A8EC and P460EE57CF, three "merchants" that no rule or recurrence could learn. A trailing token mixing letters and digits, 6+ characters, is removed; stored keys were merged once.
- **Seed rules** (shared, by priority) cover the chains in real statements: La Torre, Walmart, Paiz (groceries); PedidosYa (delivery; PedidosYa Plus is a subscription); Uber rides (ride-hailing); Tigo, Claro; McDonald's, pizza, Taco Bell, Skillets; gas stations and parking; Spotify, Anthropic and other subscriptions; pharmacies, barbers, insurance, clothing, bookstores. A "CREDITO ACH" from a person is other income by default.
- **Two guards on seed category rules:** they never decide an ATM-shaped debit (it is asked as a possible cash withdrawal first) or a credit from the user's own name (it is paired first). Seed transfer rules (CUOTA FONDO, PAGO TARJETA) always apply, round amount or not.
- **Corrections (UC6).** Changing a category in Movimientos applies it to the whole merchant by default: the answer becomes the user's rule, and every movement of that merchant not set by hand follows, now and in future imports. Rows waiting in the review queue are answered there, not here.
- **Category editing (R14).** Renames, group moves (essential and discretionary) and hidden flags on default categories are stored per user, so other users keep the defaults; the user's own categories can be added and deleted, moving their movements to another category of the same kind.
- **Measured on the real files:** after August and September (13 rows left for the user out of 151, 12 corrections), October needed 8 category fixes out of 71 rows, all merchants seen for the first time. Done when: fewer than 10.

**Analyses**

The thresholds below are starting defaults I chose, to be tuned once real statements are loaded. All amounts are in the base currency. A month is a calendar month by transaction date across all accounts, since card statements close mid-month, and the current month stays out of trends until every account covers it.

| Analysis | Method | Minimum data |
| --- | --- | --- |
| Monthly summary | Income, expenses, savings rate = (income - expenses) / income, share per category | 1 month |
| Trend | Each category against its own 3-month rolling average, and month-over-month change | 3 months |
| Ant-spends | Discretionary purchases at or below a ceiling (default Q75, or its USD equivalent when the base currency is USD) that occur 4 or more times a month at the same merchant or category | 1 month |
| Recurring charges | Same merchant, amount within 10%, about every 30 days, seen 3 or more times; installments excluded | 3 months |
| Unusual month | Category total above its median plus 2 x median absolute deviation | 4 months |
| Timing | Spend by day of week and by week of month, for example the days after payday | 2 months |

**Built in milestone 5 (2 Dec 2026)**

- **Resumen** is the home page and opens on the current calendar month, partial or not, with each account's data-through date beside the numbers (the milestone's done-when).
- **What counts:** confirmed expense, income and charged-interest rows, in the base currency, by transaction date (purchase date on cards). Transfers, waivable charges, held and merged rows never count; rows waiting in the review queue count in no total until answered; provisional manual entries are shown apart. Unitemized cash and uncategorized spending are their own lines.
- **A month is complete** when every account that gates completeness covers all of it: from its first day (a card history starting on the 10th leaves that month partial) to its last. With the current files, September and October are complete; August is partial (card from 10 Aug) and November too (checking through 31 Oct).
- **Trends** compare each category with the month before (when complete) and with the average of the 3 complete months before; with fewer than 3, the dashboard says how many it has. Income and spending per month are charted (partial months lighter, marked *), with the same figures as a table.
- **BAC** is imported from the CSV only; a BAC PDF is recognized and pointed to the CSV.

**Built in milestone 6 (3 Dec 2026)**

- **Hábitos** shows the four analyses for a month (the latest complete one by default). Every finding expands to the movements it is made of, adding up to its figure, with a link to them in Movimientos (filtered by merchant).
- **Ant-spends:** merchant habits first, then category habits from the small purchases left; never essential categories, never installments. On the real files, October: 14 Uber rides, Q521.46 (Q6,257.52 a year), 25% of discretionary spending with a second, category habit.
- **Recurring charges:** a merchant whose charges all come about monthly (each gap 20–40 days, median 26–35), at least 3, with at most one step in price; otherwise the charges within 10% of its typical amount. A change above 3% between the last two charges is a price change (smaller drift is the exchange rate on a dollar charge, as with Spotify). Not seen for two cycles: maybe cancelled. Found on the real files: Tigo, Papasitos Barbershop, Spotify, Seguros GyT.
- **Unusual months:** median + 2 × MAD of the complete months before, with a 10% margin when the past is flat; needs 4 complete months (the month and 3 before) and says how many there are.
- **Unitemized cash:** withdrawals, logged cash spending and what counts found unlogged, per month.
- **Merchant keys** also drop a leading symbol (*TIGO GUATEMALA is TIGO GUATEMALA); stored keys were merged and the user's rules for them follow.

**What the ant-spend report shows**

- Per merchant or category: number of purchases, average ticket, monthly total, and the same habit projected over 12 months.
- The ant-spend share of total discretionary spending.
- The 3 habits with the highest yearly cost, since those are where a change pays off.

**Cash.** An ATM withdrawal is a transfer from a bank account into the cash wallet, not spending. Manual cash entries itemize what it bought; whatever is not itemized shows each month as unitemized cash, so the gap stays visible.

## 8. AI analysis layer

The model receives a compact JSON of computed metrics and returns a structured explanation. It never sees a raw statement and never does arithmetic.

**Model.** Google's Gemini API from phase 1, with the key stored as a Supabase Edge Function secret. The Google Cloud project needs billing enabled: on the free tier, Google may use prompts and responses to improve its products. Every call goes through one `AIProvider` interface with two methods, `classifyMerchants` and `writeMonthlyReport`, so changing provider means one new implementation. Nothing needs rebuilding between phases.

**Where the call runs.** The API key never reaches the browser. In phase 1 a locally served Supabase Edge Function holds the key and makes the call; in phase 2 the same function runs on Supabase.

**What is sent.** Merchant keys for categorization and monthly aggregates for the report, after redaction (section 9). Volume is small: new merchants plus one report a month. The report is written in the language set in preferences.

**Input: a metrics packet per month**

- Totals in the base currency: income, expenses, savings rate, unitemized cash, and whether the month is complete.
- Category table: this month, previous month, 3-month average.
- Ant-spend table: merchant, count, average ticket, monthly total, yearly projection.
- Recurring charges and any price changes.
- Flags from the unusual-month check.

**Output: fixed JSON schema**

- `summary`: 3 to 4 sentences on the month.
- `findings`: up to 5 items, each with the metric it refers to.
- `suggestions`: 3 actions, each with the habit, the proposed change, and the saving taken from the metrics packet.

Every number in the text is a placeholder that points to a key of the metrics packet (for example `{{ant.coffee.yearly}}`). Code fills in the values, formatted for the chosen language. Dates and month names are placeholders too, and counts are written as words ("tres", not "3").

**Guardrails**

- **Number check.** The model may not write any digit outside a placeholder, and every placeholder must point to an existing key of the packet. A report that breaks either rule is regenerated once, then discarded.
- **Grounded suggestions.** A suggestion must reference a row of the ant-spend or recurring table. Generic advice ("spend less on food") is rejected by the prompt and by the schema.
- **No financial product advice.** The report explains spending; it does not recommend loans, cards or investments.
- **Stored inputs.** The packet and the response are saved in `insights`, so a report can be reproduced or questioned.

**Built in milestone 7 (3 Dec 2026)**

- **One Edge Function, `ai`,** behind the `AIProvider` interface (`classifyMerchants`, `writeMonthlyReport`); Gemini is one implementation. The key is in `supabase/functions/.env` (git-ignored), read only by the function. The function checks the caller's session with Supabase Auth on every call: the platform's own JWT check was found off locally, and without this any request carrying the public key could spend model calls.
- **Model:** `gemini-3.5-flash-lite`, pinned, set with `GEMINI_MODEL`. `gemini-2.5-flash` is closed to new users, and on 3 Dec every full Flash model answered "high demand" (503). The function retries busy answers twice (after 2 s and 5 s).
- **Classification** sends only merchant names: never transfers, ACH credits or debits, deposits, the user's own name, or digit runs of 5+ (masked). Answers are stored on the merchant (asked once) and enter the cascade after the rules, under the same guards (ATM-shaped debits and own-name credits are never filed by AI). "Unsure" leaves the merchant for the user; the user's correction always wins. On the real files: 16 merchants sent, 10 confident answers (17 movements), 6 left for the user.
- **The report packet** turns every number, the month and every merchant or category name into a fact the model can only point at (`{{ant.dlc_uber_rides.yearly}}`): some names contain digits (CAFE BARISTA CB111). Spending more than earning is an explicit positive "overspent" fact, so the text never says "negative -Q465.21".
- **The number check** rejects any digit outside a placeholder, any unknown placeholder, any finding whose metric is not in the packet, and any suggestion that is not an ant-spend or recurring row with that row's yearly cost as its saving. One regeneration, told what was wrong; then the report is discarded (and the attempt kept in `insights`). October passed on the first attempt.

**Later (v2): ask questions in plain language.** "How much did I spend on delivery since August?" The model writes a read-only SQL query against the ledger, code runs it, and the model phrases the result. Same rule: code produces the number.

## 9. Privacy and security

Bank statements are among the most sensitive files a person has. Phase 1 keeps everything on your computer; phase 2 stores parsed transactions in the cloud, never the original files.

**Phase 1, local**

- The database and the files stay on your computer. Two outside calls: exchange rates (no personal data) and the AI API (redacted data only, as below).
- Full-disk encryption covers the data at rest. Sign-in and Row Level Security apply from version 1, so local development behaves like the hosted app.
- PDF passwords are asked for at import and never stored.
- Real statements and database files are in `.gitignore`; tests use synthetic statements.

**Phase 2, Supabase**

- Row Level Security on every table, so each signed-in user reads and writes only their own rows. It is needed even for one user, because the database API is reachable from the internet.
- Files are parsed in the browser and never uploaded; only standard rows and the file hash are stored.
- Sign-in with multi-factor authentication.
- Redaction before every AI call, from phase 1: account numbers, name, address, tax ID and references are removed. Categorization sends merchant keys only; the report sends aggregates only.
- The model API key is stored as an Edge Function secret, never in the front end or the repository, and the provider must not train on your data.
- Everything can be exported to CSV at any time.

Opening the app to other people (milestone 9) also needs a privacy policy, account deletion, and adapters for banks you do not use.

## 10. Stack, milestones, risks, open questions

**Stack (decided)**

All TypeScript. Supabase Edge Functions run TypeScript on a Deno runtime, not Python, so one language covers both phases; it is also the stack you already work in.

| Layer | Phase 1, local | Phase 2, Supabase |
| --- | --- | --- |
| Front end | Next.js (App Router) + TypeScript, Tailwind CSS, shadcn/ui with 21st.dev components, Motion for animation, Lucide icons, Recharts | Same, on a Next.js host (not decided yet; Vercel is one option) |
| File parsing | In the browser: pdf.js (words with positions), Papa Parse (CSV) | Same |
| Database | PostgreSQL in the local Supabase stack (Supabase CLI, Docker) | Hosted Supabase, same migrations |
| Analysis | SQL views and functions: monthly totals, rolling averages, medians, recurring detection | Same |
| Server logic | Database functions, plus Edge Functions served locally | Edge Functions |
| AI | Hosted model API, called from a locally served Edge Function | Hosted model called from an Edge Function |
| Exchange rates | Banguat daily reference rate, fetched by date from its free web service | Same, on a daily schedule |

A Python service (pdfplumber, pandas) would make PDF parsing easier, but in phase 2 it needs its own server outside Supabase, and statements would have to be uploaded to it.

**Milestones, in build order**

| # | Phase | Milestone | Done when |
| --- | --- | --- | --- |
| 1 | Local | Ledger and first bank: Next.js project, sign-in (email and password), schema with Row Level Security, accounts in GTQ and USD, the G&T checking adapter, reconciliation, deduplication | 3 real statements reconcile (G&T checking, August to October 2026) |
| 2 | Local | All your banks: remaining adapters, CSV mapping, overlapping-report handling, transfer pairing, coverage dates | A month of every account imports with no transfer counted as spending |
| 3 | Local | Manual entries: quick-add, cash wallet, matching, starting-point choice | A manual entry is confirmed by the next import without help |
| 4 | Local | Categories: seed rules, corrections, user rules | A new month needs fewer than 10 fixes |
| 5 | Local | Dashboard: base currency, provisional amounts, trends | The current month shows every account's data-through date |
| 6 | Local | Patterns: ant-spends, recurring charges, unusual months, unitemized cash | Every finding links to its transactions |
| 7 | Local | AI: merchant classification, monthly report, through the API | Reports pass the number check |
| 8 | Supabase | Deploy: hosted Supabase and front end, quick-add from the phone, multi-factor sign-in | Each row is reachable only by its owner |
| 9 | Supabase | Open to other people: privacy policy, account deletion, adapters for more banks | A new user can sign up, import a supported bank and delete their account |

Milestones 1 to 3 deliver most of the value: a correct ledger across all your accounts is useful before any AI is added. Later: plain-language questions, budgets.

**Risks**

| Risk | Mitigation |
| --- | --- |
| A bank changes its file layout | Reconciliation catches it at once; adapter tests on saved sample files |
| Statements are scanned images | Check one file per bank before coding; add OCR only if needed |
| A bank offers no CSV and no mid-month export (G&T today) | That account stays a month behind; manual entries fill the gap, and the statement confirms them or flags them |
| Manual entry stops after a few weeks | It is optional; files still give the full picture, just later |
| A transfer counted as spending | Transfer pairing, plus a review list of likely unpaired transfers |
| The bank's exchange rate differs from Banguat's | Reconcile in each account's currency; convert only for reports |
| AI API cost, outage or provider change | Low volume; one interface, so switching provider is one implementation; rules and numbers work without AI |
| Bank data in the cloud (phase 2) | Row Level Security, original files never uploaded, redaction before hosted AI |
| Too little history for trends | Import past statements first |

**Answered (18 Nov 2026)**

| # | Question | Answer |
| --- | --- | --- |
| 2 | What can be downloaded | Monthly statements; BAC month-to-date CSV. G&T has no partial or daily export (corrected 24 Nov) |
| 3 | File type | Real-text PDF and CSV; no Excel |
| 4 | History available | Monthly statements, up to about a year back |
| 5 | USD on cards | USD purchases are reported in USD |
| 6 | Who uses it | Replaced on 24 Nov: multi-user from version 1 |
| 7 | Cash | Added manually and marked as cash; ATM withdrawals feed the cash wallet |
| 8 | Where entries are made | On the computer, for now |
| 9, 10 | Language and base currency | User preferences |
| 11 | Parsing | In the browser; storage later if needed |
| 12, 13 | AI | Google Gemini API in both phases, key in Supabase; Banguat rate confirmed for reports (15) |

**Resolved (18 to 24 Nov 2026)**

- [x] 16\. TELUS PRADERA 2: cash withdrawals. Unclear rows go to a review queue.
- [x] 17\. DEBITO ACH: transfers to other banks with no description; asked in the review queue unless paired.
- [x] 18\. CUOTA FONDO: transfer to the untouched Fondo de Ahorro.
- [x] 19\. Salary: paid into Banco Industrial and forwarded to G&T checking.
- [x] 20\. Banks: checking, card and fund at G&T Continental; salary at Banco Industrial; savings at BAC.
- [x] 21\. BAC sample: month-to-date CSV, reviewed.
- [x] 22\. Banco Industrial is not imported; a rule marks the G&T credit from your own name as salary.
- [x] 23\. BAC debits: a savings insurance (cancellation requested) and an old unpaid debit. BAC is expected to hold deposits only; any debit there goes to the review queue as unexpected.
- [x] 24\. BAC history: not needed; tracking starts with the November transfer.
- [x] 25\. BAC deposits come from G&T checking and pair with its DEBITO ACH.

**Review round (24 Nov 2026)**

| # | Question | Answer |
| --- | --- | --- |
| R1 | Scope of multi-user in v1 | Sign-in, Row Level Security and per-user data; opening to other people is milestone 9 |
| R2 | Shared or per-user data | Reference data shared; everything else per user; AI merchant categories private in v1 |
| R3 | Card balance sign | Stored negative, as a debt |
| R4 | Card reconciliation | Separate Q and $ blocks; ledger closes at the total balance with the waivable charge stored as `waivable`, never spending (section 5) |
| R5 | Card row date | Both stored; analysis uses the purchase date |
| R6 | Changing the base currency | Recalculates every row; past reports keep their currency |
| R7 | Review queue | `held` status plus `review_items`; held rows do not count |
| R8 | First adapter | G&T checking, with the August to October 2026 PDFs |
| R9 | Month completeness | Fondo and BAC do not decide it |
| R10 | G&T partial and daily reports | None; manual entries until the statement, which confirms or flags them |
| R11 | BAC month close | A download after month end covering the whole month |
| R12 | Installments | Each counts as it posts; excluded from recurring detection |
| R13 | Fees, interest, ISR | Fund interest net of ISR; ISR is not an expense; card interest counts only when charged |
| R14 | Categories | Proposed list adopted, editable (section 7) |
| R15 | GTQ and USD pairing | Within 3% |
| R16 | Start from today | Earlier statement rows ignored |
| R17 | AI reader for unknown PDFs | Dropped; the AI never sees a statement |
| R18 | AI report numbers | Placeholders only; any digit outside one rejects the report |
| R19 | Salary rule | Pair first, wait for coverage, then salary; a personal rule |

No open questions block milestone 1. Decided 24 Nov: multi-user from version 1; Next.js, Tailwind CSS, shadcn/ui with 21st.dev components, Motion and Lucide icons (withanimation.app dropped: it is SwiftUI only); the GitHub repository is managed by the owner. Thresholds (ant-spend ceiling, matching windows) are tuned once real data is loaded.

**Sources**

- [Banco de Guatemala: exchange rate web service](https://www.banguat.gob.gt/variables/ws/TipoCambio.asmx)
- [Banco de Guatemala: web service terms of use](https://www.banguat.gob.gt/tipo_cambio/TipoCambio/OtrosServicios)
- [Supabase: Edge Functions](https://supabase.com/docs/guides/functions)

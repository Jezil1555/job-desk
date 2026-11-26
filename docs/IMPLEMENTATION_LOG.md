# Implementation log

## 2026-10-29 — Phase 1 (Command Centre foundation)

### Audit findings (before)
- Static PWA, single 900-line `app.js`; Supabase (Postgres + Auth + Realtime + `send-push` Edge Function + pg_cron); Render static site from GitHub.
- "Projects" were really workspaces; thin task model; no follow-ups, milestones, calendar, tests, or migrations in the repo.

### Changes
- **Migrations committed** (`supabase/migrations/`), including the 4 previously applied directly.
- **Data safety**: snapshot in `backup.b20261029_*` (non-API schema) before restructuring. 1 real task and 4 workspaces carried over; "To do" → "Not started".
- **Schema** (`20261029140000_phase1_command_centre.sql`): `projects`→`workspaces` (ids kept), `workspace_members` with owner/member/viewer; new `projects`, `milestones`, `contacts`, `task_contacts`, `task_dependencies`, `follow_ups`, `follow_up_logs`, `activity` (append-only audit); task engine fields; `project_health` view; `search_all()`; `reopen_task()`; `run_reminders()` (5-min cron, idempotent). Rules in `docs/RULES.md`.
- **Frontend** rebuilt as ES modules (no build step kept): `js/main.js` shell/router, `js/logic.js` rules, `js/util.js` time zones, `js/api.js` data, views (Command Centre, My Tasks list/board, Workspaces, Project, Calendar month/week/day, Follow-ups, Search, Alerts, Settings), sheets (task detail, Quick Capture, project/milestone/follow-up/workspace/contact forms). Persistent sidebar ≥1000px; bottom nav + More on phones. Finance, Goals, Notes, Reports shown as honest "planned" pages.
- **Time zones**: stored UTC, displayed in the profile time zone (default Asia/Qatar).
- **Exports**: tasks CSV and full JSON backup from Settings.

### Verification
- Unit tests: `npm test` → 17/17 pass (rules + time-zone conversion).
- Database tests: `supabase/tests/phase1_tests.sql` → 47/47 pass in a rolled-back transaction with two throwaway users (rules, RLS for outsider/viewer/member/anon, reminders de-dup, health, recurrence). Verified no test data persisted.
- End-to-end UI: `python3 tests/e2e/run.py` → 37/37 pass (desktop + phone, light + dark, against an in-memory API fake; no console errors, no horizontal overflow).
- Security advisor: remaining warnings are intentional — access-check helpers and owner-only RPCs must be callable by signed-in users (each checks the caller internally; covered by tests); `pg_net` lives in `public` (Supabase default); leaked-password protection needs enabling in the dashboard.

### Known limitations / remaining issues
1. Supabase **Site URL** still `localhost` → email confirmation links land on localhost (account is still confirmed). Fix in dashboard: Authentication → URL Configuration.
2. **Leaked-password protection** off (dashboard toggle).
3. Phone push delivery verified server-side only; needs a real-device check.
4. E2E tests use an API fake (the sandbox can't reach Supabase); live smoke test done by the user.
5. Attachments wait for Phase 2 storage; Quick Capture says so.
6. Tasks load all open + 120 days of closed (older on demand). Fine for personal scale; server-side pagination for very large lists is a later step.

### Next (Phase 2)
Notes & documents (private storage, signed URLs), goals & habits, reports (daily overview, weekly executive review, project reports), activity views per workspace, mobile refinements.


## 2026-10-29 — Phase 2 (Notes, documents, goals, habits, reports)

### Changes
- **Schema** (`20261029160000_phase2_knowledge_goals.sql`, applied): `notes` (note/meeting/decision, full-text search), `documents` (file or link), `record_links`, private storage bucket `documents` with membership-based policies; private per-user `goals`, `goal_updates`, `habits`, `habit_logs`, `health_logs`, `weekly_reviews`; `search_all()` now covers notes and documents; audit + realtime on notes/documents/links. Additive only — no existing data changed.
- **Frontend**: Notes & Documents screen (tabs, filters, tags, decision log), note editor with linking and "create tasks from action items" (reviewed, no invented dates), document upload/link/open/delete; "Notes & documents" panel on every task and project; attachments in Quick Capture; Goals & Habits (today check-in, week grid, streaks, 30-day rate, goals by horizon with objectives and progress updates, optional health log with weight trend); Reports (daily overview, weekly review with save, project plan-vs-actual, workload, CSV exports, print/PDF); workspace "Notes & docs" and "Activity" tabs; "Habits today" on the Command Centre. Service worker cache → `jobdesk-v4`.
- Rules documented in `docs/RULES.md`.

### Verification
- Unit tests: `npm test` → 29/29 (adds 12 for habits, streaks, action items, weekly report, workload, milestones, CSV).
- End-to-end UI: `python3 tests/e2e/run.py` → 71/71 (adds 34: meeting → reviewed tasks with no deadlines, decision validation, file upload to workspace folder + signed link + delete, habit tick/untick and future lock, goal progress, health log, daily/weekly/project/workload reports, weekly review upsert, CSV download, workspace tabs, note search, phone layouts).
- Database tests: `supabase/tests/phase2_tests.sql` → 31/31 pass on the live project in a rolled-back transaction (owner/viewer/outsider/anonymous access to notes, documents, links and stored files; cross-workspace and missing-record links rejected; goals/habits/health/reviews private even from co-members; habit date rule; audit). Verified afterwards: no test users, workspaces or files left; documents bucket private, 25 MB limit. Storage rows can't be deleted from SQL (Supabase guard), so file-delete access is tested through the write check its policy uses.
- Security advisor (2026-10-30): no new findings from Phase 2; remaining warnings are the intentional ones listed under Phase 1.
- Deployed: Render deploy `dep-dbhnfmh5efls7394ek40` live.

### Known limitations
- Linking an existing note/document from a task uses a numbered picker; a searchable picker is a later refinement.
- Health log has no charts beyond the weight trend.


## 2026-10-30 — Phase 3 (Finance & CFO)

### Changes
- **Schema** (`20261030090000_phase3_finance.sql`, `20261030110000_fin_tighten_grants.sql`, applied): `fin_entities`, `fin_members`, `fin_accounts` (personal and business templates), `fin_parties`, `fin_journals` + `fin_lines` (double entry), `fin_invoices` + `fin_invoice_lines`, `fin_items` + `fin_stock_moves` (moving-average cost), `fin_payments` + `fin_allocations`, `fin_statement_lines`, `fin_budgets`, `fin_files` (private `finance` bucket), `fin_audit`; view `fin_invoice_totals`; functions to post, reverse, post/void invoices, record/void payments, adjust stock, match/unmatch statements, add members; hourly `fin_reminders()` job. Additive only.
- **Books created** (empty, no balances): Personal & Family (QAR, personal template), Dlusso Bespoke (QAR), Fitness Hub (QAR), The Burgery Thrissur (INR); each linked to its workspace, owned by Jezz.
- **Frontend**: Finance home (all books + combined view at management rate), per-entity Overview, Entries (journal editor with live balance check, drafts, reversal), opening-balances wizard, quick Expense/Income/Transfer, Invoices, Bills, Payments, Banking (CSV import, match, create entry, ignore), Accounts + ledger, Customers & suppliers with balances, Stock, Budgets, Reports (P&L, balance sheet, cash flow, trial balance, ageing, general ledger; print/PDF and CSV), Settings (members/roles, lock date, financial year, audit log); receipts on entries/invoices/payments; bills & invoices shown on linked tasks. Service worker cache → `jobdesk-v5`.

### Verification
- Unit tests: `npm test` → 44/44 (adds 16 finance calculations: posted-only, TB, P&L, balance sheet, cash flow, ledger, invoice status, ageing, budget variance, entry checks, FX, bank CSV/dates, match candidates).
- Database tests: `supabase/tests/phase3_tests.sql` → 73/73 on a local Postgres 16 (with `supabase/tests/local/stubs.sql`) and 73/73 on the live project in a rolled-back transaction with throwaway users and test books. Verified afterwards: no test users, books, entries, files or notifications left. Re-checked after the grant change (posting still works; signed-out visitors and internal helpers blocked).
- End-to-end UI: `python3 tests/e2e/run.py` → 99/99 (adds 28 finance checks incl. opening balances, quick expense, unbalanced entry refused, invoice → part payment → status, P&L/BS/TB figures, CSV export, statement import + match, budget, phone layouts).
- Security advisor: finance functions no longer callable by anonymous visitors; remaining warnings are the intentional signed-in helper/RPC functions (each checks the caller), `pg_net` in public, and leaked-password protection (dashboard).

### Known limitations
- Invoices and bills are in the entity's base currency; foreign-currency amounts can be noted on entry lines but aren't revalued.
- No tax/VAT/GST engine yet (Qatar has no VAT; India GST for The Burgery would be a later addition).
- Average cost uses all movements to date (not date-sensitive back-dating).
- Recurring bills and earmarked-fund rules are not automated yet.


## 2026-10-30 — Phase 4 (AI & integrations)

### Changes
- **Smart Quick Capture** (`public/js/smart.js`): dates/times/follow-up/#workspace/@owner/!priority parsed into removable chips; form values win; nothing invented.
- **Daily briefing** line on the Command Centre (rule-based).
- **Message drafts** for follow-ups and waiting tasks: polite/firm templates, open in WhatsApp or email, copy, "I sent it — log it".
- **Calendar link**: migration `20261030130000_phase4_calendar_ai.sql` (`calendar_feeds` with hashed tokens, `create_calendar_feed`, `revoke_calendar_feed`, service-role-only `calendar_feed_events`); edge function `calendar-feed` (iCal, verify_jwt off — the token is the credential); Settings card with Apple/Google instructions.
- **AI assistant**: edge function `assistant` (verify_jwt on, opt-in per user, daily limit, usage log `ai_usage` without content). Actions: rewrite a message, suggest meeting action items, draft the weekly review notes, suggest accounts for unmatched bank lines — all review-only.
- **Push reliability**: `20261030140000_push_timeout.sql` raises the database→push-function timeout from 8 s to 30 s (one push this morning timed out on a cold start).
- Service worker cache → `jobdesk-v6`.

### Verification
- Unit tests: `npm test` → 58/58 (adds 9 capture/briefing/draft, 2 iCal, 3 assistant prompt/validation/request tests — no network).
- Database tests: `supabase/tests/phase4_tests.sql` → 17/17 on the live project, rolled back (token hashing, own-row visibility, no direct writes, feed contents and exclusions, other users' items never included, bills only when chosen, new link revokes old, turn-off revokes, signed-in users can't read feeds by token, signed-out can't create links, usage log not writable).
- Live functions: `calendar-feed` returns 404 for unknown/ malformed tokens (exercises the service-role RPC path); `assistant` rejects requests without a session (401).
- End-to-end UI: `python3 tests/e2e/run.py` → 118/118 (adds 19: briefing, capture chips and chip removal, "tomorrow 3pm @adil" stored correctly, drafts send nothing until logged, calendar link shown once, AI opt-in, AI suggestions for action items / weekly notes / bank lines only populate review UI).
- Security advisor: no new findings beyond the intentional signed-in RPCs.

### Needs from the owner
- AI: add `ANTHROPIC_API_KEY` under Supabase → Edge Functions → Secrets, then turn it on in Settings. Until then AI buttons stay hidden and everything else works.
- Not verified: a live AI call (no key yet) and a calendar app subscribing to a real link (the sandbox can't reach Supabase; the iCal output is unit-tested).

## Phase 5 — Partner accounts (Dlusso ↔ Jezz receivables), 30 Oct 2026
- Migrations `20261030160000_partner_accounts.sql`, `20261030170000_partner_settles.sql`: `fin_partner_links`, `fin_partner_txns`, `fin_partner_docs`; RPCs `fin_partner_link_create`, `fin_partner_record`, `fin_partner_update` (descriptive fields only, reason required), `fin_partner_reverse` (both books), `fin_partner_sync_mirror`, balance functions. Journal source `partner`, reversible only through the module.
- Posting: funding Dr expense/inventory/liability, Cr 2300 Partner current accounts (party = partner); reimbursement Dr 2300, Cr business bank/cash. Mirror in personal books: Dr 1100 Money owed to me (party = business), Cr chosen personal account (default 3900 Opening balances). Funding can never hit the business bank/cash/card or income/equity; reimbursements can't exceed the balance.
- Tests: `supabase/tests/phase5_partner_tests.sql` 61/61 locally, 59/59 on production (rolled back, before the settles test was added); unit 71/71; e2e 139/139.
- Import (production, as Jezz): 16 lines PR-0001…PR-0016. Lines 1–9 = historical QAR 7,066 (`legacy_7066`). September lines dated 30 Sep 2026, `month_only_date`, payment date blank. Best-guess accounts flagged (PR-0001, 0010, 0012, 0013). PR-0016 settles PR-0015. New account 6410 Vehicle expenses. Verified: Dlusso 2300/Jezz = 9,623.50 Cr; Personal 1100/Dlusso = 9,623.50 Dr; both trial balances balance.
- COA mapping used: 1200 Partner receivable → Dlusso 2300 (liability) + Personal 1100 (asset); 1300 Fabric → 1200 Inventory; 5100 COGS → 5000; 6100 Staff → 6100; 6200 Freight → 6400; 6300 Vehicle → 6410 (new); 6400 General → 6900; 6500 Bank charges → 6500.

## Live Google Calendar sync, 30 Oct 2026
- Migration `20261030190000_google_calendar_sync.sql`: `calendar_sync` (status, own row readable), `gcal_tokens` (no client access), `dispatch_gcal` triggers on tasks → pg_net → edge function `gcal-sync/task` with a shared secret.
- Edge function `gcal-sync` (verify_jwt off, own checks): status/start/resync/disconnect (user session), `/callback` (signed 10-minute state), `/task` (secret). Scope `calendar.events` only. Deterministic event ids per task + kind, so retries never duplicate; completed/cancelled/deleted tasks remove their events; reassigned tasks move calendars.
- Tests: 8 unit, 5 e2e, 6 live DB checks (rolled back); live probes 403 / 401 / forged state → "expired".
- Needs secrets GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (Google Cloud OAuth web client, redirect URI shown in Settings).

## Finance redesign — simple personal money screens, 2 Nov 2026
- Migration `20261102090000_simple_money.sql` (applied to production): `fin_obligations`, `fin_imports`, `fin_import_rows`, `fin_balance_checks`; `fin_money_post`, `fin_import_add`; fin_files can attach to obligations/imports; personal books get 2250 Personal loans (friends & family) and 6850 Interest on loans & cards; AI log accepts `extract_money`. Rollback `supabase/rollback/20261102090000_simple_money.down.sql` (refuses once imported lines are posted).
- Frontend: `public/js/money.js` (pure logic: classification, month summary, FIFO receivables, SMS reader, suggestions), `views/money.js` (Overview, Transactions, Owed to me, I owe, Accounts, Monthly report, Advanced), `sheets/money.js` (Capture, manual entry, review, drill-downs, existing debts, bank balance check). Personal books route here; business books unchanged. Light theme default.
- Assistant: new `extract_money` action (text, PDF or image → transactions, ids validated, no guessed dates).
- Tests: DB 62/62 locally (finance suites re-run on top: phase 3 73/73, partners 61/61, inter-entity 21/21, production 24/24, FX 29/29; phase 3 seed count updated for the 2 new accounts); rollback verified (schema identical). Unit 95/95. Browser 233/233 (20 new).
- Not yet done: live rolled-back DB run (the database tool's confirmation prompt timed out), redeploying the `assistant` function with `extract_money`, and `ANTHROPIC_API_KEY` (still with the owner) — photo/PDF reading needs both.

## Multi-currency money + one Capture button, 2 Nov 2026
- Migration `20261102150000_multi_currency.sql` (applied to production): `fin_accounts.currency` with guard; `fin_lines_fx_guard` (foreign-account lines must carry their own-currency amount); `fin_money_fx` (rate used and its source); `fin_import_rows.base_amount/rate_source`; `fin_budgets.native_currency/native_amount`; 6870 Exchange differences in personal books; `fin_partner_record`/`fin_partner_post_mirror` store and use `mirror_amount`/`mirror_fx_amount` for cross-currency businesses (same-currency behaviour unchanged); `fin_money_post` takes currency, foreign amount, transfer arrival amount, business amount, and kind `opening`; `fin_money_link_business`. Replaced functions snapshotted; rollback `supabase/rollback/20261102150000_multi_currency.down.sql` verified (schema identical).
- Fitness Hub base currency QAR → BHD (no entries existed).
- Screens: currency on Enter-it-myself (planning-rate prefill, editable, marked actual when changed), review rows show the foreign amount plus base amount, "Add an account" in any currency with opening balance, native balances on Accounts, foreign amounts in Transactions, new Budget tab, budget vs actual in the Monthly report, "Link business" button.
- UI: single Capture (top bar / phone centre button, route-aware); sidebar Quick capture and Home inline button removed; larger J. Desk wordmark, J. mark moved to the sidebar footer.
- Tests: DB 27/27 new; re-run on top: phase 3 73/73, partners 61/61, inter-entity 21/21, production 24/24, FX 29/29, simple money 62/62. Unit 96/96. Browser 245/245 (12 new).
- Live rolled-back DB run still pending the owner's approval of the database tool prompt.

## 2026-11-10 — Wall board (`#/board`)
- New full-screen view for a spare monitor: one column per active workspace, open top-level tasks sorted overdue → deadline → priority, with "Done today" at the foot of each column. KPI strip (pending, overdue, due today, waiting/blocked, done today) and a clock in the profile time zone.
- Live through the existing realtime channel; also refetches every 5 minutes as a safety net and re-renders every minute so "overdue" stays current. Keeps the screen awake (Wake Lock) where the browser allows. `F` toggles full screen; "Hide empty" is remembered per screen.
- Read-only view of existing data: no schema change. Opened from Tasks → "Wall board". Files: `js/views/wall.js`, `main.js`, `views/tasks.js`, `styles.css`, `sw.js` (cache v23).
- Verified: unit tests 96/96; e2e 251/251 including new wall-board checks.

## 2026-11-10 — Tasks as milestones (baseline / actual / delay)
- Migration `20261110120000_task_milestone_dates.sql`: `tasks.baseline_due_at`, `actual_date`, `due_today_for`; trigger `tasks_zz_dates`; RPC `rebaseline_task`; `run_reminders` adds due-today and days-late wording, project name in alerts. 6 existing tasks backfilled (baseline = current deadline) with triggers off.
- Project page: **Tasks & timeline** table (target, was-date, actual, delay, subtasks, files) replaces the open/completed lists; hero gains **Finish** (forecast + delay). Workspace project list shows finish date and delay. Task panel shows a Baseline / Target / Actual / Delay box with editable actual date.
- Verified live in a rolled-back transaction: baseline set and kept, actual auto + editable, future actual rejected, reopen clears actual, rebaseline works, overdue alert "3d late". Not verified: "target moved by someone else" alert (QCLOUD has one member). Unit 102/102, e2e 254/254.

## 2026-11-26 — Documents & contracts register
- Migration `20261126160000_documents_register.sql` (additive: 7 nullable columns + checks + index on `documents`); rollback `supabase/rollback/20261126160000_documents_register.down.sql` (keeps files, copies register details into notes). Verified on production in a rolled-back transaction before applying.
- Frontend: `js/registry.js` (pure rules: types, expiry state, grouping, validation), `js/views/docs.js` (page, upload/edit sheet, open/delete), route `#/docs/<dlusso|commerx>/<company|staff>`, sidebar + bottom-nav entry, `uploadDocument` passes extra columns. Service worker cache v46.
- Tests: unit 107/107 (5 new); new e2e `tests/e2e/docs_register.py` 23/23 (desktop + phone light/dark). `simple_work.py` unchanged before/after (30 checks then its existing `.sw-prev` timeout); `run.py` is stale (waits for `#homeCap`, removed earlier) — not touched.

## 2026-11-26 — Private document vault + share links
- Migration `20261126180000_vault.sql`: `vault_entities`, `vault_categories`, `vault_docs`, `vault_shares` (owner-only RLS, guards), private `vault` bucket with per-user folder policies, `vault_share_resolve()` (service role only). Rollback refuses while vault documents exist. Core tables and token default checked on production in a rolled-back transaction.
- Edge function `vault-share` (verify_jwt off; token is the credential) → title, sender, 10-minute view/download links.
- Frontend: `views/docs.js` rewritten as the vault (home, entity, personal, upload/edit, share sheet with copy/WhatsApp/turn off), public page `s.html` + `js/share.js`, `/?signup=1` opens sign-up, one-time move of the earlier register documents. Service worker v47.
- Tests: unit 108/108; e2e `docs_register.py` 28/28 (move, privacy against another login's rows, entity/category/staff/personal, share, public page, revoke, signup link, phone light/dark).

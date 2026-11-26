# Job Desk — business rules

These rules are enforced in the database (triggers, constraints, row-level security) and mirrored in `public/js/logic.js` for instant feedback. The database is the authority.

## Tasks
| Rule | Where enforced |
|---|---|
| Statuses: Inbox, Not started, In progress, Waiting on someone, Blocked, Completed, Cancelled | check constraint |
| Priorities: Critical, High, Medium, Low — independent of status | check constraint |
| **Waiting** requires who you're waiting on (text or linked contact) | `tasks_before_write` |
| **Blocked** requires a description of the blocker | `tasks_before_write` |
| **Cancelled** requires a reason | `tasks_before_write` |
| **Complete** requires: every completion criterion ticked, no open subtasks, no open prerequisite tasks | `tasks_before_write` |
| Leaving **Completed** requires a recorded reason (only via `reopen_task(task, reason)`); reason is kept in the activity log | trigger + RPC |
| Owner must be a member of the task's workspace; project/milestone/parent must belong to the same workspace | `tasks_before_write` |
| Deleting a task is a soft delete (`deleted_at`), audited and restorable | client + audit trigger |
| Deadlines and follow-up dates are never invented: Quick Capture saves them as empty unless entered | client |
| Recurring tasks: completing one creates exactly one next occurrence, shifted from the deadline (weekdays skip Fri/Sat) | `tasks_after_write` |

### Progress
- Task **with subtasks**: completed subtasks ÷ subtasks that aren't cancelled. Read-only; manual progress is kept but not shown while subtasks exist.
- Task **without subtasks**: the manually set value; 100% on completion.

### Dependencies
- A task is **ready** when every prerequisite is Completed or Cancelled.
- A **dependency failure** is an open prerequisite that is itself overdue.
- Circular dependencies are rejected.

## Projects
- **Progress**: if the project has milestones → weight of milestones with an actual date ÷ total weight. Otherwise → completed top-level tasks ÷ top-level tasks that aren't cancelled. Neither → no progress shown.
- **Calculated status** (first match wins):
  1. Completed — has tasks or milestones, none open, all milestones achieved
  2. Blocked — a critical milestone is overdue, or a critical/high task is blocked
  3. At risk — any milestone overdue, a critical/high task overdue, target date passed with open work, or no task activity for 14 days with open work
  4. Planned — start date in the future and no task started
  5. On track — otherwise
- **Manual override** requires a reason; the calculated status is always shown next to it.
- Milestone variance uses real dates only: late = actual − planned; an open milestone past its planned date shows days overdue. Missing actual dates are never assumed.

## Follow-ups
- Party required: a linked contact or a typed person/organisation.
- Reminder fires **once per next-follow-up value**; changing the date re-arms it.
- On the **escalation date** the item becomes Escalated and the owner is alerted once.
- Nothing is ever sent to the other party automatically.

## Reminders (server-side, `run_reminders()`, every 5 minutes via pg_cron)
| Reminder | De-duplication |
|---|---|
| Overdue task | first when deadline passes, then at most every 24h while open |
| Due within 24h | once per deadline value (`due_soon_for`) |
| Task follow-up date reached | once per value (`followup_reminded_for`) |
| Follow-up tracker due | once per value (`reminded_for`) |
| Escalation | status change to Escalated prevents repeats |
Rows are locked with `FOR UPDATE SKIP LOCKED`, so overlapping runs can't double-send.

## Access (row-level security)
| Role | Read | Write |
|---|---|---|
| Workspace owner | everything in the workspace | everything; manage people & roles; delete workspace |
| Member | everything in the workspace | tasks, projects, milestones, follow-ups, contacts, comments |
| Viewer | everything in the workspace | nothing |
| Not a member / signed out | nothing | nothing |
The audit log (`activity`) is written only by triggers and can't be edited or deleted by users. Finance permissions will be per entity (Phase 3).

## Command Centre "attention" ranking
Overdue task (100 + priority) › Escalated follow-up (90) › Critical milestone overdue (88) › Project blocked (85) › Blocked task (80 + priority) › Follow-up due (75) › Response overdue (72) › Task follow-up due (70 + priority) › Milestone overdue (68) › Project at risk (65) › Due today (60 + priority) › Critical due within 2 days (55).

## Notes, decisions & documents (Phase 2)
- Notes belong to one workspace. Kinds: **note**, **meeting** (date, attendees), **decision** (decision text required; status proposed → decided → superseded; deciding stamps the date).
- Meeting action items are lines starting with `- [ ]`, `TODO:`, `Action:`, `AI:` or `->`. Ticked items (`[x]`) are skipped. They are only *proposed*: you review titles and owners, nothing is created until you confirm, and **no deadline is added**. Created tasks are linked back to the meeting.
- Documents are either a **file** (private bucket `documents`, max 25 MB, stored at `<workspace>/<uuid>/<safe name>`) or a **link** (http/https only). Files open through signed links that expire after 10 minutes; nothing is ever public.
- Links (`record_links`) connect a note or document to a task, project, contact, follow-up or note **in the same workspace**; links to missing records or other workspaces are rejected, and links disappear when either side is deleted.
- Access: members read; owners/members add and edit; viewers read only; outsiders and anonymous visitors see nothing (tables and storage). Notes and documents changes go to the audit log.

## Goals, habits & health (Phase 2)
- Private to the signed-in user in every case — co-members of a shared workspace cannot see them.
- Goals: horizon long-term → yearly → quarterly → monthly → weekly; objectives nest under a goal. Progress = current ÷ target (capped 0–100); no target = no percentage. Achieved stamps the date.
- Habits: every day, specific weekdays, or N times a week (weeks start Sunday). A check-in can be back-filled but not made more than one day ahead. Streak counts consecutive scheduled days (or weeks meeting the target); an unfinished today doesn't break it.
- Health log (weight, workout, walk, wellness note) is optional and deletable.

## Reports (Phase 2)
- Every figure is counted from stored records at the time shown. On-time completion = completed in the week ÷ (completed + due in the week and still open).
- Weekly review (wins, issues, priorities, notes) is private, one per week, saved with a snapshot of that week's numbers.

## Finance (Phase 3)
- **Separate books per entity.** Each set of books (Personal & Family, Dlusso Bespoke, Fitness Hub, The Burgery Thrissur, or any new one) has its own members, base currency, chart of accounts, entries and reports. Access is granted per set of books (owner / bookkeeper / viewer) and is independent of workspace access. Personal books are visible only to the people added to them.
- **Double entry.** Entries start as drafts. Posting requires at least two lines, debits = credits > 0, active accounts from the same books, and a date after the lock date. Drafts never affect any figure.
- **No edits after posting.** Posted entries and their lines can't be edited or deleted; they are reversed (a mirror-image entry is posted with a reason, and both are linked). Invoices, bills, payments and stock adjustments are corrected by voiding them, which reverses their entry.
- **Numbering** is automatic and sequential per set of books: entries #1, #2…; invoices INV-0001…; bills BILL-0001…. The supplier's own number goes in "Supplier's bill number".
- **Invoices & bills** post: sale → Dr receivable / Cr income (plus Dr cost of sales / Cr inventory at moving-average cost for stock items); bill → Dr expense/asset or inventory / Cr payable. Due dates are optional and never invented. A posted invoice can only have its due date, notes and task link changed.
- **Payments are recorded only by a person**, against a cash, bank or card account, and can be applied to open invoices/bills of that customer/supplier (never more than is outstanding). Completing a task linked to a bill never marks it paid. A payment matched to a bank statement must be unmatched before it can be voided.
- **Stock**: purchases on bills add stock at cost; sales remove it at average cost; selling more than is on hand is refused. Opening stock is posted against opening equity; count corrections against cost of sales.
- **Bank reconciliation**: CSV statements are imported (dates read day-first; money in positive), duplicates are skipped, and each line is matched to a posted entry on the same account with the same amount, ignored, or turned into a new posted entry.
- **Period lock**: owners can lock books up to a date; nothing dated on or before it can be posted, reversed or voided.
- **Budgets** are plans kept separately from actuals; variance is shown as favourable (+) or unfavourable (−).
- **Reports** (P&L, balance sheet, cash flow, trial balance, receivables/payables ageing, general ledger) are calculated from posted entries only. Unclosed profit is shown as current earnings. Cash flow is direct-method, classified by each entry's main counterpart account.
- **Combined view** on the Finance page converts each entity at the management rate in Settings (default 26.10 INR = 1 QAR) for planning only; entity books are never converted.
- **Reminders**: owners and bookkeepers are notified once when a posted bill is due within 3 days, and once when a bill or customer invoice becomes overdue.
- **Audit**: every change to books, members, accounts, entries, invoices, payments, statement lines and budgets is written to an append-only finance log that members can read.
- Receipts and invoices are stored in a private `finance` bucket and open through links that expire after 10 minutes.

## Simple money screens (personal books, 2 Nov 2026)
- **Personal books open on plain-language screens**: Overview (Owed to me, I owe, Cash & bank, Net position — each clickable), Transactions, Owed to me, I owe, Accounts, Monthly report. The full accounting (entries, claims, bills, payments, bank reconciliation, chart of accounts, budgets, reports, settings) sits under **Advanced**, unchanged.
- **One posting function** (`fin_money_post`) turns what happened — spent, income, moved money, lent, got paid back, borrowed, paid a loan or card, paid for a business, business paid me back — into a balanced, posted entry through `fin_system_journal` (lock date, balance, numbering apply). Entries are ordinary posted entries and are corrected only by reversal.
- **Paid for a business** goes through the partner account (`fin_partner_record`): personal bank/cash/card down, receivable from the business up, and the cost booked in the business's own books against "payable to partner". It is never personal spending. **Business paid me back** clears both sides and is never income. Can't exceed what's owed.
- **Own transfers** are neither income nor spending. **Card bills** can't exceed what the card shows owed (so purchases aren't counted twice). Loan payments split principal and interest (interest → 6850). Repayments to you can't exceed what that person owes.
- **Capture** reads Excel/CSV statements and pasted bank SMS/email on the device; photos and PDFs are read by the AI assistant (suggestions only). Every line waits in **review** with the original text kept (`fin_imports`, `fin_import_rows`); nothing is posted until you press Save. Lines already imported or already in the books (same account, amount, direction, ±3 days) are flagged and unticked; a line can be posted once only (unique key). Posted lines can't be edited.
- **Suggestions**: your own history for the same merchant first, then business names, then rules; uncertain lines say why.
- **Obligations** (`fin_obligations`) hold details the ledger can't (type, original amount, instalment, due day, expected repayment date, notes, documents). Balances always come from the ledger.
- **What the bank shows** (`fin_balance_checks`) is stored apart from the ledger; differences are shown, never auto-adjusted.
- Existing loans/amounts owed are added as **opening balances** (against Opening balances), not as income or spending.
- **Currencies**: books report in one base currency (Personal: QAR), but bank, cash, card, savings, investment and loan accounts can be held in another (INR, BHD…). Every line on such an account carries its own-currency amount, so its balance is exact; a classic entry without it is refused. A foreign payment stores both amounts: the base amount is what actually left/arrived when known, otherwise the planning rate is offered and the entry is flagged (`fin_money_fx.rate_source`). No rate is ever assumed silently.
- **Businesses in another currency** (The Burgery, INR): paying for them records the business's own amount in its books and the QAR amount in personal books; once the business has repaid everything, any leftover difference is cleared to 6870 Exchange differences. Fitness Hub's books are BHD (changed 2 Nov, before any entries).
- **Budgets** can be set per line in any currency; the base equivalent (planning rate) is kept too so totals and the classic budget screen work. Actuals use the real foreign amount where recorded, otherwise the planning rate (shown ≈).
- One **Capture** button (top bar; centre button on phones): on personal money pages it captures money, elsewhere a task or note. The sidebar shows the J. Desk wordmark; the J. mark sits in the sidebar footer.
- Theme: light by default; dark or "match my device" in Settings → Appearance.

## Smart capture, briefing & messages (Phase 4)
- Quick Capture reads what you type: dates (today, tomorrow, fri, next week, in 3 days, 5 nov, 12/11 — day first), times (3pm, 15:00), `follow up <date>`, `#workspace`, `@person`, `!high` / `!critical` / `!low`. Each is shown as a chip before saving; removing a chip keeps those words in the title. Nothing is scheduled unless you typed a date. A time on its own ("at 4pm") means today and is shown as a chip.
- The Command Centre briefing is counted from stored records (your overdue, due today, follow-ups to chase, blocked, bills due within 7 days, habits).
- Message drafts for follow-ups and waiting tasks are templates you edit. They open in your own WhatsApp or email app; Job Desk never sends anything. "I sent it — log it" records the contact (follow-up log / task update) and sets the last-contact date.

## Calendar link (Phase 4)
- One private, read-only iCal link per person (Settings → Calendar). It lists your open task deadlines and follow-up dates, follow-up tracker chases you own, upcoming milestones in your workspaces and — only if you choose — unpaid bills due in books you keep. Window: 60 days back to 400 days ahead.
- Only a SHA-256 hash of the link's token is stored. Making a new link stops the old one; turning it off revokes it. Anyone with the link can read those entries, so keep it private.

## AI assistant (Phase 4)
- Off by default; each person turns it on in Settings. Requires the `ANTHROPIC_API_KEY` secret on the Supabase project (optional `AI_MODEL`, default `claude-sonnet-5-5`; `AI_DAILY_LIMIT`, default 60 requests per 24 hours).
- Only the text needed for the button pressed is sent (meeting notes, a follow-up's facts, the week's numbers and task titles, or bank line descriptions/amounts with account names). Job Desk stores only a usage row (action, token counts), never the content.
- Results are suggestions: action items go into the review list, drafts into the editor, summaries into the notes box, account suggestions onto buttons. The assistant has no database access; it cannot create tasks, change dates, post entries, mark payments or send messages, and its output is validated (e.g. suggested accounts must be from your own list).

## Partner accounts
- Money a partner pays personally posts against the partner current account, never the business's bank or cash, never income.
- Reimbursements debit the partner account and credit business bank/cash — never revenue or a second expense — and can't exceed what is owed.
- Posted partner transactions are never deleted or edited in amount, date or account; they are reversed (both books) with a reason. Other edits need a reason and are audited (old → new, who, when).
- Missing documents show "Document Pending"; no links are invented. Month-only dates are labelled "exact date unavailable". Nothing is "overdue" unless repayment terms are set.

## Milestone dates on tasks
Every task in a project reads as a milestone (project page → **Tasks & timeline**).
| Field | Rule | Where enforced |
|---|---|---|
| Target | the task's deadline | — |
| Baseline | the first deadline ever set; frozen when the target moves; reset only with **Reset baseline** (`rebaseline_task`) | `tasks_zz_dates` |
| Actual | set to the completion day (Qatar) on completion; editable; can't be in the future; cleared on reopen | `tasks_zz_dates` |
| Delay | done: actual − target · open and past target: today − target ("running late") | `taskSchedule()` |
| Project finish | forecast = latest of (actual for done tasks, today for late open tasks, target otherwise); delay vs the latest baseline | `projectSchedule()` |

Alerts (`run_reminders`): **Due tomorrow** (within 24h, day before), **Due today** (from 08:00 on the target day), **N d late** once a day while open, and **Target moved** to the owner when someone else pushes the target later.

## Documents & contracts vault (26 Nov 2026)
- Every login has its own private vault (sidebar **Docs & contracts**, phone **Docs**). Nobody can see anyone else's: `vault_entities`, `vault_categories`, `vault_docs`, `vault_shares` are owner-only (RLS), and files sit in the private `vault` bucket under `<uid>/<doc id>/<file>` with owner-only storage policies. A document's path must start with its owner's id (check constraint), so a row can't point at someone else's file.
- **Entities** (any business the user creates) each have **Company documents** (CR, licence, AoA, establishment/tax cards, Civil Defence, labour approvals, lease, contracts…) and **Staff documents** (QID, passport, visa, employment contract…; a staff member's name is required). **Personal** documents go in categories the user creates (or Uncategorised). Entity names and category names are unique per login; an entity can only be deleted when empty; deleting a category leaves its documents Uncategorised.
- Uploads: PDF, JPG or PNG, max 25 MB. Expiry shown as **Expired** (red) or **Expires in N days** within 60 days (amber), counted on the vault home, each entity and each category.
- **Share links**: from a document → Share → name shown as sender (remembered on the device) and Never / 7 days / 30 days. The link (`/s.html?t=<token>`, 24 random bytes) opens a public page with the document name, "Shared by …", a note that it's stored in a J. Desk secure vault, **View** and **Download** (10-minute signed links), and a "Create your free J. Desk account" link (`/?signup=1` opens sign-up). Links can be turned off any time; views are counted. Deleting a document kills its links. Staff ID documents show a warning before sharing.
- The public page uses the `vault-share` edge function (no sign-in); it calls `vault_share_resolve()` (service role only) and signs only that one file.
- Documents uploaded on 26 Nov under the earlier shared-workspace register (`documents.register`) are moved into the uploader's vault the first time they open Docs (file copied to the vault bucket, old row and file deleted). Entities "D'Lusso" and "Commerx" are created for them.

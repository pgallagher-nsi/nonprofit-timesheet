# Nonprofit Timesheet

A web app for staff timesheets and leave requests, built for a small US nonprofit
whose staff are paid from federal awards. It records time after the fact, routes it
for supervisor approval, and keeps the audit trail that **2 CFR 200.430**
(compensation for personal services) expects.

**Stack:** Next.js 14 (App Router), Supabase (PostgreSQL), Microsoft Entra ID
sign-in through NextAuth.js, Microsoft Graph for email, Tailwind CSS, Vercel.

Released under the MIT licence (see `LICENSE`). It is a snapshot of a working
internal system, shared as an example. It is not a supported product.

---

## What it does

**Timesheets**
- Twice-monthly pay periods: the 1st to the 15th, and the 16th to the end of the
  month.
- Hours are entered per day against **project codes** (each with a funder) and
  **charge codes** (leave, holiday, general and administrative work), so time on
  federal awards is always kept apart from other activity.
- Every weekday must total 8.0 hours before a timesheet can be submitted, and
  weekends take no hours. A timesheet can be submitted only once the period's
  last day has arrived. The checks run in the browser and again on the server.
- Weekday federal holidays count as normal working days. They are flagged on the
  timesheet, and staff log them under the Holiday charge code. If someone logs
  Vacation or another leave code on a holiday, the app asks at submit whether
  they meant Holiday.
- A note describing the period's work is required at submit. A project code
  marked **Requires its own note** (in Settings > Project codes) gets a separate
  note box of its own.

**Approval and correction**
- Each employee has a supervisor, who approves or rejects the timesheet. Admins
  act as backup approvers. Nobody approves their own.
- Approved timesheets are locked. If an error is found, an admin can **reopen** an
  approved timesheet with a reason. The approved version is saved in the audit log
  and shown on the timesheet, the employee corrects and resubmits, and the
  supervisor approves again. Everyone involved is emailed.
- Every status change (who, when, from what to what, comment) is written to a
  permanent audit log. The app has no delete function for timesheets or audit
  rows. A draft's entries are rewritten each time it is saved; once submitted,
  they can change only if the timesheet is returned to draft.

**Leave**
- Employees request leave for a date range. A **leave balance checker** confirms
  the employee has the hours (balances stay in HR's own records), then the
  supervisor approves.
- Employees can withdraw a request before approval, or withdraw approved leave
  before its first day. Supervisors and admins can cancel approved leave; leave
  whose dates have passed can be cancelled by an admin only, with a warning if the
  matching timesheet is already approved or signed off.
- Approved leave is flagged on the employee's timesheet so the hours match.
- Emails go out at each step through Microsoft Graph.

**Payroll and reporting**
- **Payroll reviewers** sign off each pay period once the period has ended and no
  timesheet in it is still awaiting approval. They can also raise queries on
  individual timesheets.
- **Level of Effort (LOE)** caps per employee and project code. A timesheet that
  charges more hours to a code than its cap allows for the period cannot be
  submitted. An analysis compares actual effort against the caps.
- Analytics and exports to Excel and PDF, by employee, code and period, with notes.

**Access**
- Sign-in is through your organization's Microsoft 365 accounts only. There is no
  self-registration: an admin adds each user, and anyone else is refused.
- All data access runs on the server. The database has Row Level Security on with
  no policies, so the browser cannot reach it directly.

---

## Setup

You need:
- Node.js (a current LTS release) and npm.
- A Supabase project. Choose a US region if your records must stay in the US.
- A Microsoft 365 (Entra ID) tenant, and someone who can create app registrations
  and grant admin consent.
- A host for the Next.js app. The steps below use Vercel.

### 1. Microsoft Entra ID app registration

1. In the Azure portal, open **App registrations** and click **New registration**.
2. Name it (for example `Timesheets`). For **Supported account types**, choose
   **Accounts in this organizational directory only (Single tenant)**.
3. Under **Redirect URI**, choose **Web** and enter
   `http://localhost:3000/api/auth/callback/azure-ad`. Click **Register**.
4. From **Overview**, copy the **Application (client) ID** (`AZURE_AD_CLIENT_ID`)
   and the **Directory (tenant) ID** (`AZURE_AD_TENANT_ID`).
5. In **Certificates & secrets**, create a client secret and copy its **Value**
   (`AZURE_AD_CLIENT_SECRET`). It is shown once. Note its expiry date.
6. In **API permissions**, keep **Microsoft Graph > User.Read** (delegated).
7. For email (optional): add **Microsoft Graph > Mail.Send** as an
   **Application** permission and grant admin consent. Choose the mailbox that
   sends the notifications (`GRAPH_MAIL_SENDER`). Without this, the app works but
   sends no email. On its own, this permission lets the app send as any mailbox
   in your tenant, so ask your Exchange administrator to limit it to the sender
   mailbox.
8. After you deploy, add the production redirect URI
   `https://YOUR-DOMAIN/api/auth/callback/azure-ad` under **Authentication**.

### 2. Database (Supabase)

1. Create a Supabase project and open its **SQL Editor**. The schema grants the
   server's role its table privileges explicitly, so it works whether or not the
   project's "Automatically expose new tables" option is on.
2. Open `supabase/migrations/001_initial_schema.sql`. At the end, uncomment the
   first-admin insert and put in your own Microsoft 365 email and name. Type the
   email **in lower case**: the app lower-cases the sign-in address before
   looking it up.
3. Run the migrations **in order**, `001` to `012`, pasting each whole file into
   the SQL Editor. Some files carry "deploy order" notes; those are for upgrading
   a live system, and a new database can ignore them. Some headers also describe
   behaviour that a later file changes: `007` says the supervisor approves leave
   before the balance check, and `010` reverses that order. The code follows the
   latest file. Migrations `007` and `008`
   contain optional, commented-out lines for naming leave balance checkers and
   payroll reviewers; you can set both later in **Settings > Users** instead.
4. In the project's API settings, copy the **Project URL** (`SUPABASE_URL`) and
   the **service_role** key (`SUPABASE_SERVICE_ROLE_KEY`). Newer projects list it
   under legacy API keys. This key bypasses all database security: keep it on the
   server and never commit it.
5. Turn on backups that match your record-retention policy.

### 3. Environment variables

Copy `.env.example` to `.env.local` and fill it in. Each variable is described in
that file. `NEXT_PUBLIC_ORG_NAME` sets the organization name shown on the sign-in
page, in the menu and on exports; it is read when the app is built, so changing it
on your host needs a redeploy. `.env.local` is ignored by git.

### 4. Run locally

```bash
npm install
npm run dev
```

Open <http://localhost:3000> and sign in as the admin from step 2.

When `NODE_ENV` is not `production` (as under `npm run dev`), email goes only to
the address in `MAIL_REDIRECT_TO`, with the intended recipient in the subject
line, and if `MAIL_REDIRECT_TO` is blank no email is sent. Any production build
sends real email, including `npm run build && npm start` on your own machine and
Vercel preview deployments. Leave `GRAPH_MAIL_SENDER` blank in any environment
that should not email staff.

### 5. Deploy

1. Push the code to your own GitHub repository and import it into Vercel.
2. Add every variable from `.env.local`, with `NEXTAUTH_URL` set to your
   production address.
3. Deploy, then add the production redirect URI in Entra ID (step 1.8). Sign-in
   fails until you do.

### 6. First steps in the app

1. Sign in as the first admin.
2. In **Settings > Users**, add each staff member with their Microsoft 365 email
   and role (Employee or Admin), and tick who is a leave balance checker or a
   payroll reviewer.
3. In **Settings > Supervisors**, assign each employee's supervisor.
4. Add your codes in **Settings > Project codes** and review
   **Settings > Charge codes**.
5. Optionally, set Level of Effort caps in **Settings > Level of Effort**.
6. Check **Settings > Federal holidays**. The schema loads the 2026 holidays only:
   add the observed dates for the current year and each new year before staff
   enter time in it.

Deactivating a user blocks sign-in and keeps all their records.

### Time zone

Leave cut-offs (when approved leave counts as started or ended) use US Eastern
time; other dates use UTC. To use another home time zone, change `timeZone` in
`leaveToday()` in `src/lib/leaveRules.ts`.

---

## Code layout

```
supabase/migrations/   Database schema, run in order (001 to 012)
src/app/api/           Server routes; all data access uses the service-role key
src/app/timesheets/    Employee timesheet list and editor
src/app/approvals/     Supervisor approvals for timesheets and leave
src/app/leave/         Leave requests
src/app/payroll/       Payroll sign-off
src/app/admin/         All timesheets, analytics, exports, settings
src/lib/               Rules (approvals, leave, payroll), dates, email, reporting
scripts/make-icons.mjs Redraws the browser tab icons
```

## Compliance note

The app is designed around 2 CFR 200.430 and keeps records for a minimum of seven
years by never deleting them. Whether it meets your own award terms, payroll rules
and retention policy is for your organization and its auditors to confirm.

-- Migration 008: payroll review sign-off per pay period.
-- When upgrading a live system, run it BEFORE deploying the feature. Additive: one new column on users (default false) and
-- two new tables; nothing existing is dropped, renamed or rewritten.

-- 1. Payroll reviewer flag (same pattern as is_leave_checker in 007).
alter table users add column is_payroll_reviewer boolean not null default false;

-- 2. One sign-off per pay period. UNIQUE makes it final: a second attempt fails.
create table payroll_signoffs (
  id             uuid primary key default gen_random_uuid(),
  pay_period_id  uuid not null unique references pay_periods(id),
  signed_by      uuid not null references users(id),
  signed_at      timestamptz not null default now(),
  comment        text check (comment is null or char_length(comment) <= 1000),
  -- Names of active employees with no submitted timesheet at sign-off.
  not_submitted  text[] not null default '{}'
);

-- 3. Query notes on individual timesheets (permanent; the app never edits or deletes them).
create table payroll_queries (
  id            uuid primary key default gen_random_uuid(),
  timesheet_id  uuid not null references timesheets(id),
  created_by    uuid not null references users(id),
  created_at    timestamptz not null default now(),
  note          text not null check (char_length(note) between 10 and 1000)
);
create index idx_payroll_queries_timesheet on payroll_queries(timesheet_id);

-- Same lockdown as every other table: RLS on, no policies, service role only.
alter table payroll_signoffs enable row level security;
alter table payroll_queries  enable row level security;
grant all on payroll_signoffs to service_role;
grant all on payroll_queries  to service_role;

-- 4. Payroll reviewers (optional). Tick them in Settings > Users, or edit the
-- emails and uncomment:
-- update users set is_payroll_reviewer = true
-- where lower(email) in ('reviewer@example.org', 'backup.reviewer@example.org');

-- Check: lists the current payroll reviewers.
select full_name, email from users where is_payroll_reviewer;

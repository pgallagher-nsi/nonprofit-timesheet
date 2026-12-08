-- ============================================================
-- Timesheet app: migration 003
-- Leave module, Phase 1: employees submit leave requests, an
-- assigned supervisor (or an admin) approves/rejects, and every
-- decision is recorded. Balances/accruals and any timesheet
-- coupling are explicitly OUT of scope (Phase 2).
--
-- STRICTLY ADDITIVE: this migration only creates new tables. It
-- does not alter users, timesheets, or any existing object, so it
-- is safe to run while the timesheet is live.
--
-- Run in the Supabase SQL Editor after 002_level_of_effort.sql.
-- Access model matches every other table: RLS on, no policies,
-- only the server's service_role key can read/write.
-- ============================================================

-- ---------- employee_supervisors ----------
-- One assigned supervisor per employee. Kept in a separate table so
-- the users table is untouched. The supervisor may be a regular
-- employee (approval rights are derived from this mapping, not a role).
create table employee_supervisors (
  user_id       uuid primary key references users(id),
  supervisor_id uuid not null references users(id) check (supervisor_id <> user_id),
  updated_at    timestamptz not null default now()
);
create index idx_employee_supervisors_supervisor on employee_supervisors(supervisor_id);
create trigger trg_employee_supervisors_updated before update on employee_supervisors
  for each row execute function set_updated_at();

-- ---------- leave_requests ----------
-- business_days and total_hours are computed server-side at submit
-- (weekdays minus federal holidays x hours_per_day) and stored on the
-- row; they are never trusted from the client.
create table leave_requests (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references users(id),
  time_category_id uuid not null references time_categories(id),
  start_date       date not null,
  end_date         date not null check (end_date >= start_date),
  hours_per_day    numeric(4,2) not null check (hours_per_day > 0 and hours_per_day <= 8),
  business_days    int not null,
  total_hours      numeric(6,2) not null,
  note             varchar(500),
  status           text not null default 'pending'
                   check (status in ('pending','approved','rejected','withdrawn')),
  supervisor_id    uuid references users(id),  -- snapshot of the approver at submit
  reviewed_by      uuid references users(id),
  reviewed_at      timestamptz,
  reviewer_comment text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index idx_leave_requests_user on leave_requests(user_id);
create index idx_leave_requests_supervisor on leave_requests(supervisor_id);
create trigger trg_leave_requests_updated before update on leave_requests
  for each row execute function set_updated_at();

-- ---------- leave_request_audit ----------
-- Permanent audit trail, mirroring timesheet_audit_log: every status
-- change is recorded with actor and timestamp.
create table leave_request_audit (
  id               uuid primary key default gen_random_uuid(),
  leave_request_id uuid not null references leave_requests(id),
  actor_id         uuid not null references users(id),
  action           text not null,
  from_status      text,
  to_status        text,
  comment          text,
  "timestamp"      timestamptz not null default now()
);
create index idx_leave_request_audit_request on leave_request_audit(leave_request_id);

-- ---------- access model ----------
alter table employee_supervisors enable row level security;
alter table leave_requests        enable row level security;
alter table leave_request_audit   enable row level security;

grant all on employee_supervisors to service_role;
grant all on leave_requests        to service_role;
grant all on leave_request_audit   to service_role;

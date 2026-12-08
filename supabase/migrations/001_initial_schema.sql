-- ============================================================
-- Timesheet app: initial schema
-- Run this in the Supabase SQL Editor (or via supabase db push).
--
-- Access model: all reads/writes go through the Next.js server
-- using the service-role key. Row Level Security is ENABLED on
-- every table with NO policies, so the anon/public keys cannot
-- read or write anything directly.
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- updated_at helper ----------
create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------- users ----------
create table users (
  id         uuid primary key default gen_random_uuid(),
  email      text not null unique,
  full_name  text not null,
  role       text not null check (role in ('employee','admin')),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- project_codes ----------
create table project_codes (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  short_code text not null unique,
  funder     text not null,
  start_date date not null,
  end_date   date,
  status     text not null default 'active' check (status in ('active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_project_codes_updated before update on project_codes
  for each row execute function set_updated_at();

-- ---------- time_categories ----------
create table time_categories (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique,
  status            text not null default 'active' check (status in ('active','archived')),
  is_system_default boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create trigger trg_time_categories_updated before update on time_categories
  for each row execute function set_updated_at();

-- ---------- federal_holidays ----------
create table federal_holidays (
  id   uuid primary key default gen_random_uuid(),
  date date not null unique,
  name text not null,
  year int  not null
);
create index idx_federal_holidays_year on federal_holidays(year);

-- ---------- pay_periods ----------
create table pay_periods (
  id             uuid primary key default gen_random_uuid(),
  year           int  not null,
  period_label   text not null check (period_label in ('A','B')),
  start_date     date not null unique,
  end_date       date not null,
  business_days  int  not null,
  required_hours numeric(5,1) not null
);
create index idx_pay_periods_year on pay_periods(year);

-- ---------- timesheets ----------
create table timesheets (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references users(id),
  pay_period_id    uuid not null references pay_periods(id),
  status           text not null default 'draft'
                   check (status in ('draft','submitted','approved','rejected')),
  submitted_at     timestamptz,
  reviewed_at      timestamptz,
  reviewed_by      uuid references users(id),
  reviewer_comment text,
  request_edit_at  timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (user_id, pay_period_id)
);
create index idx_timesheets_user on timesheets(user_id);
create index idx_timesheets_status on timesheets(status);
create trigger trg_timesheets_updated before update on timesheets
  for each row execute function set_updated_at();

-- ---------- timesheet_entries (one per date) ----------
create table timesheet_entries (
  id           uuid primary key default gen_random_uuid(),
  timesheet_id uuid not null references timesheets(id) on delete cascade,
  entry_date   date not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (timesheet_id, entry_date)
);
create index idx_entries_timesheet on timesheet_entries(timesheet_id);
create trigger trg_entries_updated before update on timesheet_entries
  for each row execute function set_updated_at();

-- ---------- timesheet_line_items ----------
create table timesheet_line_items (
  id               uuid primary key default gen_random_uuid(),
  entry_id         uuid not null references timesheet_entries(id) on delete cascade,
  code_type        text not null check (code_type in ('project','category')),
  project_code_id  uuid references project_codes(id),
  time_category_id uuid references time_categories(id),
  hours            numeric(4,2) not null check (hours > 0 and hours <= 24),
  notes            varchar(500),
  created_at       timestamptz not null default now(),
  -- exactly one code reference, matching code_type
  check (
    (code_type = 'project'  and project_code_id is not null and time_category_id is null) or
    (code_type = 'category' and time_category_id is not null and project_code_id is null)
  )
);
create index idx_line_items_entry on timesheet_line_items(entry_id);

-- ---------- timesheet_audit_log (permanent — 2 CFR 200 audit trail) ----------
create table timesheet_audit_log (
  id           uuid primary key default gen_random_uuid(),
  timesheet_id uuid not null references timesheets(id),
  actor_id     uuid not null references users(id),
  action       text not null,
  from_status  text,
  to_status    text,
  comment      text,
  "timestamp"  timestamptz not null default now()
);
create index idx_audit_timesheet on timesheet_audit_log(timesheet_id);

-- ============================================================
-- Row Level Security: enabled, no policies.
-- Only the service-role key (used server-side) can access data.
-- ============================================================
alter table users                enable row level security;
alter table project_codes        enable row level security;
alter table time_categories      enable row level security;
alter table federal_holidays     enable row level security;
alter table pay_periods          enable row level security;
alter table timesheets           enable row level security;
alter table timesheet_entries    enable row level security;
alter table timesheet_line_items enable row level security;
alter table timesheet_audit_log  enable row level security;

-- ============================================================
-- Grant the service-role (used exclusively server-side) full
-- access to the application tables. The public "anon" and
-- "authenticated" roles are deliberately granted NOTHING, so —
-- combined with the RLS above — they can read or write nothing
-- through the Data API.
--
-- Required when the project is created with "Automatically
-- expose new tables" disabled, which means Supabase does not
-- auto-grant table privileges to the API roles. (service_role's
-- RLS bypass does not remove the need for table-level GRANTs.)
-- ============================================================
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- ============================================================
-- Seed data
-- ============================================================

-- Default non-project time categories (all editable/archivable)
insert into time_categories (name, is_system_default) values
  ('General and Administrative', true),
  ('Vacation', true),
  ('Sick', true),
  ('Personal Days', true),
  ('Holiday', true),
  ('Other Leave', true);

-- US federal holidays — 2026 (observed dates where the statutory
-- date falls on a weekend). Admins add future years in-app.
insert into federal_holidays (date, name, year) values
  ('2026-01-01', 'New Year''s Day', 2026),
  ('2026-01-19', 'Birthday of Martin Luther King, Jr.', 2026),
  ('2026-02-16', 'Washington''s Birthday (Presidents Day)', 2026),
  ('2026-05-25', 'Memorial Day', 2026),
  ('2026-06-19', 'Juneteenth National Independence Day', 2026),
  ('2026-07-03', 'Independence Day (observed)', 2026),
  ('2026-09-07', 'Labor Day', 2026),
  ('2026-10-12', 'Columbus Day', 2026),
  ('2026-11-11', 'Veterans Day', 2026),
  ('2026-11-26', 'Thanksgiving Day', 2026),
  ('2026-12-25', 'Christmas Day', 2026);

-- ============================================================
-- First admin user. This account can provision everyone else
-- from inside the app. The email MUST match the Microsoft 365
-- sign-in address exactly. Edit, then uncomment, before running.
-- ============================================================
-- insert into users (email, full_name, role)
-- values ('admin@example.org', 'First Admin', 'admin');

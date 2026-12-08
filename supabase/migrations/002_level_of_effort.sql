-- ============================================================
-- Timesheet app: migration 002
-- Level of Effort (LOE): the maximum percentage of a pay period
-- an employee may charge to a given project code. Enforced as a
-- hard ceiling at submission (2 CFR allocability).
--
-- Run in the Supabase SQL Editor after 001_initial_schema.sql.
-- ============================================================

create table project_loe (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references users(id),
  project_code_id uuid not null references project_codes(id),
  max_percent     numeric(5,2) not null check (max_percent > 0 and max_percent <= 100),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (user_id, project_code_id)   -- one current cap per employee per code
);
create index idx_project_loe_user on project_loe(user_id);

-- Same access model as every other table: RLS on, no policies, only the
-- server's service_role key can read/write.
alter table project_loe enable row level security;
grant all on project_loe to service_role;

create trigger trg_project_loe_updated before update on project_loe
  for each row execute function set_updated_at();

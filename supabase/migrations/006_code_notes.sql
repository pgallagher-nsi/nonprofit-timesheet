-- 006_code_notes.sql
-- Per-project-code notes. A project code flagged "requires its own note" gets
-- its own note box on the timesheet; timesheets.employee_note becomes the note
-- for all other work.
--
-- DEPLOY ORDER when upgrading a live system:
--   Run this whole file BEFORE deploying the new code. It only adds columns
--   with defaults to existing tables, so the currently deployed code (which
--   never selects them) is unaffected. No post-deploy step.
--
-- No new table, so no new GRANT is needed (service_role already has
-- privileges on project_codes and timesheets).

-- Which project codes need their own note (Settings > Project codes).
alter table project_codes add column requires_own_note boolean not null default false;

-- Flag codes in Settings > Project codes ("Requires its own note").

-- One note per flagged code, keyed by project code id: {"<uuid>": "text"}.
alter table timesheets add column code_notes jsonb not null default '{}'::jsonb;

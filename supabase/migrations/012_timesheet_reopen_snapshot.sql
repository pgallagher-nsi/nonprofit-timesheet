-- 012: admins may reopen an APPROVED timesheet for correction.
-- Saving a draft replaces all its entries, so the approved version is copied into
-- the "reopened" audit row before the employee edits it. Additive and nullable:
-- every existing audit row keeps snapshot = null.
--
-- snapshot JSON shape (written by POST /api/timesheets/[id]/reopen):
--   { approved_at, approved_by, approved_by_name, employee_note, code_notes,
--     entries: [{ entry_date, items: [{ code_type, project_code_id,
--                 time_category_id, code_name, hours }] }] }

alter table timesheet_audit_log add column if not exists snapshot jsonb;

-- Check (read-only), expected: one row, data_type = jsonb
-- select column_name, data_type from information_schema.columns
--  where table_name = 'timesheet_audit_log' and column_name = 'snapshot';

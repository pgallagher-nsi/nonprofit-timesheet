-- 005_timesheet_note.sql
-- Replace per-line-item notes with a single free-text note per timesheet.
--
-- The employee used to enter an optional note on every code, every day
-- (timesheet_line_items.notes). That is removed in favour of one required
-- note covering the whole pay period, stored on the timesheets row.
--
-- DEPLOY ORDER when upgrading a live system (a new database runs the whole file):
--   1. Run the ADD COLUMN below BEFORE deploying the new code (additive/safe).
--   2. Deploy the code (after which nothing references timesheet_line_items.notes).
--   3. Run the DROP COLUMN below AFTER the deploy (the old reporting query
--      explicitly selected notes and would error if the column vanished while
--      the old code was still live).
--
-- WARNING: the DROP permanently deletes all existing per-line-item notes.

-- Step 1 (run before deploy):
alter table timesheets add column employee_note text;

-- Step 3 (run after deploy):
alter table timesheet_line_items drop column notes;

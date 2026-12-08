-- ============================================================
-- Timesheet app: migration 007
-- Leave balance check: after the supervisor approves a leave request, a
-- leave balance checker (set in Settings > Users, or any admin as backup) confirms
-- the employee has enough leave before it becomes approved. Balances stay in
-- HR's own records; the app only records who checked and when.
-- (Migration 010 later reversed the order: the balance check now comes first.)
--
-- ADDITIVE, but touches existing tables: a new column on users, three new
-- nullable columns on leave_requests, and a widened status CHECK. Nothing is
-- dropped, renamed or rewritten. The code before this feature ignores all of
-- it, so this can run before the deploy.
--
-- Run in the Supabase SQL Editor after 006_code_notes.sql.
-- ============================================================

-- ---------- 1. Who may do the leave balance check ----------
alter table users add column is_leave_checker boolean not null default false;

-- ---------- 2. New status between supervisor approval and approved ----------
-- Same pattern as migration 004 (inline CHECK named <table>_<column>_check).
alter table leave_requests drop constraint leave_requests_status_check;
alter table leave_requests
  add constraint leave_requests_status_check
  check (status in ('pending','awaiting_balance_check','approved','rejected','withdrawn','cancelled'));

-- ---------- 3. Record of the check ----------
-- reviewed_by / reviewed_at / reviewer_comment keep meaning the supervisor step.
alter table leave_requests
  add column balance_checked_by    uuid references users(id),
  add column balance_checked_at    timestamptz,
  add column balance_check_comment text;

-- ---------- 4. Initial checkers (optional) ----------
-- Tick checkers in Settings > Users, or edit the emails and uncomment:
-- update users set is_leave_checker = true
-- where lower(email) in ('checker1@example.org', 'checker2@example.org');

-- Verify: lists the current checkers.
select full_name, email from users where is_leave_checker;

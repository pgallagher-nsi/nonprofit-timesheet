-- ============================================================
-- Timesheet app: migration 004
-- Leave module: allow an approver (assigned supervisor or admin) to
-- CANCEL an already-approved leave request when plans change. Adds a
-- new terminal status 'cancelled' to the leave_requests status check.
--
-- The record and its audit history are preserved (never deleted), matching
-- the 2 CFR permanent-audit model. Strictly additive: only the status
-- CHECK constraint is widened; no data is changed.
--
-- Run in the Supabase SQL Editor after 003_leave.sql.
-- ============================================================

-- Migration 003 created the status column with an inline CHECK, which
-- Postgres names <table>_<column>_check. Widen it to include 'cancelled'.
alter table leave_requests drop constraint leave_requests_status_check;
alter table leave_requests
  add constraint leave_requests_status_check
  check (status in ('pending','approved','rejected','withdrawn','cancelled'));

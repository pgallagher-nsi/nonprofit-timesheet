-- 011: employees may withdraw their own APPROVED leave before its first day.
-- Additive: two nullable columns, so the reason is kept
-- without overwriting the supervisor's or checker's comments. Safe to run before
-- the deploy: the live code ignores them.

alter table leave_requests add column withdrawn_at timestamptz;
alter table leave_requests add column withdrawal_reason text
  check (withdrawal_reason is null or char_length(withdrawal_reason) between 1 and 500);

-- Check: should list both new columns.
select column_name, data_type from information_schema.columns
where table_name = 'leave_requests' and column_name in ('withdrawn_at', 'withdrawal_reason');

-- 010: leave balance check FIRST, then supervisor.
-- No schema change: the status values keep their names, only their order changes
--   awaiting_balance_check (first) -> pending (awaiting supervisor) -> approved.
-- This moves requests still awaiting the supervisor under the OLD order (status
-- pending, balance not yet checked) back to the leave balance check, so they
-- follow the new order. Run straight after the deploy.

-- 1. Audit row for each request being moved (actor = the employee, as there is
--    no system user; the comment says why).
insert into leave_request_audit (leave_request_id, actor_id, action, from_status, to_status, comment)
select id, user_id, 'moved_to_balance_check', 'pending', 'awaiting_balance_check',
       'Approval order changed: leave balance check first, then supervisor.'
from leave_requests
where status = 'pending' and balance_checked_at is null;

-- 2. Move them.
update leave_requests
set status = 'awaiting_balance_check'
where status = 'pending' and balance_checked_at is null;

-- 3. Check: requests now awaiting the check.
select u.full_name, r.start_date, r.end_date, r.total_hours, r.status
from leave_requests r join users u on u.id = r.user_id
where r.status = 'awaiting_balance_check'
order by u.full_name, r.start_date;

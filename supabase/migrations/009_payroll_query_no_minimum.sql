-- 009: payroll query notes no longer need 10 characters.
-- A query must still not be empty, and stays capped at 1000 characters.
-- Safe to run before the deploy: it only loosens the rule, so live code keeps working.

-- Drop the unnamed column CHECK from migration 008, whatever Postgres named it.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'payroll_queries'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%char_length(note)%'
  loop
    execute format('alter table payroll_queries drop constraint %I', c);
  end loop;
end $$;

alter table payroll_queries
  add constraint payroll_queries_note_length
  check (char_length(note) between 1 and 1000);

-- Check: should list one row, payroll_queries_note_length.
select conname, pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'payroll_queries'::regclass and contype = 'c';

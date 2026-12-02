begin;
create or replace function public.ihd_sync_master_data(p_employees jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  employee_count integer;
  deactivated_count integer;
begin
  if jsonb_typeof(p_employees) is distinct from 'array' then
    raise exception 'Employee payload must be an array';
  end if;
  employee_count := jsonb_array_length(p_employees);
  if employee_count = 0 then
    raise exception 'Refusing an empty employee directory';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_employees)
      as e(employee_id text, name text, email text, team text, position text)
    where coalesce(btrim(e.employee_id), '') = '' or coalesce(btrim(e.name), '') = ''
      or coalesce(btrim(e.email), '') = '' or coalesce(btrim(e.team), '') = ''
      or coalesce(btrim(e.position), '') = ''
  ) then raise exception 'Incomplete employee record'; end if;
  if (select count(distinct e.employee_id) from jsonb_to_recordset(p_employees) as e(employee_id text)) <> employee_count then
    raise exception 'Duplicate employee ID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ihd-master-data-sync', 0));
  insert into public.ihd_employee_directory(employee_id, name, email, team, position, active)
    select e.employee_id, e.name, e.email, e.team, e.position, true
    from jsonb_to_recordset(p_employees) as e(employee_id text, name text, email text, team text, position text)
    on conflict(employee_id) do update set name=excluded.name, email=excluded.email,
      team=excluded.team, position=excluded.position, active=true;
  update public.ihd_employee_directory d set active=false
    where d.active and not exists (
      select 1 from jsonb_to_recordset(p_employees) as e(employee_id text) where e.employee_id=d.employee_id
    );
  get diagnostics deactivated_count = row_count;
  return jsonb_build_object('employees', employee_count, 'deactivated', deactivated_count);
end;
$$;
revoke all on function public.ihd_sync_master_data(jsonb) from public, anon, authenticated;
grant execute on function public.ihd_sync_master_data(jsonb) to service_role;
commit;

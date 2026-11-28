-- Additive migration for the admin-approved student account invitation flow.
-- Requires 20261128_dashboard_system.sql to have been applied first.
-- Existing admissions are preserved and start with account_status = 'pending'.

begin;

alter table public.admissions
  add column if not exists account_status text not null default 'pending',
  add column if not exists account_status_error text,
  add column if not exists account_status_updated_at timestamptz,
  add column if not exists account_invited_at timestamptz,
  add column if not exists account_auth_user_id uuid;

-- A public submission must not set backend-managed account state. In
-- particular, the timestamp remains NULL until the trusted workflow claims it.
alter table public.admissions
  alter column account_status set default 'pending',
  alter column account_status set not null,
  alter column account_status_updated_at drop default,
  alter column account_status_updated_at drop not null;

do $block$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'admissions_account_status_check'
      and conrelid = 'public.admissions'::regclass
  ) then
    alter table public.admissions
      add constraint admissions_account_status_check
      check (account_status in (
        'pending', 'processing', 'account_created',
        'invitation_sent', 'failed', 'active'
      ));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'admissions_account_auth_user_id_fkey'
      and conrelid = 'public.admissions'::regclass
  ) then
    alter table public.admissions
      add constraint admissions_account_auth_user_id_fkey
      foreign key (account_auth_user_id) references auth.users (id)
      on delete set null;
  end if;
end
$block$;

create index if not exists admissions_account_status_idx
  on public.admissions (account_status, account_status_updated_at);

drop policy if exists jhorka_admission_account_insert_fields_guard
  on public.admissions;
create policy jhorka_admission_account_insert_fields_guard
  on public.admissions as restrictive for insert to anon, authenticated
  with check (
    account_status = 'pending'
    and account_auth_user_id is null
    and account_status_error is null
    and account_invited_at is null
    and account_status_updated_at is null
  );

-- Clear table-level and any older column-level INSERT grants for browser
-- roles, then grant only the fields used by the existing admission form.
-- Do not revoke service_role privileges used by the Edge Function.
revoke insert on table public.admissions from public, anon, authenticated;
do $block$
declare
  existing_column text;
begin
  for existing_column in
    select column_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'admissions'
  loop
    execute format(
      'revoke insert (%I) on table public.admissions from public, anon, authenticated',
      existing_column
    );
  end loop;
end
$block$;

grant insert (
  student_name, email, phone, course_id, mode, notes, status
) on public.admissions to anon;
grant insert (
  student_name, email, phone, course_id, mode, notes, status, student_id
) on public.admissions to authenticated;

drop policy if exists jhorka_admission_account_direct_update_guard
  on public.admissions;
create policy jhorka_admission_account_direct_update_guard
  on public.admissions as restrictive for update to authenticated
  using (
    public.is_jhorka_admin()
    and account_status in ('pending', 'failed')
  )
  with check (
    public.is_jhorka_admin()
    and account_status in ('pending', 'failed')
    and status in ('pending', 'rejected')
  );

create or replace function public.claim_jhorka_admission_account(
  p_admission_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_application public.admissions%rowtype;
begin
  select *
  into v_application
  from public.admissions
  where id = p_admission_id
  for update;

  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;

  if v_application.status not in ('pending', 'approved') then
    return jsonb_build_object('result', 'not_approvable');
  end if;

  if v_application.account_status in ('invitation_sent', 'active') then
    return jsonb_build_object(
      'result', 'already_complete',
      'account_status', v_application.account_status
    );
  end if;

  if v_application.account_status in ('processing', 'account_created')
    and v_application.account_status_updated_at > now() - interval '10 minutes' then
    return jsonb_build_object('result', 'in_progress');
  end if;

  update public.admissions
  set account_status = 'processing',
      account_status_error = null,
      account_status_updated_at = now()
  where id = p_admission_id;

  return jsonb_build_object(
    'result', 'claimed',
    'id', v_application.id,
    'student_name', v_application.student_name,
    'email', v_application.email,
    'phone', v_application.phone,
    'status', v_application.status,
    'account_auth_user_id', v_application.account_auth_user_id
  );
end
$function$;

create or replace function public.record_jhorka_admission_account_user(
  p_admission_id bigint,
  p_auth_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update public.admissions
  set account_auth_user_id = p_auth_user_id,
      account_status = 'account_created',
      account_status_error = null,
      account_status_updated_at = now()
  where id = p_admission_id
    and account_status = 'processing'
    and (
      account_auth_user_id is null
      or account_auth_user_id = p_auth_user_id
    );

  if not found then
    raise exception 'Admission account claim is no longer valid'
      using errcode = '40001';
  end if;
end
$function$;

create or replace function public.finish_jhorka_admission_account(
  p_admission_id bigint,
  p_auth_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_application public.admissions%rowtype;
  v_student public.students%rowtype;
  v_email_match_count integer;
begin
  select *
  into v_application
  from public.admissions
  where id = p_admission_id
  for update;

  if not found
    or v_application.account_status not in ('processing', 'account_created')
    or v_application.account_auth_user_id is distinct from p_auth_user_id then
    raise exception 'Admission account claim is no longer valid'
      using errcode = '40001';
  end if;

  if v_application.status not in ('pending', 'approved') then
    raise exception 'Admission is no longer eligible for approval'
      using errcode = '23514';
  end if;

  if v_application.student_id is not null then
    select *
    into v_student
    from public.students s
    where s.id = v_application.student_id;
    if not found
      or lower(btrim(v_student.email)) <> lower(btrim(v_application.email))
      or lower(btrim(v_student.name)) <> lower(btrim(v_application.student_name)) then
      raise exception 'Linked student record identity needs manual verification'
        using errcode = '23514';
    end if;
    if v_student.auth_user_id is not null
      and v_student.auth_user_id <> p_auth_user_id then
      raise exception 'Student record is already linked to another account'
        using errcode = '23505';
    end if;
  else
    select count(*)
    into v_email_match_count
    from public.students s
    where lower(btrim(s.email)) = lower(btrim(v_application.email));

    if v_email_match_count > 1 then
      raise exception 'Multiple student records match this admission email'
        using errcode = '23505';
    elsif v_email_match_count = 1 then
      select *
      into v_student
      from public.students s
      where lower(btrim(s.email)) = lower(btrim(v_application.email))
      limit 1;

      if lower(btrim(v_student.name)) <> lower(btrim(v_application.student_name)) then
        raise exception 'Student record identity needs manual verification'
          using errcode = '23514';
      end if;

      if v_student.auth_user_id is not null
        and v_student.auth_user_id <> p_auth_user_id then
        raise exception 'Student record is already linked to another account'
          using errcode = '23505';
      end if;
    else
      insert into public.students (name, email, phone, auth_user_id)
      values (
        v_application.student_name,
        lower(btrim(v_application.email)),
        v_application.phone,
        p_auth_user_id
      )
      returning * into v_student;
    end if;
  end if;

  update public.students
  set auth_user_id = p_auth_user_id
  where id = v_student.id;

  insert into public.profiles (id, email, full_name, phone)
  values (
    p_auth_user_id,
    lower(btrim(v_application.email)),
    v_application.student_name,
    v_application.phone
  )
  on conflict (id) do update
  set email = excluded.email,
      full_name = excluded.full_name,
      phone = coalesce(excluded.phone, public.profiles.phone),
      updated_at = now();

  update public.admissions
  set student_id = v_student.id,
      status = 'approved',
      account_status = 'invitation_sent',
      account_status_error = null,
      account_status_updated_at = now(),
      account_invited_at = coalesce(account_invited_at, now())
  where id = p_admission_id;

  return jsonb_build_object(
    'result', 'completed',
    'student_id', v_student.id,
    'account_status', 'invitation_sent'
  );
end
$function$;

create or replace function public.fail_jhorka_admission_account(
  p_admission_id bigint,
  p_safe_error text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update public.admissions
  set account_status = 'failed',
      account_status_error = left(coalesce(p_safe_error, 'account_setup_failed'), 200),
      account_status_updated_at = now()
  where id = p_admission_id
    and account_status in ('processing', 'account_created');
end
$function$;

revoke all on function public.claim_jhorka_admission_account(bigint) from public, anon, authenticated;
revoke all on function public.record_jhorka_admission_account_user(bigint, uuid) from public, anon, authenticated;
revoke all on function public.finish_jhorka_admission_account(bigint, uuid) from public, anon, authenticated;
revoke all on function public.fail_jhorka_admission_account(bigint, text) from public, anon, authenticated;

grant execute on function public.claim_jhorka_admission_account(bigint) to service_role;
grant execute on function public.record_jhorka_admission_account_user(bigint, uuid) to service_role;
grant execute on function public.finish_jhorka_admission_account(bigint, uuid) to service_role;
grant execute on function public.fail_jhorka_admission_account(bigint, text) to service_role;

commit;

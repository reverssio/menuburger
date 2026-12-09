update auth.users
set confirmation_token = coalesce(confirmation_token, ''),
    recovery_token = coalesce(recovery_token, ''),
    email_change_token_new = coalesce(email_change_token_new, ''),
    email_change = coalesce(email_change, '')
where email like '%@menuburger.local';

create or replace function public.staff_admin_create_user(
  p_username text,
  p_email text,
  p_full_name text,
  p_role_code text,
  p_branch_id text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_actor_role text := private.current_staff_role();
  v_role_row public.roles%rowtype;
  v_uid uuid := gen_random_uuid();
  v_hash text;
  v_uname text := lower(trim(coalesce(p_username, '')));
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := trim(coalesce(p_full_name, ''));
begin
  if v_actor is null or v_actor_role <> 'administrator' then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only Administrators can create staff accounts.');
  end if;

  if v_uname = '' or v_email = '' or char_length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Username, email, and full name are required.');
  end if;

  select * into v_role_row from public.roles where code = p_role_code;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid-role', 'message', 'Unknown role.');
  end if;

  if v_role_row.is_branch_scoped and (p_branch_id is null or not exists (select 1 from public.branches where id = p_branch_id)) then
    return jsonb_build_object('ok', false, 'reason', 'branch-required', 'message', 'A valid branch is required for ' || v_role_row.name || '.');
  end if;

  if p_password is null or char_length(p_password) < 12
     or p_password ~ '\s'
     or p_password !~ '[A-Z]'
     or p_password !~ '[a-z]'
     or p_password !~ '[0-9]'
     or p_password !~ '[^A-Za-z0-9]' then
    return jsonb_build_object('ok', false, 'reason', 'weak-password', 'message', 'Password must be at least 12 characters with upper, lower, number, and symbol.');
  end if;

  if exists (select 1 from public.staff_users where lower(username) = v_uname or lower(email) = v_email)
     or exists (select 1 from auth.users where lower(email) = v_email) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate', 'message', 'Username or email already exists.');
  end if;

  v_hash := extensions.crypt(p_password, extensions.gen_salt('bf', 10));

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
  ) values (
    '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
    v_email, v_hash, now(),
    '', '', '', '',
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    '{}'::jsonb, now(), now(), false, false
  );

  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, created_at, updated_at
  ) values (
    gen_random_uuid(), v_uid, v_uid::text,
    jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
    'email', now(), now()
  );

  insert into public.staff_users(id, username, email, full_name, role_code, branch_id, is_active)
  values (v_uid, v_uname, v_email, v_name, p_role_code, case when v_role_row.is_branch_scoped then p_branch_id else null end, true);

  insert into private.password_history(user_id, password_hash) values (v_uid, v_hash);

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_actor, v_actor_role, case when v_role_row.is_branch_scoped then p_branch_id else null end,
    'account_created', 'staff_user', v_uid::text,
    jsonb_build_object('username', v_uname, 'role_code', p_role_code, 'branch_id', p_branch_id)
  );

  return jsonb_build_object('ok', true, 'userId', v_uid, 'username', v_uname, 'email', v_email);
end;
$$;

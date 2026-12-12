create or replace function private.verify_server_secret(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stored text;
  v_a bytea;
  v_b bytea;
  v_diff integer := 0;
  v_i integer;
begin
  select value into v_stored from private.server_config where key = 'session_secret' limit 1;
  if v_stored is null or p_secret is null or p_secret = '' then
    return false;
  end if;
  v_a := extensions.hmac(convert_to(v_stored, 'utf8'), convert_to('mb-secret-cmp', 'utf8'), 'sha256');
  v_b := extensions.hmac(convert_to(p_secret, 'utf8'), convert_to('mb-secret-cmp', 'utf8'), 'sha256');
  for v_i in 0..31 loop
    v_diff := v_diff | (get_byte(v_a, v_i) # get_byte(v_b, v_i));
  end loop;
  return v_diff = 0;
end;
$$;

revoke all on function private.verify_server_secret(text) from public, anon, authenticated;

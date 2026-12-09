create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon;
revoke all on schema private from authenticated;

create table public.branches (
  id text primary key,
  name text not null,
  short_name text not null,
  address text not null,
  phone text,
  delivery_fee_php integer not null default 0 check (delivery_fee_php >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.roles (
  code text primary key,
  name text not null,
  is_branch_scoped boolean not null,
  description text not null
);

create table public.staff_users (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  email text unique not null,
  full_name text not null,
  role_code text not null references public.roles(code),
  branch_id text references public.branches(id),
  is_active boolean not null default true,
  failed_login_attempts integer not null default 0 check (failed_login_attempts >= 0),
  locked_until timestamptz,
  must_change_password boolean not null default false,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_staff_users_role_code on public.staff_users(role_code);
create index idx_staff_users_branch_id on public.staff_users(branch_id);

create table private.server_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

create table private.password_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create index idx_password_history_user_id on private.password_history(user_id, created_at desc);

create table private.staff_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text unique not null,
  csrf_token text not null,
  access_token text not null,
  refresh_token text not null,
  access_expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index idx_staff_sessions_user_id on private.staff_sessions(user_id);
create index idx_staff_sessions_expires_at on private.staff_sessions(expires_at);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_user_id uuid references public.staff_users(id) on delete set null,
  actor_role text,
  branch_id text references public.branches(id) on delete set null,
  event_type text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

create index idx_audit_logs_created_at on public.audit_logs(created_at desc);
create index idx_audit_logs_branch_created on public.audit_logs(branch_id, created_at desc);
create index idx_audit_logs_actor on public.audit_logs(actor_user_id);
create index idx_audit_logs_event_type on public.audit_logs(event_type);

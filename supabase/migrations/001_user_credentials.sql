create table if not exists public.user_credentials (
  user_id uuid primary key references auth.users (id) on delete cascade,
  encrypted_password text not null,

  recovery_codes_hash text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_credentials enable row level security;

revoke all on table public.user_credentials from anon, authenticated;

create or replace function public.auth_user_id_by_email(p_email text)
returns uuid
language sql
security definer
stable
set search_path = ''
as $$
  select id
  from auth.users
  where lower(email) = lower(p_email)
  limit 1;
$$;

create or replace function public.auth_totp_factor_id(p_user_id uuid)
returns uuid
language sql
security definer
stable
set search_path = ''
as $$

  select id
  from auth.mfa_factors
  where user_id = p_user_id
    and factor_type = 'totp'
  order by (status = 'verified') desc, created_at desc
  limit 1;
$$;

revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
revoke all on function public.auth_totp_factor_id(uuid) from public, anon, authenticated;

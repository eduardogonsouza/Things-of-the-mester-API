create table if not exists public.idempotency_keys (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (char_length(key) between 8 and 128),
  scope text not null,
  request_hash text not null,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  response_body jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (user_id, key)
);

alter table public.idempotency_keys enable row level security;

revoke all on table public.idempotency_keys from anon, authenticated;

create index if not exists idempotency_keys_created_idx
  on public.idempotency_keys (created_at);

create or replace function public.purge_expired_idempotency_keys(
  p_older_than interval default interval '7 days'
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from public.idempotency_keys
  where created_at < now() - p_older_than;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.purge_expired_idempotency_keys(interval) from public, anon, authenticated;

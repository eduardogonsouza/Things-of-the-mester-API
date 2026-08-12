-- Chaves de idempotencia.
--
-- Adicao ao plano original, exigida pelo envio de campanha do convidado: aquele
-- fluxo cria uma campanha e varias mesas em sequencia e precisa poder ser
-- retomado sem duplicar nada se a conexao cair no meio.
--
-- A chave e guardada junto com o hash do corpo da requisicao. Repetir a chave
-- com o mesmo corpo devolve o resultado ja gravado; repetir com corpo diferente
-- e erro do cliente e responde 409.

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

-- Igual a `user_credentials`: RLS habilitada, nenhuma policy. Apenas o backend
-- com service_role manipula estas linhas; nenhum cliente precisa ve-las.
alter table public.idempotency_keys enable row level security;

revoke all on table public.idempotency_keys from anon, authenticated;

create index if not exists idempotency_keys_created_idx
  on public.idempotency_keys (created_at);

-- Rotina de limpeza. As chaves so precisam viver enquanto um cliente puder
-- repetir a requisicao; sem expurgo a tabela cresceria indefinidamente.
-- Agende com pg_cron ou chame manualmente.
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

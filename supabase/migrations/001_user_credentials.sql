-- Credenciais internas da conta e funcoes auxiliares de autenticacao.
--
-- O produto autentica com e-mail (identificador) + TOTP, sem enviar e-mail.
-- O Supabase, porem, so aceita TOTP como segundo fator: e preciso existir um
-- primeiro fator. A solucao e uma senha aleatoria gerada pelo backend, que o
-- usuario nunca ve nem digita, guardada aqui cifrada com AES-256-GCM.

create table if not exists public.user_credentials (
  user_id uuid primary key references auth.users (id) on delete cascade,
  encrypted_password text not null,
  -- Hashes bcrypt dos codigos de recuperacao. Cada codigo vale uma troca de
  -- autenticador e e removido do array quando consumido.
  recovery_codes_hash text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- RLS habilitada e nenhuma policy criada: qualquer papel sujeito a RLS
-- (anon, authenticated) recebe zero linhas. Somente service_role, que ignora
-- RLS, alcanca esta tabela. E deliberado que nao exista policy de leitura.
alter table public.user_credentials enable row level security;

revoke all on table public.user_credentials from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Funcoes de consulta ao schema auth
--
-- O schema `auth` nao e exposto pelo PostgREST, entao o backend nao consegue
-- consultar `auth.users` nem `auth.mfa_factors` diretamente. Estas funcoes
-- SECURITY DEFINER abrem exatamente as duas leituras necessarias, e nada mais.
-- ---------------------------------------------------------------------------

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
  -- Prefere o fator ja verificado; durante o cadastro existe apenas o
  -- fator recem-criado, ainda com status 'unverified'.
  select id
  from auth.mfa_factors
  where user_id = p_user_id
    and factor_type = 'totp'
  order by (status = 'verified') desc, created_at desc
  limit 1;
$$;

-- Sem estes revokes as funcoes ficariam chamaveis por qualquer cliente com a
-- chave publica, permitindo enumerar contas via /rest/v1/rpc.
revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
revoke all on function public.auth_totp_factor_id(uuid) from public, anon, authenticated;

-- Imagens de mapas, tokens e objetos.
--
-- No editor local as imagens vivem como Data URL dentro do documento. Enviar
-- esses base64 dentro de cada snapshot faria o mesmo mapa subir a cada
-- sincronizacao. Aqui o binario vai para o Storage e o snapshot guarda apenas
-- uma referencia `asset://<id>`.

create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  storage_path text not null,
  content_type text not null
    check (content_type in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

alter table public.assets enable row level security;

-- Deduplicacao: o mesmo arquivo enviado duas vezes pela mesma conta reaproveita
-- a linha existente. Importa na conversao de uma campanha do modo convidado,
-- onde o mesmo Data URL costuma aparecer repetido em varias cenas.
create unique index if not exists assets_owner_sha256_idx
  on public.assets (owner_id, sha256);

create unique index if not exists assets_storage_path_idx
  on public.assets (storage_path);

-- ---------------------------------------------------------------------------
-- Ligacao com a biblioteca (declarada aqui porque 005 roda antes desta tabela)
--
-- `on delete set null`: apagar uma imagem nao pode apagar o item da biblioteca,
-- que mantem nome, tamanho e demais ajustes. O item apenas fica sem imagem.
-- `variant_asset_ids` e um array e nao aceita chave estrangeira; a limpeza
-- daquelas referencias fica a cargo do cliente.
-- ---------------------------------------------------------------------------

alter table public.token_library_items
  drop constraint if exists token_library_items_image_asset_id_fkey;
alter table public.token_library_items
  add constraint token_library_items_image_asset_id_fkey
  foreign key (image_asset_id) references public.assets (id) on delete set null;

alter table public.object_library_items
  drop constraint if exists object_library_items_image_asset_id_fkey;
alter table public.object_library_items
  add constraint object_library_items_image_asset_id_fkey
  foreign key (image_asset_id) references public.assets (id) on delete set null;

-- Soma consumida pela conta, usada para aplicar a cota antes de cada upload.
create or replace function public.account_storage_bytes()
returns bigint
language sql
security invoker
stable
set search_path = ''
as $$
  select coalesce(sum(size_bytes), 0)::bigint
  from public.assets
  where owner_id = (select auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Supabase Storage
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('user-assets', 'user-assets', false)
on conflict (id) do nothing;

-- O primeiro segmento do caminho e sempre o id do dono: `{owner_id}/{asset_id}.{ext}`.
-- Isso permite autorizar por prefixo sem consultar a tabela `assets`.
drop policy if exists "user_assets_select_own" on storage.objects;
create policy "user_assets_select_own"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'user-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "user_assets_insert_own" on storage.objects;
create policy "user_assets_insert_own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'user-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "user_assets_update_own" on storage.objects;
create policy "user_assets_update_own"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'user-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'user-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "user_assets_delete_own" on storage.objects;
create policy "user_assets_delete_own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'user-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

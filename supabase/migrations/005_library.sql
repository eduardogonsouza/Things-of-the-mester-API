-- Biblioteca global do mestre.
--
-- Diferente das cenas, a biblioteca e relacional: ela pertence a conta e nao a
-- uma mesa, precisa aparecer em todas as campanhas e e consultada e editada
-- item a item. As faixas dos checks acompanham a normalizacao do editor em
-- `model.ts`, para que um item criado pela API nunca seja rejeitado ao abrir.
--
-- As chaves estrangeiras para `assets` sao adicionadas em 006, depois que
-- aquela tabela existe.

create table if not exists public.token_library_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  color text not null default '#c9a227' check (color ~ '^#[0-9a-fA-F]{6}$'),
  frame text not null default 'circle' check (frame in ('circle', 'square', 'none')),
  opacity real not null default 1 check (opacity between 0.1 and 1),
  default_size real not null default 64 check (default_size between 12 and 600),
  rotation real not null default 0 check (rotation >= 0 and rotation < 360),
  mirror_x boolean not null default false,
  mirror_y boolean not null default false,
  show_label boolean not null default true,
  image_asset_id uuid,
  -- Ate 9 variantes, igual ao limite das teclas 1..9 no editor.
  variant_asset_ids uuid[] not null default '{}'
    check (array_length(variant_asset_ids, 1) is null or array_length(variant_asset_ids, 1) <= 9),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.token_library_items enable row level security;

create index if not exists token_library_owner_idx
  on public.token_library_items (owner_id, name);

drop trigger if exists token_library_set_updated_at on public.token_library_items;
create trigger token_library_set_updated_at
  before update on public.token_library_items
  for each row execute function public.set_updated_at();

create table if not exists public.object_library_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  default_width real not null default 120 check (default_width between 12 and 1600),
  default_height real not null default 120 check (default_height between 12 and 1600),
  default_layer text not null default 'below-tokens'
    check (default_layer in ('below-tokens', 'above-tokens')),
  lock_aspect_ratio boolean not null default true,
  image_asset_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.object_library_items enable row level security;

create index if not exists object_library_owner_idx
  on public.object_library_items (owner_id, name);

drop trigger if exists object_library_set_updated_at on public.object_library_items;
create trigger object_library_set_updated_at
  before update on public.object_library_items
  for each row execute function public.set_updated_at();

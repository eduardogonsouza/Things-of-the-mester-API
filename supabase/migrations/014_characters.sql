create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete set null,
  name text not null check (char_length(name) between 1 and 160),
  player_name text check (player_name is null or char_length(player_name) <= 120),
  system text not null default 'ordem-paranormal'
    check (char_length(system) between 1 and 40),
  image_asset_id uuid references public.assets (id) on delete set null,
  revision bigint not null default 0,
  data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data) = 'object'),
  notes text check (notes is null or char_length(notes) <= 20000),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.characters enable row level security;

create index if not exists characters_owner_active_idx
  on public.characters (owner_id, updated_at desc)
  where deleted_at is null;

create index if not exists characters_campaign_idx
  on public.characters (campaign_id)
  where campaign_id is not null;

drop trigger if exists characters_set_updated_at on public.characters;
create trigger characters_set_updated_at
  before update on public.characters
  for each row execute function public.set_updated_at();

grant select, insert, update, delete on public.characters to authenticated;

drop policy if exists characters_select_own on public.characters;
create policy characters_select_own on public.characters
  for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists characters_insert_own on public.characters;
create policy characters_insert_own on public.characters
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
    and (
      campaign_id is null
      or exists (select 1 from public.campaigns c where c.id = campaign_id)
    )
  );

drop policy if exists characters_update_own on public.characters;
create policy characters_update_own on public.characters
  for update to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
    and (
      campaign_id is null
      or exists (select 1 from public.campaigns c where c.id = campaign_id)
    )
  );

drop policy if exists characters_delete_own on public.characters;
create policy characters_delete_own on public.characters
  for delete to authenticated
  using (owner_id = auth.uid());

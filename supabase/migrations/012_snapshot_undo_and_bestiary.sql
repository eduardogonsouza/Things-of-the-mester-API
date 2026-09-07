alter table public.tabletops
  add column if not exists previous_snapshot jsonb,
  add column if not exists previous_snapshot_at timestamptz,
  add column if not exists previous_revision bigint;

create or replace function public.capture_previous_snapshot()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if old.snapshot is not null and new.snapshot is distinct from old.snapshot then
    new.previous_snapshot := old.snapshot;
    new.previous_snapshot_at := old.snapshot_updated_at;
    new.previous_revision := old.revision;
  end if;

  return new;
end;
$$;

revoke all on function public.capture_previous_snapshot() from anon, authenticated;

drop trigger if exists tabletops_capture_previous_snapshot on public.tabletops;
create trigger tabletops_capture_previous_snapshot
  before update on public.tabletops
  for each row execute function public.capture_previous_snapshot();

create table if not exists public.creatures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  system text not null default 'ordem-paranormal'
    check (char_length(system) between 1 and 40),
  image_asset_id uuid references public.assets (id) on delete set null,
  data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data) = 'object'),
  notes text check (notes is null or char_length(notes) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.creatures enable row level security;

create index if not exists creatures_owner_name_idx
  on public.creatures (owner_id, name);

create index if not exists creatures_owner_system_idx
  on public.creatures (owner_id, system);

drop trigger if exists creatures_set_updated_at on public.creatures;
create trigger creatures_set_updated_at
  before update on public.creatures
  for each row execute function public.set_updated_at();

grant select, insert, update, delete on public.creatures to authenticated;

drop policy if exists creatures_select_own on public.creatures;
create policy creatures_select_own on public.creatures
  for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists creatures_insert_own on public.creatures;
create policy creatures_insert_own on public.creatures
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
  );

drop policy if exists creatures_update_own on public.creatures;
create policy creatures_update_own on public.creatures
  for update to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
  );

drop policy if exists creatures_delete_own on public.creatures;
create policy creatures_delete_own on public.creatures
  for delete to authenticated
  using (owner_id = auth.uid());

alter table public.campaigns
  add column if not exists deleted_at timestamptz;

alter table public.tabletops
  add column if not exists deleted_at timestamptz;

create index if not exists campaigns_owner_active_idx
  on public.campaigns (owner_id, updated_at desc)
  where deleted_at is null;

create index if not exists campaigns_owner_trash_idx
  on public.campaigns (owner_id, deleted_at desc)
  where deleted_at is not null;

create index if not exists tabletops_campaign_active_idx
  on public.tabletops (campaign_id, updated_at desc)
  where deleted_at is null;

create index if not exists tabletops_owner_trash_idx
  on public.tabletops (owner_id, deleted_at desc)
  where deleted_at is not null;

alter table public.tabletops
  add column if not exists notes text
    check (notes is null or char_length(notes) <= 20000);

alter table public.tabletops
  add column if not exists checklist jsonb not null default '[]'::jsonb
    check (jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) <= 100);

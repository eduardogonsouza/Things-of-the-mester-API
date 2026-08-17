create table if not exists public.tabletops (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,

owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  snapshot jsonb,

  revision bigint not null default 0,
  snapshot_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.tabletops enable row level security;

create index if not exists tabletops_campaign_updated_idx
  on public.tabletops (campaign_id, updated_at desc);

create index if not exists tabletops_owner_idx
  on public.tabletops (owner_id);

drop trigger if exists tabletops_set_updated_at on public.tabletops;
create trigger tabletops_set_updated_at
  before update on public.tabletops
  for each row execute function public.set_updated_at();

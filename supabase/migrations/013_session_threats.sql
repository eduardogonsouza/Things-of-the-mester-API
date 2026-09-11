alter table public.tabletops
  add column if not exists creature_ids uuid[] not null default '{}'::uuid[]
    check (array_length(creature_ids, 1) is null or array_length(creature_ids, 1) <= 100);

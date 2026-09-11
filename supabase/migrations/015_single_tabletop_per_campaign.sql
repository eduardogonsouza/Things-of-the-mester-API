alter table public.tabletops add column if not exists deleted_at timestamptz;

do $$
declare
  extra record;
  new_id uuid;
  base text;
begin
  for extra in
    select t.id, t.owner_id, t.name, c.name as campaign_name, c.description
    from (
      select
        id,
        campaign_id,
        owner_id,
        name,
        row_number() over (partition by campaign_id order by created_at, id) as rn
      from public.tabletops
      where deleted_at is null
    ) t
    join public.campaigns c on c.id = t.campaign_id
    where t.rn > 1
  loop
    base := left(
      coalesce(nullif(trim(extra.campaign_name), ''), 'Campanha')
        || ' · '
        || coalesce(nullif(trim(extra.name), ''), 'Mesa'),
      120
    );

    insert into public.campaigns (owner_id, name, description)
    values (extra.owner_id, base, extra.description)
    returning id into new_id;

    update public.tabletops set campaign_id = new_id where id = extra.id;
  end loop;
end $$;

create unique index if not exists tabletops_one_live_per_campaign
  on public.tabletops (campaign_id)
  where deleted_at is null;

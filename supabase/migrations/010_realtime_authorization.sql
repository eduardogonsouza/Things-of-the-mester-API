drop policy if exists "tabletop_owner_realtime" on realtime.messages;
create policy "tabletop_owner_realtime"
  on realtime.messages for all to authenticated
  using (
    realtime.messages.extension in ('broadcast')
    and exists (
      select 1
      from public.tabletops t
      where t.id::text = split_part(realtime.topic(), ':', 2)
        and t.owner_id = (select auth.uid())
    )
  )
  with check (
    realtime.messages.extension in ('broadcast')
    and exists (
      select 1
      from public.tabletops t
      where t.id::text = split_part(realtime.topic(), ':', 2)
        and t.owner_id = (select auth.uid())
    )
  );

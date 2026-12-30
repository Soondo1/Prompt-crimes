-- Prompt Crimes: security hardening (RLS, least-privilege grants, storage lockdown)
-- and gameplay support columns (turn_offset for host skip, next_room_code for rematch)

-- 1. Gameplay columns & integrity constraints on rooms
alter table public.rooms
  add column if not exists turn_offset int not null default 0,
  add column if not exists next_room_code text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'rooms_max_turns_check'
  ) then
    alter table public.rooms
      add constraint rooms_max_turns_check check (max_turns >= 1 and max_turns <= 20);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'rooms_current_turn_check'
  ) then
    alter table public.rooms
      add constraint rooms_current_turn_check check (current_turn >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'rooms_turn_offset_check'
  ) then
    alter table public.rooms
      add constraint rooms_turn_offset_check check (turn_offset >= 0);
  end if;
end $$;

-- Index host_id for RLS policy checks
create index if not exists idx_rooms_host_id
  on public.rooms (host_id);

-- 2. Apply least-privilege table grants
-- Clients read rooms/turns; only authenticated (including anonymous) hosts create/update rooms.
-- Only service_role (generate-turn Edge Function) inserts turns and uploads drawings.
revoke all on table public.rooms from anon, authenticated;
grant select on table public.rooms to anon;
grant select, insert, update on table public.rooms to authenticated;

revoke all on table public.turns from anon, authenticated;
grant select on table public.turns to anon, authenticated;

-- 3. Tighten RLS policies on public.rooms
drop policy if exists "rooms_permissive_all" on public.rooms;
drop policy if exists "rooms_select_all" on public.rooms;
drop policy if exists "rooms_insert_host" on public.rooms;
drop policy if exists "rooms_update_host" on public.rooms;

create policy "rooms_select_all"
  on public.rooms
  for select
  to anon, authenticated
  using (true);

create policy "rooms_insert_host"
  on public.rooms
  for insert
  to authenticated
  with check (
    host_id = (select auth.uid())::text
    and status = 'lobby'
    and current_turn = 0
    and turn_offset = 0
    and next_room_code is null
  );

create policy "rooms_update_host"
  on public.rooms
  for update
  to authenticated
  using (host_id = (select auth.uid())::text)
  with check (host_id = (select auth.uid())::text);

-- 4. Tighten RLS policies on public.turns (read-only for clients)
drop policy if exists "turns_permissive_all" on public.turns;
drop policy if exists "turns_select_all" on public.turns;

create policy "turns_select_all"
  on public.turns
  for select
  to anon, authenticated
  using (true);

-- 5. Lock down drawings Storage bucket (public read only; Edge Function uploads via service_role)
drop policy if exists "drawings_permissive_insert" on storage.objects;
drop policy if exists "drawings_permissive_update" on storage.objects;
drop policy if exists "drawings_public_select" on storage.objects;

create policy "drawings_public_select"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'drawings');

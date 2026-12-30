-- Prompt Crimes initial schema, Realtime publication, RLS policies, and Drawings Storage bucket

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  host_id text not null,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  player_order text[] not null default '{}',
  current_turn int not null default 0,
  max_turns int not null default 6,
  created_at timestamptz not null default now()
);

create table if not exists public.turns (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  turn_number int not null,
  player_name text not null,
  prompt text not null,
  image_url text not null,
  created_at timestamptz not null default now(),
  unique (room_id, turn_number)
);

create index if not exists idx_turns_room_turn
  on public.turns (room_id, turn_number);

-- Idempotently add rooms and turns to the supabase_realtime publication
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'turns'
  ) then
    alter publication supabase_realtime add table public.turns;
  end if;
end $$;

-- Grant schema/table privileges and enable permissive hackathon RLS policies
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.rooms to anon, authenticated;
grant select, insert, update, delete on table public.turns to anon, authenticated;

alter table public.rooms enable row level security;
alter table public.turns enable row level security;

drop policy if exists "rooms_permissive_all" on public.rooms;
create policy "rooms_permissive_all"
  on public.rooms
  for all
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "turns_permissive_all" on public.turns;
create policy "turns_permissive_all"
  on public.turns
  for all
  to anon, authenticated
  using (true)
  with check (true);

-- Create public Storage bucket for generated sketch drawings
insert into storage.buckets (id, name, public)
values ('drawings', 'drawings', true)
on conflict (id) do update set public = true;

drop policy if exists "drawings_public_select" on storage.objects;
create policy "drawings_public_select"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'drawings');

drop policy if exists "drawings_permissive_insert" on storage.objects;
create policy "drawings_permissive_insert"
  on storage.objects
  for insert
  to anon, authenticated
  with check (bucket_id = 'drawings');

drop policy if exists "drawings_permissive_update" on storage.objects;
create policy "drawings_permissive_update"
  on storage.objects
  for update
  to anon, authenticated
  using (bucket_id = 'drawings')
  with check (bucket_id = 'drawings');

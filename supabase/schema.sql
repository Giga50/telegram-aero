create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique
    check (username ~ '^[a-z0-9_]{3,20}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null default auth.uid()
    references public.profiles(id) on delete cascade,
  recipient_id uuid references public.profiles(id) on delete cascade,
  body text not null
    check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists messages_created_at_idx
  on public.messages (created_at desc);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  nick text;
begin
  nick := lower(new.raw_user_meta_data ->> 'username');

  if nick is null or nick !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Invalid username';
  end if;

  insert into public.profiles (id, username)
  values (new.id, nick);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.messages enable row level security;

revoke all on public.profiles from anon, authenticated;
revoke all on public.messages from anon, authenticated;

grant select on public.profiles to authenticated;
grant select, insert on public.messages to authenticated;

drop policy if exists "read profiles" on public.profiles;

create policy "read profiles"
on public.profiles
for select to authenticated
using (true);

drop policy if exists "read messages" on public.messages;

create policy "read messages"
on public.messages
for select to authenticated
using (
  recipient_id is null
  or sender_id = (select auth.uid())
  or recipient_id = (select auth.uid())
);

drop policy if exists "insert messages" on public.messages;

create policy "insert messages"
on public.messages
for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and (
    recipient_id is null
    or recipient_id <> (select auth.uid())
  )
);

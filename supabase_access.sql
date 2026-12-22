-- Who may use OR Planner. Only people the owner invites can create an account,
-- sync, or use the AI. Run after supabase_schema.sql. Safe to run again.

create schema if not exists private;

create table if not exists public.app_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now()
);

-- The code goes in the invite link. It works once, and only for this email.
create table if not exists public.app_invites (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  code text not null default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);

alter table public.app_members enable row level security;
alter table public.app_invites enable row level security;

-- First run only: everyone who already has an account keeps it, and the first
-- account becomes the owner.
insert into public.app_members (user_id, email, role)
select id, lower(coalesce(email, '')), case when row_number() over (order by created_at, id) = 1 then 'owner' else 'member' end
from auth.users
where not exists (select 1 from public.app_members);

create or replace function private.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_members where user_id = auth.uid());
$$;

create or replace function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_members where user_id = auth.uid() and role = 'owner');
$$;

-- Runs inside every sign-up. An error here means no account is created.
create or replace function private.admit_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from auth.users where id <> new.id) then
    insert into public.app_members (user_id, email, role) values (new.id, lower(coalesce(new.email, '')), 'owner');
    return new;
  end if;
  delete from public.app_invites
  where email = lower(new.email) and code = new.raw_user_meta_data ->> 'invite';
  if not found then
    raise exception 'OR Planner is invite only';
  end if;
  insert into public.app_members (user_id, email) values (new.id, lower(new.email));
  return new;
end;
$$;

drop trigger if exists admit_new_user on auth.users;
create trigger admit_new_user after insert on auth.users
for each row execute function private.admit_new_user();

-- Inviting someone who already has an account lets them straight back in.
-- No invite is saved, so the app knows they only need to sign in. Triggers run
-- before the row policies, so this has to check for the owner itself.
create or replace function private.readmit_existing_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  existing uuid;
begin
  if not private.is_owner() then
    raise exception 'Only the owner can invite people' using errcode = '42501';
  end if;
  select id into existing from auth.users where lower(email) = new.email limit 1;
  if existing is null then
    return new;
  end if;
  insert into public.app_members (user_id, email) values (existing, new.email) on conflict (user_id) do nothing;
  return null;
end;
$$;

drop trigger if exists readmit_existing_user on public.app_invites;
create trigger readmit_existing_user before insert on public.app_invites
for each row execute function private.readmit_existing_user();

revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.is_member(), private.is_owner() to authenticated;

revoke all on public.app_members, public.app_invites from anon, authenticated;
grant select, delete on public.app_members to authenticated;
grant select, delete, insert (email) on public.app_invites to authenticated;

drop policy if exists "See yourself, or everyone as the owner" on public.app_members;
create policy "See yourself, or everyone as the owner" on public.app_members
for select to authenticated using (user_id = (select auth.uid()) or (select private.is_owner()));

drop policy if exists "The owner can remove members" on public.app_members;
create policy "The owner can remove members" on public.app_members
for delete to authenticated using ((select private.is_owner()) and role <> 'owner');

drop policy if exists "The owner manages invites" on public.app_invites;
create policy "The owner manages invites" on public.app_invites
for all to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));

-- On top of "only your own planner": and only while you are a member.
drop policy if exists "Only members can sync" on public.or_planner_sync;
create policy "Only members can sync" on public.or_planner_sync
as restrictive for all to authenticated
using ((select private.is_member())) with check ((select private.is_member()));

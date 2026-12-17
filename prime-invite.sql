begin;

create table prime_gym_private.invite_owners (
  user_id uuid primary key references auth.users(id)
);
create table prime_gym_private.username_invites (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  invite_id uuid unique not null default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  expires_at timestamptz not null,
  username text unique check (username ~ '^[a-z][a-z0-9_]{2,31}$'),
  lease_id uuid,
  lease_expires_at timestamptz,
  redeemed_by uuid unique references auth.users(id),
  redeemed_at timestamptz,
  check ((lease_id is null) = (lease_expires_at is null)),
  check ((redeemed_by is null) = (redeemed_at is null))
);
create table prime_gym_private.username_accounts (
  username text primary key check (username ~ '^[a-z][a-z0-9_]{2,31}$'),
  user_id uuid unique not null references auth.users(id),
  invite_id uuid unique not null references prime_gym_private.username_invites(invite_id)
);
alter table prime_gym_private.invite_owners enable row level security;
alter table prime_gym_private.username_invites enable row level security;
alter table prime_gym_private.username_accounts enable row level security;
revoke all on prime_gym_private.invite_owners,prime_gym_private.username_invites,
  prime_gym_private.username_accounts from public,anon,authenticated,service_role;

create function prime_gym_private.create_username_invite(p_token_hash text,p_owner_id uuid,p_ttl_seconds integer)
returns timestamptz language plpgsql security definer set search_path=''
as $$
declare expiry timestamptz;
begin
  if not exists (
    select 1 from prime_gym_private.invite_owners o
    join public.prime_gym_editors e on e.user_id=o.user_id
    where o.user_id=p_owner_id
  ) then raise exception 'not authorized' using errcode='42501'; end if;
  if p_ttl_seconds is null or p_ttl_seconds not between 300 and 86400
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid invite' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text,12472));
  if (select count(*) from prime_gym_private.username_invites i where i.owner_id=p_owner_id
      and i.redeemed_at is null and i.expires_at>clock_timestamp()) >= 20 then
    raise exception 'too many active invites' using errcode='22023';
  end if;
  expiry := clock_timestamp()+make_interval(secs=>p_ttl_seconds);
  insert into prime_gym_private.username_invites(token_hash,owner_id,expires_at)
  values (p_token_hash,p_owner_id,expiry);
  return expiry;
end;
$$;

create function prime_gym_private.claim_username_invite(p_token_hash text,p_username text,p_lease_id uuid)
returns table(invite_id uuid,lease_expires_at timestamptz)
language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype;
begin
  if p_username is null or p_username !~ '^[a-z][a-z0-9_]{2,31}$' or p_lease_id is null then
    raise exception 'invalid request' using errcode='22023'; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  if not found or rec.redeemed_at is not null or rec.expires_at<=clock_timestamp()
    or (rec.username is not null and rec.username<>p_username)
    or (rec.lease_expires_at>clock_timestamp() and rec.lease_id<>p_lease_id) then return;
  end if;
  -- Reclaim only a terminal reservation without any observed Auth identity.
  -- A slow in-flight Auth create can still produce a provisional identity; its
  -- prior lease cannot finalize, and it has no editor grant or username mapping.
  update prime_gym_private.username_invites abandoned
    set username=null,lease_id=null,lease_expires_at=null
    where abandoned.token_hash<>p_token_hash and abandoned.username=p_username
      and abandoned.redeemed_by is null and abandoned.expires_at<=clock_timestamp()
      and (abandoned.lease_expires_at is null or abandoned.lease_expires_at<=clock_timestamp())
      and not exists (select 1 from auth.users u
        where u.raw_app_meta_data->>'prime_invite_id'=abandoned.invite_id::text);
  return query update prime_gym_private.username_invites i
    set username=p_username,lease_id=p_lease_id,lease_expires_at=least(i.expires_at,clock_timestamp()+interval '90 seconds')
    where i.token_hash=p_token_hash returning i.invite_id,i.lease_expires_at;
exception when unique_violation then
  return;
end;
$$;

create function prime_gym_private.finalize_username_invite(p_token_hash text,p_lease_id uuid,p_user_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype;
begin
  if p_lease_id is null or p_user_id is null then return false; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  if not found then return false; end if;
  if rec.redeemed_by is not null then return rec.redeemed_by=p_user_id and rec.lease_id=p_lease_id; end if;
  if rec.username is null or rec.lease_id is distinct from p_lease_id
    or rec.expires_at<=clock_timestamp() or rec.lease_expires_at<=clock_timestamp()
    or not exists (select 1 from auth.users u where u.id=p_user_id and u.email_confirmed_at is not null
      and u.raw_app_meta_data->>'prime_invite_id'=rec.invite_id::text
      and u.raw_app_meta_data->>'prime_username'=rec.username)
  then return false; end if;
  insert into prime_gym_private.username_accounts(username,user_id,invite_id)
    values (rec.username,p_user_id,rec.invite_id);
  insert into public.prime_gym_editors(user_id) values (p_user_id) on conflict (user_id) do nothing;
  update prime_gym_private.username_invites set redeemed_by=p_user_id,redeemed_at=clock_timestamp()
    where token_hash=p_token_hash;
  return true;
end;
$$;

create function prime_gym_private.release_username_invite(p_token_hash text,p_lease_id uuid)
returns boolean language sql security definer set search_path=''
as $$
  with changed as (
    update prime_gym_private.username_invites i set lease_id=null,lease_expires_at=null
    where i.token_hash=p_token_hash and i.lease_id=p_lease_id and i.redeemed_by is null returning 1
  ) select exists (select 1 from changed);
$$;

create function prime_gym_private.lookup_username(p_username text)
returns table(user_id uuid,email text)
language sql security definer set search_path=''
as $$
  select u.id,u.email::text from prime_gym_private.username_accounts a
  join auth.users u on u.id=a.user_id
  join public.prime_gym_editors e on e.user_id=u.id
  where a.username=p_username and u.email_confirmed_at is not null;
$$;

create function public.prime_owner_create_invite(p_token_hash text,p_owner_id uuid,p_ttl_seconds integer)
returns timestamptz language sql security invoker set search_path=''
as $$ select prime_gym_private.create_username_invite(p_token_hash,p_owner_id,p_ttl_seconds); $$;
create function public.prime_invite_claim(p_token_hash text,p_username text,p_lease_id uuid)
returns table(invite_id uuid,lease_expires_at timestamptz) language sql security invoker set search_path=''
as $$ select * from prime_gym_private.claim_username_invite(p_token_hash,p_username,p_lease_id); $$;
create function public.prime_invite_finalize(p_token_hash text,p_lease_id uuid,p_user_id uuid)
returns boolean language sql security invoker set search_path=''
as $$ select prime_gym_private.finalize_username_invite(p_token_hash,p_lease_id,p_user_id); $$;
create function public.prime_invite_release(p_token_hash text,p_lease_id uuid)
returns boolean language sql security invoker set search_path=''
as $$ select prime_gym_private.release_username_invite(p_token_hash,p_lease_id); $$;
create function public.prime_username_lookup(p_username text)
returns table(user_id uuid,email text) language sql security invoker set search_path=''
as $$ select * from prime_gym_private.lookup_username(p_username); $$;

grant usage on schema prime_gym_private to service_role;
revoke all on function
  prime_gym_private.create_username_invite(text,uuid,integer),prime_gym_private.claim_username_invite(text,text,uuid),
  prime_gym_private.finalize_username_invite(text,uuid,uuid),prime_gym_private.release_username_invite(text,uuid),
  prime_gym_private.lookup_username(text),public.prime_owner_create_invite(text,uuid,integer),
  public.prime_invite_claim(text,text,uuid),public.prime_invite_finalize(text,uuid,uuid),
  public.prime_invite_release(text,uuid),public.prime_username_lookup(text)
from public,anon,authenticated,service_role;
grant execute on function
  prime_gym_private.create_username_invite(text,uuid,integer),prime_gym_private.claim_username_invite(text,text,uuid),
  prime_gym_private.finalize_username_invite(text,uuid,uuid),prime_gym_private.release_username_invite(text,uuid),
  prime_gym_private.lookup_username(text),public.prime_owner_create_invite(text,uuid,integer),
  public.prime_invite_claim(text,text,uuid),public.prime_invite_finalize(text,uuid,uuid),
  public.prime_invite_release(text,uuid),public.prime_username_lookup(text)
to service_role;

create function prime_gym_private.invite_status(p_token_hash text,p_lease_id uuid,p_user_id uuid)
returns boolean language sql security definer set search_path=''
as $$
  select exists (select 1 from prime_gym_private.username_invites i
    where i.token_hash=p_token_hash and i.lease_id=p_lease_id and i.redeemed_by=p_user_id);
$$;
create function prime_gym_private.invite_provisional(p_token_hash text,p_lease_id uuid)
returns table(user_id uuid)
language sql security definer set search_path=''
as $$
  select u.id from prime_gym_private.username_invites i
  join auth.users u on u.raw_app_meta_data->>'prime_invite_id'=i.invite_id::text
    and u.raw_app_meta_data->>'prime_username'=i.username
  where i.token_hash=p_token_hash and i.lease_id=p_lease_id
    and i.expires_at>clock_timestamp() and i.lease_expires_at>clock_timestamp() and i.redeemed_by is null
    and u.email_confirmed_at is not null;
$$;
create function public.prime_invite_status(p_token_hash text,p_lease_id uuid,p_user_id uuid)
returns boolean language sql security invoker set search_path=''
as $$ select prime_gym_private.invite_status(p_token_hash,p_lease_id,p_user_id); $$;
create function public.prime_invite_provisional(p_token_hash text,p_lease_id uuid)
returns table(user_id uuid) language sql security invoker set search_path=''
as $$ select * from prime_gym_private.invite_provisional(p_token_hash,p_lease_id); $$;
revoke all on function prime_gym_private.invite_status(text,uuid,uuid),
  prime_gym_private.invite_provisional(text,uuid),public.prime_invite_status(text,uuid,uuid),
  public.prime_invite_provisional(text,uuid) from public,anon,authenticated,service_role;
grant execute on function prime_gym_private.invite_status(text,uuid,uuid),
  prime_gym_private.invite_provisional(text,uuid),public.prime_invite_status(text,uuid,uuid),
  public.prime_invite_provisional(text,uuid) to service_role;
commit;

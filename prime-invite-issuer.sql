-- Apply once after prime-invite.sql and prime-invite-controls.sql with the same migration owner.
begin;
-- Serialize against DELETE and key-changing updates of either membership.
-- Lock membership before invite rows. For bulk offboarding, delete from
-- invite_owners before prime_gym_editors to retain matching lock order.
create or replace function prime_gym_private.lock_invite_issuer(p_issuer uuid)
returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  perform 1 from prime_gym_private.invite_owners o
    where o.user_id=p_issuer for key share;
  if not found then return false; end if;
  perform 1 from public.prime_gym_editors e
    where e.user_id=p_issuer for key share;
  return found;
end;
$$;
revoke all on function prime_gym_private.lock_invite_issuer(uuid)
from public,anon,authenticated,service_role;

create or replace function prime_gym_private.claim_username_invite(p_token_hash text,p_username text,p_lease_id uuid)
returns table(invite_id uuid,lease_expires_at timestamptz)
language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype; issuer uuid;
begin
  if p_username is null or p_username !~ '^[a-z][a-z0-9_]{2,31}$' or p_lease_id is null then
    raise exception 'invalid request' using errcode='22023'; end if;
  select i.owner_id into issuer from prime_gym_private.username_invites i where i.token_hash=p_token_hash;
  if not found or not prime_gym_private.lock_invite_issuer(issuer) then return; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  if not found or rec.owner_id is distinct from issuer or rec.redeemed_at is not null or rec.expires_at<=clock_timestamp()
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

create or replace function prime_gym_private.finalize_username_invite(p_token_hash text,p_lease_id uuid,p_user_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype; issuer uuid;
begin
  if p_lease_id is null or p_user_id is null then return false; end if;
  select i.owner_id into issuer from prime_gym_private.username_invites i where i.token_hash=p_token_hash;
  if not found or not prime_gym_private.lock_invite_issuer(issuer) then return false; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  if not found or rec.owner_id is distinct from issuer then return false; end if;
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

create or replace function prime_gym_private.create_username_invite(p_token_hash text,p_owner_id uuid,p_ttl_seconds integer)
returns timestamptz language plpgsql security definer set search_path=''
as $$
declare expiry timestamptz;
begin
  if not prime_gym_private.lock_invite_issuer(p_owner_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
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

-- Require the controls migration (revoked_at) before applying this draft.
-- Installation itself makes no changes to any issued invitation.
create or replace function prime_gym_private.expire_issuer_invites() returns trigger
language plpgsql security definer set search_path=''
as $$
declare stamp timestamptz;
begin
  if tg_op='UPDATE' and old.user_id is not distinct from new.user_id then return null; end if;
  stamp:=clock_timestamp();
  update prime_gym_private.username_invites i
    set revoked_at=stamp,expires_at=least(i.expires_at,stamp),lease_id=null,lease_expires_at=null
    where i.owner_id=old.user_id and i.redeemed_at is null
      and i.revoked_at is null and i.expires_at>stamp;
  return null;
end;
$$;
revoke all on function prime_gym_private.expire_issuer_invites()
  from public,anon,authenticated,service_role;

create trigger prime_gym_revoke_issuer_invites after delete or update of user_id on prime_gym_private.invite_owners
for each row execute function prime_gym_private.expire_issuer_invites();
create trigger prime_gym_revoke_issuer_invites after delete or update of user_id on public.prime_gym_editors
for each row execute function prime_gym_private.expire_issuer_invites();

commit;

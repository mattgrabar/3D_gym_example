-- Apply once after prime-invite-day.sql. Owner credentials never enter SQL.
begin;
alter table prime_gym_private.username_invites
  add column signup_operation_id uuid,
  add column signup_selected_username text,
  add column signup_bound_user_id uuid unique,
  add constraint prime_signup_identity_pair check (
    (signup_operation_id is null)=(signup_selected_username is null)
    and (signup_operation_id is not null or signup_bound_user_id is null)
    and (signup_selected_username is null or username is null or username=signup_selected_username)
  );
create unique index prime_signup_owner_operation on prime_gym_private.username_invites(owner_id,signup_operation_id)
  where signup_operation_id is not null;

-- Presence requires a confirmed native Auth user and server-only app_metadata;
-- reservation existence alone does not grant editor access.
create function prime_gym_private.signup_auth_identity(p_invite_id uuid,p_username text)
returns uuid language sql security invoker set search_path=''
as $$
  select u.id from auth.users u
  where u.email_confirmed_at is not null
    and u.email='prime-editor-'||p_invite_id::text||'@prime-gym.invalid'
    and u.raw_app_meta_data->>'prime_invite_id'=p_invite_id::text
    and u.raw_app_meta_data->>'prime_username'=p_username
    and u.raw_app_meta_data->>'prime_flow'='owner_selected'
  limit 1;
$$;
revoke all on function prime_gym_private.signup_auth_identity(uuid,text)
  from public,anon,authenticated,service_role;

create function public.prime_owner_prepare_signup(
  p_token_hash text,p_owner_id uuid,p_operation_id uuid,p_username text,p_ttl_seconds integer)
returns table(invite_id uuid,expires_at timestamptz,provisional_user_id uuid)
language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype;
begin
  if not prime_gym_private.lock_invite_issuer(p_owner_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_operation_id is null or p_username is null or p_username !~ '^[a-z][a-z0-9_]{2,31}$'
    or p_username ~ '^[0-9a-f]{32}$'
    or p_ttl_seconds is null or p_ttl_seconds not between 300 and 86400
  then raise exception 'invalid request' using errcode='22023'; end if;

  -- Same ordering/key as previous issuance; serializes the 20 active-invite cap.
  perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text,12472));
  select i.* into rec from prime_gym_private.username_invites i
    where i.owner_id=p_owner_id and i.signup_operation_id=p_operation_id for update;
  if found then
    if rec.token_hash is distinct from p_token_hash or rec.signup_selected_username is distinct from p_username
      or rec.redeemed_at is not null or rec.revoked_at is not null or rec.expires_at<=clock_timestamp()
    then return; end if;
    return query select rec.invite_id,rec.expires_at,prime_gym_private.signup_auth_identity(rec.invite_id,rec.username);
    return;
  end if;

  if (select count(*) from prime_gym_private.username_invites i
    where i.owner_id=p_owner_id and i.redeemed_at is null and i.expires_at>clock_timestamp())>=20
  then raise exception 'too many active invites' using errcode='22023'; end if;
  if exists(select 1 from prime_gym_private.username_accounts a where a.username=p_username) then return; end if;

  -- Preserve the selected username in the audit column and the exact bound Auth UUID.
  -- A terminal selected invite has no mapping, so release its unique reservation
  -- even when the old Auth identity exists; that identity stays quarantined.
  -- For legacy rows only, release when there is no observed Auth identity.
  update prime_gym_private.username_invites old_invite
  set username=null,lease_id=null,lease_expires_at=null
  where old_invite.username=p_username and old_invite.redeemed_at is null
    and old_invite.expires_at<=clock_timestamp()
    and (old_invite.lease_expires_at is null or old_invite.lease_expires_at<=clock_timestamp())
    and (old_invite.signup_operation_id is not null or not exists (select 1 from auth.users u
      where u.raw_app_meta_data->>'prime_invite_id'=old_invite.invite_id::text));
  insert into prime_gym_private.username_invites as i
    (token_hash,owner_id,signup_operation_id,signup_selected_username,username,expires_at)
  values (p_token_hash,p_owner_id,p_operation_id,p_username,p_username,clock_timestamp()+make_interval(secs=>p_ttl_seconds))
  returning i.* into rec;
  return query select rec.invite_id,rec.expires_at,null::uuid;
exception when unique_violation then return;
end;
$$;

create function public.prime_owner_bind_signup(p_token_hash text,p_owner_id uuid,p_operation_id uuid,p_username text,p_user_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype;
begin
  if not prime_gym_private.lock_invite_issuer(p_owner_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_user_id is null or p_operation_id is null or p_username is null then return false; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  if not found or rec.owner_id is distinct from p_owner_id or rec.signup_operation_id is distinct from p_operation_id
    or rec.signup_selected_username is distinct from p_username or rec.username is distinct from p_username
    or rec.redeemed_at is not null or rec.revoked_at is not null or rec.expires_at<=clock_timestamp()
    or (rec.signup_bound_user_id is not null and rec.signup_bound_user_id<>p_user_id)
    or prime_gym_private.signup_auth_identity(rec.invite_id,rec.username) is distinct from p_user_id
    or exists(select 1 from public.prime_gym_editors e where e.user_id=p_user_id)
  then return false; end if;
  update prime_gym_private.username_invites i set signup_bound_user_id=p_user_id where i.token_hash=p_token_hash;
  return true;
exception when unique_violation then return false;
end;
$$;

create function public.prime_invite_claim_signup(p_token_hash text,p_lease_id uuid)
returns table(invite_id uuid,user_id uuid,lease_expires_at timestamptz)
language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype; issuer uuid; stamp timestamptz;
begin
  if p_lease_id is null then return; end if;
  select i.owner_id into issuer from prime_gym_private.username_invites i where i.token_hash=p_token_hash;
  if not found or not prime_gym_private.lock_invite_issuer(issuer) then return; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  stamp:=clock_timestamp();
  if not found or rec.owner_id is distinct from issuer or rec.signup_operation_id is null
    or rec.signup_bound_user_id is null or rec.redeemed_at is not null or rec.revoked_at is not null
    or rec.expires_at<=stamp or (rec.lease_expires_at>stamp and rec.lease_id<>p_lease_id)
    or prime_gym_private.signup_auth_identity(rec.invite_id,rec.username) is distinct from rec.signup_bound_user_id
  then return; end if;
  return query update prime_gym_private.username_invites i
    set lease_id=p_lease_id,lease_expires_at=least(i.expires_at,stamp+interval '90 seconds')
    where i.token_hash=p_token_hash returning i.invite_id,i.signup_bound_user_id,i.lease_expires_at;
end;
$$;

create function public.prime_invite_activate_signup(p_token_hash text,p_lease_id uuid,p_user_id uuid)
returns timestamptz language plpgsql security definer set search_path=''
as $$
declare rec prime_gym_private.username_invites%rowtype; issuer uuid; stamp timestamptz; expiry timestamptz;
begin
  if p_lease_id is null or p_user_id is null then return null; end if;
  select i.owner_id into issuer from prime_gym_private.username_invites i where i.token_hash=p_token_hash;
  if not found or not prime_gym_private.lock_invite_issuer(issuer) then return null; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  if not found or rec.owner_id is distinct from issuer or rec.signup_operation_id is null
    or rec.signup_bound_user_id is distinct from p_user_id or rec.lease_id is distinct from p_lease_id
  then return null; end if;
  -- Same exact completed attempt returns the original deadline, never a new grant.
  if rec.redeemed_by is not null then
    if rec.redeemed_by=p_user_id then return rec.redeemed_at+interval '24 hours'; end if;
    return null;
  end if;
  if rec.revoked_at is not null
    or prime_gym_private.signup_auth_identity(rec.invite_id,rec.username) is distinct from p_user_id
  then return null; end if;
  stamp:=clock_timestamp();
  if rec.expires_at<=stamp or rec.lease_expires_at<=stamp then return null; end if;
  expiry:=stamp+interval '24 hours';
  insert into public.prime_gym_editors(user_id,expires_at)
    values(p_user_id,expiry) on conflict (user_id) do nothing;
  if not found then return null; end if;
  insert into prime_gym_private.username_accounts(username,user_id,invite_id)
    values(rec.username,p_user_id,rec.invite_id);
  insert into prime_gym_private.editor_nicknames(user_id,nickname) values(p_user_id,rec.username);
  update prime_gym_private.username_invites i set redeemed_by=p_user_id,redeemed_at=stamp where i.token_hash=p_token_hash;
  return expiry;
end;
$$;

-- Historical self-registration cannot issue new invites; already enrolled accounts are untouched.
create or replace function public.prime_owner_create_invite(p_token_hash text,p_owner_id uuid,p_ttl_seconds integer)
returns timestamptz language plpgsql security invoker set search_path=''
as $$
begin
  raise exception 'legacy invitation issuance disabled' using errcode='42501';
end;
$$;
revoke execute on function prime_gym_private.create_username_invite(text,uuid,integer)
  from public,anon,authenticated,service_role;
-- Defense in depth: no old claim/finalize route may complete an owner-selected invitation.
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
  if not found or rec.owner_id is distinct from issuer or not prime_gym_private.lock_invite_issuer(issuer) or rec.signup_operation_id is not null or rec.redeemed_at is not null or rec.expires_at<=clock_timestamp()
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
declare rec prime_gym_private.username_invites%rowtype; issuer uuid; activation_time timestamptz;
begin
  if p_lease_id is null or p_user_id is null then return false; end if;
  select i.owner_id into issuer from prime_gym_private.username_invites i where i.token_hash=p_token_hash;
  if not found or not prime_gym_private.lock_invite_issuer(issuer) then return false; end if;
  select i.* into rec from prime_gym_private.username_invites i where i.token_hash=p_token_hash for update;
  if not found or rec.owner_id is distinct from issuer then return false; end if;
  if rec.signup_operation_id is not null then return false; end if;
  if rec.redeemed_by is not null then return rec.redeemed_by=p_user_id and rec.lease_id=p_lease_id; end if;
  if not prime_gym_private.lock_invite_issuer(issuer) then return false; end if;
  if rec.username is null or rec.lease_id is distinct from p_lease_id
    or rec.expires_at<=clock_timestamp() or rec.lease_expires_at<=clock_timestamp()
    or not exists (select 1 from auth.users u where u.id=p_user_id and u.email_confirmed_at is not null
      and u.raw_app_meta_data->>'prime_invite_id'=rec.invite_id::text
      and u.raw_app_meta_data->>'prime_username'=rec.username)
  then return false; end if;
  activation_time:=clock_timestamp();
  if rec.expires_at<=activation_time or rec.lease_expires_at<=activation_time then return false; end if;
  -- Do not convert an existing editor grant; do not bind this invite.
  insert into public.prime_gym_editors(user_id,expires_at)
    values(p_user_id,activation_time+interval '24 hours') on conflict (user_id) do nothing;
  if not found then return false; end if;
  insert into prime_gym_private.username_accounts(username,user_id,invite_id)
    values (rec.username,p_user_id,rec.invite_id);
  update prime_gym_private.username_invites set redeemed_by=p_user_id,redeemed_at=activation_time
    where token_hash=p_token_hash;
  return true;
end;
$$;

-- Owner-facing account setup list. Keep the legacy list unchanged.
create function public.prime_owner_list_signups(p_owner_id uuid)
returns table(invite_id uuid,created_at timestamptz,expires_at timestamptz,status text,username text)
language plpgsql security definer set search_path=''
as $$
declare stamp timestamptz:=clock_timestamp();
begin
  if not prime_gym_private.lock_invite_issuer(p_owner_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  stamp:=clock_timestamp();
  return query select i.invite_id,i.created_at,i.expires_at,case
    when i.redeemed_at is not null then 'used'
    when i.revoked_at is not null then 'revoked'
    when i.expires_at<=stamp then 'expired'
    when i.lease_expires_at>stamp then 'pending'
    when i.signup_bound_user_id is null then 'provisioning'
    else 'active' end, i.signup_selected_username
  from prime_gym_private.username_invites i
  where i.owner_id=p_owner_id and i.signup_operation_id is not null
  order by i.created_at desc,i.invite_id desc limit 100;
end;
$$;
revoke all on function public.prime_owner_list_signups(uuid) from public,anon,authenticated,service_role;
grant execute on function public.prime_owner_list_signups(uuid) to service_role;

revoke all on function public.prime_owner_prepare_signup(text,uuid,uuid,text,integer),
  public.prime_owner_bind_signup(text,uuid,uuid,text,uuid),public.prime_invite_claim_signup(text,uuid),
  public.prime_invite_activate_signup(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.prime_owner_prepare_signup(text,uuid,uuid,text,integer),
  public.prime_owner_bind_signup(text,uuid,uuid,text,uuid),public.prime_invite_claim_signup(text,uuid),
  public.prime_invite_activate_signup(text,uuid,uuid) to service_role;
commit;

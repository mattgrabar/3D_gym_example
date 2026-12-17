-- Apply after prime-invite-owner-selected.sql at 4644877. No historical rows are changed.
-- Edge lowercases ASCII input; database admits lowercase canonical new logins only.
begin;
create or replace function public.prime_owner_prepare_signup(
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

  -- New operations only. The exact preexisting reservation path above may use
  -- a previously accepted lowercase login (digits, underscores, >20 letters).
  if p_username collate pg_catalog."C" !~ '^[a-z]{3,20}$'
    or octet_length(p_username)<>char_length(p_username) then
    raise exception 'Новый логин: от 3 до 20 латинских букв.' using errcode='22023';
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
commit;

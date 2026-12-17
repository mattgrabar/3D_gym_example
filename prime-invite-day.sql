-- Apply once after prime-invite-issuer.sql. Existing manual/owner grants remain permanent.
begin;
alter table public.prime_gym_editors add column expires_at timestamptz;
alter policy prime_editor_self on public.prime_gym_editors
using (user_id=(select auth.uid()) and (expires_at is null or expires_at>clock_timestamp()));
alter policy prime_draft_read on public.prime_gym_layouts
using (stage='draft' and exists (
  select 1 from public.prime_gym_editors e where e.user_id=(select auth.uid()) and (e.expires_at is null or e.expires_at>clock_timestamp())
));
alter policy prime_draft_write on public.prime_gym_layouts
using (stage='draft' and exists (
  select 1 from public.prime_gym_editors e where e.user_id=(select auth.uid()) and (e.expires_at is null or e.expires_at>clock_timestamp())
))
with check (stage='draft' and exists (
  select 1 from public.prime_gym_editors e where e.user_id=(select auth.uid()) and (e.expires_at is null or e.expires_at>clock_timestamp())
));
create or replace function prime_gym_private.assert_editor() returns void
language plpgsql security invoker set search_path=''
as $$
begin
  if not exists (
    select 1 from public.prime_gym_editors e where e.user_id=(select auth.uid()) and (e.expires_at is null or e.expires_at>clock_timestamp())
  ) then raise exception 'Недостаточно прав или срок доступа истёк.' using errcode='42501'; end if;
end;
$$;

create or replace function prime_gym_private.lock_invite_issuer(p_issuer uuid)
returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  perform 1 from prime_gym_private.invite_owners o
    where o.user_id=p_issuer for key share;
  if not found then return false; end if;
  perform 1 from public.prime_gym_editors e
    where e.user_id=p_issuer and e.expires_at is null for key share;
  return found;
end;
$$;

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
  if not found or rec.owner_id is distinct from issuer or not prime_gym_private.lock_invite_issuer(issuer) or rec.redeemed_at is not null or rec.expires_at<=clock_timestamp()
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

create or replace function public.prime_owner_list_invites(p_owner_id uuid)
returns table(invite_id uuid,created_at timestamptz,expires_at timestamptz,status text)
language plpgsql security definer set search_path=''
as $$
begin
  if not prime_gym_private.lock_invite_issuer(p_owner_id)
  then raise exception 'not authorized' using errcode='42501'; end if;
  return query select i.invite_id,i.created_at,i.expires_at,case
    when i.redeemed_at is not null then 'used'
    when i.revoked_at is not null then 'revoked'
    when i.expires_at<=clock_timestamp() then 'expired'
    when i.lease_expires_at>clock_timestamp() then 'pending'
    else 'active' end
  from prime_gym_private.username_invites i where i.owner_id=p_owner_id
  order by i.created_at desc,i.invite_id desc limit 100;
end;
$$;

create or replace function public.prime_owner_revoke_invite(p_owner_id uuid,p_invite_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $$
declare stamp timestamptz:=clock_timestamp();
begin
  if not prime_gym_private.lock_invite_issuer(p_owner_id)
  then raise exception 'not authorized' using errcode='42501'; end if;
  update prime_gym_private.username_invites i
    set revoked_at=stamp,expires_at=least(i.expires_at,stamp),lease_id=null,lease_expires_at=null
    where i.invite_id=p_invite_id and i.owner_id=p_owner_id and i.redeemed_at is null
      and i.revoked_at is null and i.expires_at>stamp
      and (i.lease_expires_at is null or i.lease_expires_at<=stamp);
  return found;
end;
$$;

create function prime_gym_private.editor_access() returns table(expires_at timestamptz,active boolean,server_time timestamptz)
language sql security definer set search_path=''
as $$
  with tick as materialized (select clock_timestamp() as now_at)
  select e.expires_at,e.expires_at is null or e.expires_at>tick.now_at,tick.now_at
  from public.prime_gym_editors e cross join tick where e.user_id=(select auth.uid());
$$;
create function public.prime_gym_editor_access() returns table(expires_at timestamptz,active boolean,server_time timestamptz)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.editor_access(); $$;
revoke all on function prime_gym_private.editor_access(),public.prime_gym_editor_access()
from public,anon,authenticated,service_role;
grant execute on function prime_gym_private.editor_access(),public.prime_gym_editor_access() to authenticated;

commit;

begin;
alter table prime_gym_private.username_invites
  add column if not exists created_at timestamptz not null default clock_timestamp(),
  add column if not exists revoked_at timestamptz;
create index if not exists prime_username_invites_owner_created
  on prime_gym_private.username_invites(owner_id,created_at desc);
create table if not exists prime_gym_private.invite_rate_windows (
  bucket text not null check (bucket ~ '^[0-9a-f]{64}$'),
  window_started bigint not null,
  window_seconds integer not null check (window_seconds between 30 and 3600),
  hits integer not null check (hits between 1 and 1000),
  primary key (bucket,window_started,window_seconds)
);
create index if not exists prime_invite_rate_window_cleanup on prime_gym_private.invite_rate_windows(window_started);
alter table prime_gym_private.invite_rate_windows enable row level security;
revoke all on prime_gym_private.invite_rate_windows from public,anon,authenticated,service_role;

create or replace function public.prime_owner_list_invites(p_owner_id uuid)
returns table(invite_id uuid,created_at timestamptz,expires_at timestamptz,status text)
language plpgsql security definer set search_path=''
as $$
begin
  if not exists (select 1 from prime_gym_private.invite_owners o
    join public.prime_gym_editors e using(user_id) where o.user_id=p_owner_id)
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
  if not exists (select 1 from prime_gym_private.invite_owners o
    join public.prime_gym_editors e using(user_id) where o.user_id=p_owner_id)
  then raise exception 'not authorized' using errcode='42501'; end if;
  update prime_gym_private.username_invites i
    set revoked_at=stamp,expires_at=least(i.expires_at,stamp),lease_id=null,lease_expires_at=null
    where i.invite_id=p_invite_id and i.owner_id=p_owner_id and i.redeemed_at is null
      and i.revoked_at is null and i.expires_at>stamp
      and (i.lease_expires_at is null or i.lease_expires_at<=stamp);
  return found;
end;
$$;
create or replace function public.prime_invite_rate_limit(p_bucket text,p_window_seconds integer,p_limit integer)
returns boolean language plpgsql security definer set search_path=''
as $$
declare current_second bigint:=floor(extract(epoch from clock_timestamp())); start_second bigint; accepted boolean;
begin
  if p_bucket is null or p_bucket !~ '^[0-9a-f]{64}$'
    or p_window_seconds is null or p_window_seconds not between 30 and 3600
    or p_limit is null or p_limit not between 1 and 1000 then return false; end if;
  start_second:=(current_second/p_window_seconds)*p_window_seconds;
  insert into prime_gym_private.invite_rate_windows as w(bucket,window_started,window_seconds,hits)
    values(p_bucket,start_second,p_window_seconds,1)
  on conflict (bucket,window_started,window_seconds) do update set hits=w.hits+1 where w.hits<p_limit;
  accepted:=found;
  with old_windows as (
    select w.bucket,w.window_started,w.window_seconds
    from prime_gym_private.invite_rate_windows w where w.window_started<current_second-86400
    order by w.window_started limit 24 for update skip locked
  )
  delete from prime_gym_private.invite_rate_windows w using old_windows r
    where w.bucket=r.bucket and w.window_started=r.window_started and w.window_seconds=r.window_seconds;
  return accepted;
end;
$$;
revoke all on function public.prime_owner_list_invites(uuid),
  public.prime_owner_revoke_invite(uuid,uuid),public.prime_invite_rate_limit(text,integer,integer)
  from public,anon,authenticated;
grant execute on function public.prime_owner_list_invites(uuid),
  public.prime_owner_revoke_invite(uuid,uuid),public.prime_invite_rate_limit(text,integer,integer)
  to service_role;
commit;

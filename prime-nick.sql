begin;

create table prime_gym_private.editor_nicknames (
  user_id uuid primary key references public.prime_gym_editors(user_id) on delete cascade,
  nickname text not null,
  constraint prime_gym_nickname_form check (
    char_length(nickname) between 2 and 32
    and nickname = regexp_replace(nickname,'^[[:space:]]+|[[:space:]]+$','','g')
    and nickname ~ '^[[:alnum:] _.-]+$'
    and nickname !~ U&'[\061C\200B-\200F\2028-\202E\2060-\206F\FEFF]'
    and nickname !~* '^[0-9a-f]{32}$'
  )
);
alter table prime_gym_private.editor_nicknames enable row level security;
revoke all on prime_gym_private.editor_nicknames from public, anon, authenticated;

alter table prime_gym_private.publication_history
  add column author_nickname text;

create function prime_gym_private.capture_author_nickname() returns trigger
language plpgsql security invoker set search_path=''
as $$
begin
  new.author_nickname := null;
  if new.kind in ('publish','restore') then
    select n.nickname into new.author_nickname
    from prime_gym_private.editor_nicknames n
    where n.user_id=(select auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function prime_gym_private.capture_author_nickname() from public, anon, authenticated;
create trigger prime_gym_capture_author_nickname
  before insert on prime_gym_private.publication_history
  for each row execute function prime_gym_private.capture_author_nickname();

create function prime_gym_private.get_nickname() returns text
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  return (select n.nickname from prime_gym_private.editor_nicknames n
          where n.user_id=(select auth.uid()));
end;
$$;
create function prime_gym_private.set_nickname(p_nickname text) returns text
language plpgsql security definer set search_path=''
as $$
declare normalized text;
begin
  perform prime_gym_private.assert_editor();
  normalized := regexp_replace(p_nickname,'^[[:space:]]+|[[:space:]]+$','','g');
  if normalized is null or char_length(normalized) not between 2 and 32
    or normalized !~ '^[[:alnum:] _.-]+$'
    or normalized ~ U&'[\061C\200B-\200F\2028-\202E\2060-\206F\FEFF]'
    or normalized ~* '^[0-9a-f]{32}$' then
    raise exception 'Введите ник от 2 до 32 символов без адреса почты и управляющих символов.' using errcode='22023';
  end if;
  insert into prime_gym_private.editor_nicknames(user_id,nickname)
  values ((select auth.uid()),normalized)
  on conflict (user_id) do update set nickname=excluded.nickname;
  return normalized;
end;
$$;
create function prime_gym_private.history_v2()
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint,author_nickname text)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  return query select h.id,h.name,h.created_at,h.kind,h.source_id,h.author_nickname
  from prime_gym_private.publication_history h order by h.id desc;
end;
$$;

create function public.prime_gym_get_nickname() returns text
language sql security invoker set search_path=''
as $$ select prime_gym_private.get_nickname(); $$;
create function public.prime_gym_set_nickname(p_nickname text) returns text
language sql security invoker set search_path=''
as $$ select prime_gym_private.set_nickname(p_nickname); $$;
create function public.prime_gym_history_v2()
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint,author_nickname text)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.history_v2(); $$;

revoke all on function prime_gym_private.get_nickname(),prime_gym_private.set_nickname(text),
  prime_gym_private.history_v2(),public.prime_gym_get_nickname(),
  public.prime_gym_set_nickname(text),public.prime_gym_history_v2()
from public,anon,authenticated;
grant execute on function prime_gym_private.get_nickname(),prime_gym_private.set_nickname(text),
  prime_gym_private.history_v2(),public.prime_gym_get_nickname(),
  public.prime_gym_set_nickname(text),public.prime_gym_history_v2()
to authenticated;

commit;

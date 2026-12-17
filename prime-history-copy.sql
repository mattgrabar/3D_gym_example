-- Apply after prime-history.sql and prime-nick.sql. No historical or draft rows are rewritten.
begin;

-- Keep the existing kind/source constraints and nickname trigger untouched.
alter table prime_gym_private.publication_history
  add column if not exists copied_from_id bigint
    references prime_gym_private.publication_history(id)
    check (copied_from_id is null or kind='publish');

-- Keep the existing RPC shape, distinguish copied publications by publish + source_id.
create or replace function prime_gym_private.history_v2()
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint,author_nickname text)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  return query select h.id,h.name,h.created_at,h.kind,
    coalesce(h.source_id,h.copied_from_id),h.author_nickname
  from prime_gym_private.publication_history h order by h.id desc;
end;
$$;

create or replace function prime_gym_private.load_revision_copy(p_id bigint)
returns table(id bigint,name text,layout jsonb,published_at timestamptz)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  return query
    select h.id,h.name,h.layout,l.updated_at
    from prime_gym_private.publication_history h
    cross join public.prime_gym_layouts l
    where h.id=p_id and l.stage='published';
  if not found then raise exception 'Версия не найдена.' using errcode='P0002'; end if;
end;
$$;

create or replace function prime_gym_private.publish_revision_copy(
  p_source_id bigint,p_expected_published_at timestamptz,p_name text,p_layout jsonb)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language plpgsql security definer set search_path=''
as $$
declare
  revision_name text;
  public_time timestamptz;
  written_at timestamptz;
  written_id bigint;
begin
  perform prime_gym_private.assert_editor();
  revision_name:=regexp_replace(p_name,'^[[:space:]]+|[[:space:]]+$','','g');
  if revision_name is null or char_length(revision_name) not between 1 and 100
    or revision_name ~ '[[:cntrl:]]'
    or revision_name ~ U&'[\061C\200B-\200F\2028-\202E\2060-\206F\FEFF]' then
    raise exception 'Введите название от 1 до 100 символов без управляющих символов.' using errcode='22023';
  end if;
  if not Coalesce(prime_gym_private.valid_layout(p_layout),false) then
    raise exception 'Некорректная расстановка.' using errcode='22023';
  end if;
  -- Same published row lock as history_write(): serialized with legacy publish,
  -- named publish, restore, and any competing publication of an edited copy.
  select l.updated_at into strict public_time
  from public.prime_gym_layouts l where l.stage='published' for update;
  if public_time is distinct from p_expected_published_at then
    raise exception 'Публикация изменилась. Обновите редактор.' using errcode='40001';
  end if;
  if not exists (select 1 from prime_gym_private.publication_history h where h.id=p_source_id) then
    raise exception 'Версия не найдена.' using errcode='P0002';
  end if;
  written_at:=greatest(clock_timestamp(),public_time+interval '1 microsecond');
  update public.prime_gym_layouts l set layout=p_layout,updated_at=written_at where l.stage='published';
  insert into prime_gym_private.publication_history as h(name,layout,created_at,kind,copied_from_id)
  values(revision_name,p_layout,written_at,'publish',p_source_id) returning h.id into written_id;
  return query select p_layout,written_at,written_id;
end;
$$;

create or replace function public.prime_gym_load_revision(p_id bigint)
returns table(id bigint,name text,layout jsonb,published_at timestamptz)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.load_revision_copy(p_id); $$;
create or replace function public.prime_gym_publish_revision_copy(
  p_source_id bigint,p_expected_published_at timestamptz,p_name text,p_layout jsonb)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.publish_revision_copy(p_source_id,p_expected_published_at,p_name,p_layout); $$;

revoke all on function prime_gym_private.load_revision_copy(bigint),
  prime_gym_private.publish_revision_copy(bigint,timestamptz,text,jsonb),
  public.prime_gym_load_revision(bigint),public.prime_gym_publish_revision_copy(bigint,timestamptz,text,jsonb)
from public,anon,authenticated;
grant execute on function prime_gym_private.load_revision_copy(bigint),
  prime_gym_private.publish_revision_copy(bigint,timestamptz,text,jsonb),
  public.prime_gym_load_revision(bigint),public.prime_gym_publish_revision_copy(bigint,timestamptz,text,jsonb)
to authenticated;

commit;

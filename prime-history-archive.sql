-- Apply after prime-history-copy.sql. Archived rows retain immutable snapshots and ancestry.
begin;
alter table prime_gym_private.publication_history add column if not exists archived_at timestamptz;
create index if not exists prime_gym_visible_history on prime_gym_private.publication_history(id desc)
  where archived_at is null;

create or replace function prime_gym_private.archive_revision(
  p_id bigint,p_expected_published_at timestamptz)
returns table(id bigint,archived_at timestamptz)
language plpgsql security definer set search_path=''
as $$
declare public_time timestamptz; public_layout jsonb; target_time timestamptz;
begin
  perform prime_gym_private.assert_editor();
  -- Serialize with normal publication, legacy publication, restore and edited copies.
  select l.updated_at,l.layout into strict public_time,public_layout
  from public.prime_gym_layouts l where l.stage='published' for update;
  if public_time is distinct from p_expected_published_at then
    raise exception 'Публикация изменилась. Обновите редактор.' using errcode='40001';
  end if;
  select h.created_at into target_time
  from prime_gym_private.publication_history h
  where h.id=p_id and h.archived_at is null for update;
  if not found then raise exception 'Версия не найдена или уже в архиве.' using errcode='P0002'; end if;
  if target_time=public_time then
    raise exception 'Нельзя переместить в архив текущую опубликованную версию.' using errcode='22023';
  end if;
  -- An unexpected missing active pointer is not authorization to archive possible live data.
  if public_layout is not null and not exists (
    select 1 from prime_gym_private.publication_history h
    where h.created_at=public_time and h.archived_at is null
  ) then raise exception 'Активная версия не определена. Обновите редактор.' using errcode='40001'; end if;
  return query update prime_gym_private.publication_history h
  set archived_at=clock_timestamp() where h.id=p_id and h.archived_at is null
  returning h.id,h.archived_at;
end;
$$;

create or replace function public.prime_gym_archive_revision(
  p_id bigint,p_expected_published_at timestamptz)
returns table(id bigint,archived_at timestamptz)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.archive_revision(p_id,p_expected_published_at); $$;
revoke all on function prime_gym_private.archive_revision(bigint,timestamptz),
  public.prime_gym_archive_revision(bigint,timestamptz) from public,anon,authenticated;
grant execute on function prime_gym_private.archive_revision(bigint,timestamptz),
  public.prime_gym_archive_revision(bigint,timestamptz) to authenticated;

create or replace function prime_gym_private.history()
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  return query select h.id,h.name,h.created_at,h.kind,h.source_id
  from prime_gym_private.publication_history h where h.archived_at is null order by h.id desc;
end;
$$;

create or replace function prime_gym_private.history_v2()
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint,author_nickname text)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  return query select h.id,h.name,h.created_at,h.kind,
    coalesce(h.source_id,h.copied_from_id),h.author_nickname
  from prime_gym_private.publication_history h where h.archived_at is null order by h.id desc;
end;
$$;

create or replace function prime_gym_private.restore_revision(p_id bigint,p_expected_published_at timestamptz)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language plpgsql security definer set search_path=''
as $$
declare public_time timestamptz;
begin
  perform prime_gym_private.assert_editor();
  -- Lock before checking source so legacy clients cannot restore a concurrently archived row.
  select l.updated_at into strict public_time
  from public.prime_gym_layouts l where l.stage='published' for update;
  if public_time is distinct from p_expected_published_at then
    raise exception 'Публикация изменилась. Обновите редактор.' using errcode='40001';
  end if;
  if not exists (
    select 1 from prime_gym_private.publication_history h where h.id=p_id and h.archived_at is null
  ) then
    raise exception 'Версия не найдена.' using errcode='P0002';
  end if;
  return query select * from prime_gym_private.history_write(null,null,p_expected_published_at,p_id,false);
end;
$$;

create or replace function prime_gym_private.rename_revision(p_id bigint,p_name text,p_expected_name text)
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  if p_name is null or char_length(regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g')) not between 1 and 100 then
    raise exception 'Введите название от 1 до 100 символов.' using errcode='22023';
  end if;
  return query update prime_gym_private.publication_history h
  set name=regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g')
  where h.id=p_id and h.archived_at is null and h.name = p_expected_name returning h.id,h.name,h.created_at,h.kind,h.source_id;
  if not found then raise exception 'Название изменилось. Обновите редактор.' using errcode='40001'; end if;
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
    where h.id=p_id and h.archived_at is null and l.stage='published';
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
  if not exists (select 1 from prime_gym_private.publication_history h where h.id=p_source_id and h.archived_at is null) then
    raise exception 'Версия не найдена.' using errcode='P0002';
  end if;
  written_at:=greatest(clock_timestamp(),public_time+interval '1 microsecond');
  update public.prime_gym_layouts l set layout=p_layout,updated_at=written_at where l.stage='published';
  insert into prime_gym_private.publication_history as h(name,layout,created_at,kind,copied_from_id)
  values(revision_name,p_layout,written_at,'publish',p_source_id) returning h.id into written_id;
  return query select p_layout,written_at,written_id;
end;
$$;

commit;

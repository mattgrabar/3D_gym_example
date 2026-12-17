begin;
create table if not exists prime_gym_private.publication_history (
  id bigint generated always as identity primary key,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  layout jsonb not null check (prime_gym_private.valid_layout(layout)),
  created_at timestamptz not null,
  kind text not null check (kind in ('baseline','publish','restore')),
  source_id bigint references prime_gym_private.publication_history(id),
  check ((kind = 'restore') = (source_id is not null))
);
alter table prime_gym_private.publication_history enable row level security;
revoke all on prime_gym_private.publication_history from public, anon, authenticated;

-- Serialize initial snapshot with any publication already in progress.
lock table public.prime_gym_layouts in share row exclusive mode;
insert into prime_gym_private.publication_history (name,layout,created_at,kind)
select 'Исходная публикация',l.layout,l.updated_at,'baseline'
from public.prime_gym_layouts l
where l.stage='published' and l.layout is not null
and not exists (select 1 from prime_gym_private.publication_history);

create or replace function prime_gym_private.touch_draft() returns trigger
language plpgsql security invoker set search_path=''
as $$
begin
  new.updated_at := greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');
  return new;
end;
$$;
revoke all on function prime_gym_private.touch_draft() from public,anon,authenticated;

create or replace function prime_gym_private.assert_editor() returns void
language plpgsql security invoker set search_path=''
as $$
begin
  if not exists (select 1 from public.prime_gym_editors e where e.user_id=(select auth.uid())) then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;
end;
$$;
revoke all on function prime_gym_private.assert_editor() from public,anon,authenticated;

create or replace function prime_gym_private.history_write(
  p_name text, p_expected_draft_at timestamptz,
  p_expected_published_at timestamptz, p_source_id bigint, p_legacy boolean)
returns table(layout jsonb, updated_at timestamptz, revision_id bigint)
language plpgsql security invoker set search_path=''
as $$
declare
  new_layout jsonb;
  draft_time timestamptz;
  public_time timestamptz;
  public_layout jsonb;
  written_at timestamptz;
  written_id bigint;
  revision_name text;
begin
  perform prime_gym_private.assert_editor();
  if p_source_id is null then
    select l.layout,l.updated_at into new_layout,draft_time
    from public.prime_gym_layouts l where l.stage='draft' for update;
    if not p_legacy and draft_time is distinct from p_expected_draft_at then
      raise exception 'Черновик изменился. Обновите редактор.' using errcode='40001';
    end if;
    if new_layout is null then
      if p_legacy then return; end if;
      raise exception 'Сначала сохраните черновик.' using errcode='22023';
    end if;
    revision_name := case when p_legacy then 'Публикация' else regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g') end;
  else
    select h.layout,left('Восстановление: ' || h.name,100) into new_layout,revision_name
    from prime_gym_private.publication_history h where h.id=p_source_id;
    if not found then
      raise exception 'Версия не найдена.' using errcode='P0002';
    end if;
  end if;
  if revision_name is null or char_length(revision_name) not between 1 and 100 then
    raise exception 'Введите название от 1 до 100 символов.' using errcode='22023';
  end if;

  select l.updated_at,l.layout into strict public_time,public_layout
  from public.prime_gym_layouts l where l.stage='published' for update;
  if not p_legacy and public_time is distinct from p_expected_published_at then
    raise exception 'Публикация изменилась. Обновите редактор.' using errcode='40001';
  end if;
  if p_legacy and new_layout = public_layout then
    return query select public_layout,public_time,null::bigint;
    return;
  end if;
  written_at := greatest(clock_timestamp(),public_time+interval '1 microsecond');
  update public.prime_gym_layouts l set layout=new_layout,updated_at=written_at where l.stage='published';
  insert into prime_gym_private.publication_history as h(name,layout,created_at,kind,source_id)
  values (revision_name,new_layout,written_at,case when p_source_id is null then 'publish' else 'restore' end,p_source_id)
  returning h.id into written_id;
  return query select new_layout,written_at,written_id;
end;
$$;
revoke all on function prime_gym_private.history_write(text,timestamptz,timestamptz,bigint,boolean) from public,anon,authenticated;

-- The existing public legacy wrapper continues calling this existing private function.
create or replace function prime_gym_private.publish_saved_draft()
returns table(layout jsonb,updated_at timestamptz)
language sql security definer set search_path=''
as $$
  select w.layout,w.updated_at
  from prime_gym_private.history_write(null,null,null,null,true) w;
$$;
revoke all on function prime_gym_private.publish_saved_draft() from public,anon,authenticated;
grant execute on function prime_gym_private.publish_saved_draft() to authenticated;

create or replace function prime_gym_private.publish_named(p_name text,p_expected_draft_at timestamptz,p_expected_published_at timestamptz)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language sql security definer set search_path=''
as $$
  select * from prime_gym_private.history_write(p_name,p_expected_draft_at,p_expected_published_at,null,false);
$$;
create or replace function prime_gym_private.restore_revision(p_id bigint,p_expected_published_at timestamptz)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  if p_id is null then
    raise exception 'Версия не найдена.' using errcode='P0002';
  end if;
  return query select * from prime_gym_private.history_write(null,null,p_expected_published_at,p_id,false);
end;
$$;

create or replace function prime_gym_private.history()
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint)
language plpgsql security definer set search_path=''
as $$
begin
  perform prime_gym_private.assert_editor();
  return query select h.id,h.name,h.created_at,h.kind,h.source_id
  from prime_gym_private.publication_history h order by h.id desc;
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
  where h.id=p_id and h.name = p_expected_name returning h.id,h.name,h.created_at,h.kind,h.source_id;
  if not found then raise exception 'Название изменилось. Обновите редактор.' using errcode='40001'; end if;
end;
$$;

create or replace function public.prime_gym_publish_named(p_name text,p_expected_draft_at timestamptz,p_expected_published_at timestamptz)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.publish_named(p_name,p_expected_draft_at,p_expected_published_at); $$;
create or replace function public.prime_gym_restore_revision(p_id bigint,p_expected_published_at timestamptz)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.restore_revision(p_id,p_expected_published_at); $$;
create or replace function public.prime_gym_history()
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.history(); $$;
create or replace function public.prime_gym_rename_revision(p_id bigint,p_name text,p_expected_name text)
returns table(id bigint,name text,created_at timestamptz,kind text,source_id bigint)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.rename_revision(p_id,p_name,p_expected_name); $$;

revoke all on function prime_gym_private.publish_named(text,timestamptz,timestamptz),
  prime_gym_private.restore_revision(bigint,timestamptz), prime_gym_private.history(),
  prime_gym_private.rename_revision(bigint,text,text),
  public.prime_gym_publish_named(text,timestamptz,timestamptz),
  public.prime_gym_restore_revision(bigint,timestamptz), public.prime_gym_history(),
  public.prime_gym_rename_revision(bigint,text,text)
from public,anon,authenticated;
grant execute on function prime_gym_private.publish_named(text,timestamptz,timestamptz),
  prime_gym_private.restore_revision(bigint,timestamptz), prime_gym_private.history(),
  prime_gym_private.rename_revision(bigint,text,text),
  public.prime_gym_publish_named(text,timestamptz,timestamptz),
  public.prime_gym_restore_revision(bigint,timestamptz), public.prime_gym_history(),
  public.prime_gym_rename_revision(bigint,text,text)
to authenticated;
commit;

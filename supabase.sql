begin;
create schema if not exists orbita_gym_private;
revoke all on schema orbita_gym_private from public, anon, authenticated;
grant usage on schema orbita_gym_private to authenticated;
create table if not exists public.orbita_gym_editors (
  user_id uuid primary key references auth.users(id)
);
create or replace function public.orbita_gym_valid_layout(candidate jsonb)
returns boolean language sql immutable security invoker set search_path = ''
as $$
  select case when pg_catalog.jsonb_typeof(candidate) is distinct from 'object' then false
    when pg_catalog.octet_length(candidate::text) > 16000 then false
    else not exists (
      select 1 from pg_catalog.jsonb_each(candidate) as item(id, pose)
      where id !~ '^[A-Za-z0-9_-]{1,60}$'
      or case when pg_catalog.jsonb_typeof(pose) is distinct from 'object' then true
              when (pose - 'x' - 'z' - 'rotation') <> '{}'::jsonb then true
              when pg_catalog.jsonb_typeof(pose->'x') is distinct from 'number'
                or pg_catalog.jsonb_typeof(pose->'z') is distinct from 'number'
                or pg_catalog.jsonb_typeof(pose->'rotation') is distinct from 'number' then true
              else abs((pose->>'x')::numeric) > 200
                or abs((pose->>'z')::numeric) > 200
                or abs((pose->>'rotation')::numeric) > 360 end
    ) end;
$$;
create table if not exists public.orbita_gym_layouts (
  stage text primary key check (stage in ('draft','published')),
  layout jsonb check (layout is null or public.orbita_gym_valid_layout(layout)),
  updated_at timestamptz not null default now()
);
insert into public.orbita_gym_layouts(stage) values ('draft'),('published')
on conflict (stage) do nothing;
alter table public.orbita_gym_editors enable row level security;
alter table public.orbita_gym_layouts enable row level security;
revoke all on public.orbita_gym_editors, public.orbita_gym_layouts from public, anon, authenticated;
grant select on public.orbita_gym_editors to authenticated;
grant select on public.orbita_gym_layouts to anon, authenticated;
grant update (layout, updated_at) on public.orbita_gym_layouts to authenticated;

create policy editor_self on public.orbita_gym_editors for select to authenticated
using (user_id = (select auth.uid()));
create policy published_read on public.orbita_gym_layouts for select to anon, authenticated
using (stage = 'published');
create policy draft_read on public.orbita_gym_layouts for select to authenticated
using (stage = 'draft' and exists (select 1 from public.orbita_gym_editors where user_id = (select auth.uid())));
create policy editor_write on public.orbita_gym_layouts for update to authenticated
using (stage = 'draft' and exists (select 1 from public.orbita_gym_editors where user_id = (select auth.uid())))
with check (stage = 'draft' and exists (select 1 from public.orbita_gym_editors where user_id = (select auth.uid())));

create or replace function orbita_gym_private.publish_saved_draft()
returns table(layout jsonb, updated_at timestamptz)
language sql security definer set search_path = ''
as $$
  update public.orbita_gym_layouts as published
  set layout = draft.layout, updated_at = now()
  from public.orbita_gym_layouts as draft
  where published.stage = 'published' and draft.stage = 'draft' and draft.layout is not null
    and exists (select 1 from public.orbita_gym_editors where user_id = (select auth.uid()))
  returning published.layout, published.updated_at;
$$;
revoke all on function orbita_gym_private.publish_saved_draft() from public, anon, authenticated;
grant execute on function orbita_gym_private.publish_saved_draft() to authenticated;
create or replace function public.orbita_gym_publish()
returns table(layout jsonb, updated_at timestamptz)
language sql security invoker set search_path = ''
as $$
  select * from orbita_gym_private.publish_saved_draft();
$$;
revoke all on function public.orbita_gym_valid_layout(jsonb) from public, anon, authenticated;
grant execute on function public.orbita_gym_valid_layout(jsonb) to authenticated;
revoke all on function public.orbita_gym_publish() from public, anon, authenticated;
grant execute on function public.orbita_gym_publish() to authenticated;
commit;

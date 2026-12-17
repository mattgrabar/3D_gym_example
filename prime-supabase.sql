begin;
create schema prime_gym_private;
revoke all on schema prime_gym_private from public, anon, authenticated;
grant usage on schema prime_gym_private to authenticated;

create table public.prime_gym_editors (
  user_id uuid primary key references auth.users(id)
);
create function prime_gym_private.valid_layout(candidate jsonb)
returns boolean language sql immutable security invoker set search_path = ''
as $$
with keys(ids) as (
  values (array[
    '45 degree leg press', 'Adjustable dumbbell bench 01',
    'Adjustable dumbbell bench 02', 'Adjustable dumbbell bench 03',
    'Dual pulley cable crossover', 'Lat pulldown',
    'Long dumbbell rack along mirror', 'Medicine ball storage 1',
    'Medicine ball storage 2', 'Power squat rack 01',
    'Power squat rack 02', 'Rear dumbbell rack', 'Seated chest press',
    'Treadmill 01', 'Treadmill 02', 'Treadmill 03', 'Treadmill 04'
  ])
)
select case
  when jsonb_typeof(candidate) is distinct from 'object' then false
  when octet_length(candidate::text) > 16000 then false
  when not (candidate ?& ids) then false
  else not exists (
    select 1 from jsonb_each(candidate) as item(id, pose)
    where not (id = any(ids))
       or case
        when jsonb_typeof(pose) is distinct from 'object' then true
        when (pose - 'x' - 'z' - 'rotation') <> '{}'::jsonb then true
        when jsonb_typeof(pose->'x') is distinct from 'number'
          or jsonb_typeof(pose->'z') is distinct from 'number'
          or jsonb_typeof(pose->'rotation') is distinct from 'number' then true
        else abs((pose->>'x')::numeric) > 200
          or abs((pose->>'z')::numeric) > 200
          or abs((pose->>'rotation')::numeric) > 360 end
  ) end from keys;
$$;
revoke all on function prime_gym_private.valid_layout(jsonb) from public, anon, authenticated;
grant execute on function prime_gym_private.valid_layout(jsonb) to authenticated;

create table public.prime_gym_layouts (
  stage text primary key check (stage in ('draft','published')),
  layout jsonb check (layout is null or prime_gym_private.valid_layout(layout)),
  updated_at timestamptz not null default now()
);
insert into public.prime_gym_layouts(stage) values ('draft'),('published');
alter table public.prime_gym_editors enable row level security;
alter table public.prime_gym_layouts enable row level security;
revoke all on public.prime_gym_editors, public.prime_gym_layouts from public, anon, authenticated;
grant select on public.prime_gym_editors to authenticated;
grant select on public.prime_gym_layouts to anon, authenticated;
grant update (layout) on public.prime_gym_layouts to authenticated;

create function prime_gym_private.touch_draft()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;
revoke all on function prime_gym_private.touch_draft() from public, anon, authenticated;
create trigger prime_gym_touch_draft before update of layout on public.prime_gym_layouts
for each row when (new.stage = 'draft') execute function prime_gym_private.touch_draft();

create policy prime_editor_self on public.prime_gym_editors for select to authenticated
using (user_id = (select auth.uid()));
create policy prime_published_read on public.prime_gym_layouts for select to anon, authenticated
using (stage = 'published');
create policy prime_draft_read on public.prime_gym_layouts for select to authenticated
using (stage = 'draft' and exists (
  select 1 from public.prime_gym_editors where user_id = (select auth.uid())
));
create policy prime_draft_write on public.prime_gym_layouts for update to authenticated
using (stage = 'draft' and exists (
  select 1 from public.prime_gym_editors where user_id = (select auth.uid())
))
with check (stage = 'draft' and exists (
  select 1 from public.prime_gym_editors where user_id = (select auth.uid())
));

create function prime_gym_private.publish_saved_draft()
returns table(layout jsonb, updated_at timestamptz)
language sql security definer set search_path = ''
as $$
  update public.prime_gym_layouts as published
  set layout = draft.layout, updated_at = pg_catalog.clock_timestamp()
  from public.prime_gym_layouts as draft
  where published.stage = 'published' and draft.stage = 'draft' and draft.layout is not null
    and exists (select 1 from public.prime_gym_editors where user_id = (select auth.uid()))
  returning published.layout, published.updated_at;
$$;
revoke all on function prime_gym_private.publish_saved_draft() from public, anon, authenticated;
grant execute on function prime_gym_private.publish_saved_draft() to authenticated;
create function public.prime_gym_publish()
returns table(layout jsonb, updated_at timestamptz)
language sql security invoker set search_path = ''
as $$
  select * from prime_gym_private.publish_saved_draft();
$$;
revoke all on function public.prime_gym_publish() from public, anon, authenticated;
grant execute on function public.prime_gym_publish() to authenticated;
commit;

-- Apply once after prime-history-archive.sql; no layout or history writes on installation.
-- The JSON below is generated from {id, web:{x,z,rotation}} for each entry in
-- assets/equipment.json, 3D_gym_example at b58a64d, blob f7a8ba78e15937d9c58c30dd1b9c6ba8da3f44b2.
begin;
create function prime_gym_private.factory_layout() returns jsonb
language sql immutable security invoker set search_path=''
as $$
  select $factory$
{
  "45 degree leg press": {
    "x": 0,
    "z": -1.1299999952316284,
    "rotation": -0.48869219422340393
  },
  "Adjustable dumbbell bench 01": {
    "x": 3.390000104904175,
    "z": 2.700000047683716,
    "rotation": 1.5707963705062866
  },
  "Adjustable dumbbell bench 02": {
    "x": 3.390000104904175,
    "z": -0.8500000238418579,
    "rotation": 1.5707963705062866
  },
  "Adjustable dumbbell bench 03": {
    "x": 3.390000104904175,
    "z": -4.349999904632568,
    "rotation": 1.5707963705062866
  },
  "Dual pulley cable crossover": {
    "x": 0,
    "z": -5.050000190734863,
    "rotation": 0
  },
  "Lat pulldown": {
    "x": 0,
    "z": 2.819999933242798,
    "rotation": 0
  },
  "Long dumbbell rack along mirror": {
    "x": 5.210000038146973,
    "z": -1.7799999713897705,
    "rotation": 1.5707963705062866
  },
  "Medicine ball storage 1": {
    "x": -5.130000114440918,
    "z": -8.949999809265137,
    "rotation": 0
  },
  "Medicine ball storage 2": {
    "x": 5.130000114440918,
    "z": -8.949999809265137,
    "rotation": 0
  },
  "Power squat rack 01": {
    "x": -2.6500000953674316,
    "z": -8.229999542236328,
    "rotation": 0
  },
  "Power squat rack 02": {
    "x": 2.6500000953674316,
    "z": -8.229999542236328,
    "rotation": 0
  },
  "Rear dumbbell rack": {
    "x": 0,
    "z": -9.170000076293945,
    "rotation": 0
  },
  "Seated chest press": {
    "x": 0,
    "z": 6.349999904632568,
    "rotation": 0
  },
  "Treadmill 01": {
    "x": -4.480000019073486,
    "z": 6.449999809265137,
    "rotation": 1.5707963705062866
  },
  "Treadmill 02": {
    "x": -4.480000019073486,
    "z": 3.7899999618530273,
    "rotation": 1.5707963705062866
  },
  "Treadmill 03": {
    "x": -4.480000019073486,
    "z": 1.1299999952316284,
    "rotation": 1.5707963705062866
  },
  "Treadmill 04": {
    "x": -4.480000019073486,
    "z": -1.5299999713897705,
    "rotation": 1.5707963705062866
  }
}
$factory$::jsonb;
$$;
revoke all on function prime_gym_private.factory_layout() from public,anon,authenticated,service_role;

create function prime_gym_private.reset_factory(p_expected_published_at timestamptz)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language plpgsql security definer set search_path=''
as $$
declare
  current_time_at timestamptz;
  current_layout jsonb;
  initial_layout jsonb;
  written_at timestamptz;
  written_id bigint;
begin
  perform prime_gym_private.assert_editor();
  select p.updated_at,p.layout into strict current_time_at,current_layout
  from public.prime_gym_layouts p where p.stage='published' for update;
  if current_time_at is distinct from p_expected_published_at then
    raise exception 'Публикация изменилась. Обновите редактор.' using errcode='40001';
  end if;
  -- Authorize again after a wait for a competing write (including timed editors).
  perform prime_gym_private.assert_editor();
  initial_layout:=prime_gym_private.factory_layout();
  if not coalesce(prime_gym_private.valid_layout(initial_layout),false) then
    raise exception 'Исходная расстановка не прошла проверку.' using errcode='22023';
  end if;
  if current_layout=initial_layout then
    return query select initial_layout,current_time_at,null::bigint;
    return;
  end if;
  written_at:=greatest(clock_timestamp(),current_time_at+interval '1 microsecond');
  update public.prime_gym_layouts p
  set layout=initial_layout,updated_at=written_at where p.stage='published';
  -- A reset is a normal new publication, not restoration of a historical snapshot.
  -- Existing nickname trigger captures the editor. Draft and historical rows untouched.
  insert into prime_gym_private.publication_history as h(name,layout,created_at,kind)
  values ('Исходная расстановка',initial_layout,written_at,'publish') returning h.id into written_id;
  return query select initial_layout,written_at,written_id;
end;
$$;
create function public.prime_gym_reset_factory(p_expected_published_at timestamptz)
returns table(layout jsonb,updated_at timestamptz,revision_id bigint)
language sql security invoker set search_path=''
as $$ select * from prime_gym_private.reset_factory(p_expected_published_at); $$;
revoke all on function prime_gym_private.reset_factory(timestamptz),public.prime_gym_reset_factory(timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function prime_gym_private.reset_factory(timestamptz),public.prime_gym_reset_factory(timestamptz)
  to authenticated;
commit;

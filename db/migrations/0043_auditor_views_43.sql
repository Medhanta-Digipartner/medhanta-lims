-- Release 1.28.43 (9 Dec 2026), auditor views round 3. As 0038 to 0042: computed from the insert-only records when read,
-- nothing stored and nothing new typed; a view is never changed in place (columns only ever added at the end).
-- em_sample_v1: one row per environmental monitoring or water sample (purpose 'monitoring'), the sampling detail em_v1 does
--   not give: the point's critical flag, the state, the shift, the person sampled (glove print, personnel), the batch, the
--   quantity taken, when isolates are identified, who took it (with the platform employee id), when and in what
--   condition the lab received it, the reason when it was taken again, and the room-check warning of a per-batch sample.
--   em_id is em_v1's, to join the result. Exposure start and end of a plate are not recorded (only the sampling time).
-- utility_point_v1: one row per utility sampling point of each monitoring plan version (today the water systems purified
--   water and water for injections): its system, code, name, critical flag, the tests sampled there with their
--   frequency, the tests the system's pharmacopoeial specification needs (LIMS-37) and any not sampled. Clean steam and
--   process gases (compressed air, nitrogen) are not utility kinds in LIMS: no rows for them.
-- cleanroom_zone_v1: one row per room and zone grade of each monitoring plan version: the room's grade (as read from master
--   data when the plan was saved), the zone grade (a grade A zone in a grade B room is a point graded A), its points, the
--   critical points, the sampling kinds and states. The zone type (LAF, RABS, isolator) is not recorded; the point's name
--   says where it is.

do $$
declare
  base text := current_schema();
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, base), true);
end $$;

create view em_sample_v1 with (security_barrier) as
select md5('lims:em:' || s.id)::uuid as em_id, s.sample_no as sample_number,
  s.monitoring->>'planNumber' as plan_number, (s.monitoring->>'planVersionNo')::int as plan_version,
  s.monitoring->>'pointCode' as point_code, s.monitoring->>'pointName' as point_name, upper(s.item->>'of') as point_kind,
  case when s.item->>'of' = 'room' then s.item->>'code' end as room_code,
  case when s.item->>'of' = 'room' then s.item->>'itemId' end as room_master_id,
  case when s.item->>'of' = 'water' then s.item->>'code' end as water_system,
  s.monitoring->>'grade' as room_grade,
  case when s.item->>'of' = 'room' then coalesce(s.monitoring->>'pointGrade', s.monitoring->>'grade') end as point_grade,
  coalesce((s.monitoring->>'critical')::boolean, false) as critical,
  s.monitoring->>'kind' as sampling_kind, s.monitoring->>'state' as state, s.monitoring->>'frequency' as frequency,
  (s.monitoring->>'shift')::int as shift, nullif(s.monitoring->>'person', '') as person_sampled,
  nullif(s.monitoring->>'batch', '') as batch_number, s.quantity, s.containers, s.monitoring->>'identify' as identify,
  (s.monitoring->>'takenOn')::date as taken_on, s.registered_at as sampled_at,
  u.full_name as sampled_by, u.employee_id as sampled_by_employee_id,
  rc.at as received_at, rcu.full_name as received_by, rc.payload->>'condition' as received_condition,
  (select substr(n.payload->>'text', 14) from sample_events n where n.sample_id = s.id and n.kind = 'note'
     and n.payload->>'text' like 'Taken again: %' order by n.id limit 1) as taken_again_reason,
  (select substr(n.payload->>'text', 37) from sample_events n where n.sample_id = s.id and n.kind = 'note'
     and n.payload->>'text' like 'Room not checked against the batch: %' order by n.id limit 1) as room_check_warning,
  s.source->>'from' as source, now() as read_at, greatest(s.registered_at, rc.at) as data_as_of
from samples s
join users u on u.id = s.registered_by
left join lateral (select e.at, e.payload, e.person_id from sample_events e where e.sample_id = s.id and e.kind = 'received' order by e.id limit 1) rc on true
left join users rcu on rcu.id = rc.person_id
where s.purpose = 'monitoring';

create view utility_point_v1 with (security_barrier) as
select md5('lims:utility_point:' || v.id || ':' || (p->>'key'))::uuid as utility_point_id,
  v.doc->'header'->>'number' as plan_number, v.version_no as plan_version, upper(v.state) as plan_state,
  'water' as utility_type, p->>'system' as system_code,
  case p->>'system' when 'PW' then 'Purified water' when 'WFI' then 'Water for injections' end as system_name,
  p->>'key' as point_key, p->>'code' as point_code, p->>'name' as point_name, coalesce((p->>'critical')::boolean, false) as critical,
  array(select sm->>'kind' || ': ' || (sm->>'frequency') from jsonb_array_elements(coalesce(p->'samplings', '[]'::jsonb)) sm) as samplings,
  case p->>'system' when 'PW' then array['TOC', 'conductivity', 'micro'] when 'WFI' then array['TOC', 'conductivity', 'micro', 'endotoxin'] end as tests_required,
  array(select k from unnest(case p->>'system' when 'PW' then array['TOC', 'conductivity', 'micro'] when 'WFI' then array['TOC', 'conductivity', 'micro', 'endotoxin'] end) k
    where not exists (select 1 from jsonb_array_elements(coalesce(p->'samplings', '[]'::jsonb)) sm where sm->>'kind' = k)) as tests_not_sampled,
  array(select distinct sm->'spec'->>'number' from jsonb_array_elements(coalesce(p->'samplings', '[]'::jsonb)) sm where sm->'spec'->>'number' is not null) as spec_numbers,
  ef.at as effective_at, rt.at as retired_at,
  now() as read_at, greatest(v.created_at, ef.at, rt.at) as data_as_of
from master_versions v
cross join lateral jsonb_array_elements(coalesce(v.doc->'points', '[]'::jsonb)) p
left join master_events ef on ef.version_id = v.id and ef.kind = 'effective'
left join master_events rt on rt.version_id = v.id and rt.kind = 'retired'
where v.kind = 'monitoring' and p->>'of' = 'water';

create view cleanroom_zone_v1 with (security_barrier) as
select md5('lims:cleanroom_zone:' || v.id || ':' || z.room_master_id || ':' || coalesce(z.zone_grade, ''))::uuid as zone_id,
  v.doc->'header'->>'number' as plan_number, v.version_no as plan_version, upper(v.state) as plan_state,
  z.room_master_id, z.room_code, z.room_name, z.room_grade, z.zone_grade, z.zone_grade is distinct from z.room_grade as cleaner_than_room,
  z.points, z.point_codes, z.critical_points, z.sampling_kinds, z.states,
  ef.at as effective_at, rt.at as retired_at,
  now() as read_at, greatest(v.created_at, ef.at, rt.at) as data_as_of
from master_versions v
cross join lateral (
  select p->'room'->>'itemId' as room_master_id, min(p->'room'->>'code') as room_code, min(p->'room'->>'name') as room_name,
    min(p->'room'->>'grade') as room_grade, coalesce(p->>'grade', p->'room'->>'grade') as zone_grade,
    count(*)::int as points, array_agg(p->>'code' order by p->>'code') as point_codes,
    count(*) filter (where coalesce((p->>'critical')::boolean, false))::int as critical_points,
    array(select distinct sm->>'kind' from jsonb_array_elements(jsonb_agg(p->'samplings')) a cross join lateral jsonb_array_elements(a) sm order by 1) as sampling_kinds,
    array(select distinct sm->>'state' from jsonb_array_elements(jsonb_agg(p->'samplings')) a cross join lateral jsonb_array_elements(a) sm where sm->>'state' is not null order by 1) as states
  from jsonb_array_elements(coalesce(v.doc->'points', '[]'::jsonb)) p
  where p->>'of' = 'room'
  group by p->'room'->>'itemId', coalesce(p->>'grade', p->'room'->>'grade')) z
left join master_events ef on ef.version_id = v.id and ef.kind = 'effective'
left join master_events rt on rt.version_id = v.id and rt.kind = 'retired'
where v.kind = 'monitoring';

reset search_path;

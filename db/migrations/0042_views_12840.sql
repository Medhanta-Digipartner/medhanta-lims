-- Release 1.28.40 (8 Dec 2026). As 0038 to 0041: computed from the insert-only records when read, columns only ever added
-- at the end.
-- em_v1: value, level and limit came only from QC's decision, so a result waiting for its decision (an OOS still open)
--   showed no value and no level. Before the decision they come from the latest reviewed analysis (decision stays null).
--   The level is judged by the point's own grade (grade A: any colony). New at the end: point_grade, limit_set.
-- em_plan_v1: point_grade (the point's own grade, else the room's; the adverse-trend default follows it) and limit_set.
-- result_v1: containers_tested at its end.
-- New: stability_ongoing_answer_v1 (auditor round 4 item 1): QA's answer per year, product and pack on the on-going
--   stability programme (why no study was started that year, LIMS-27).

do $$
declare
  base text := current_schema();
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, base), true);
end $$;

create or replace view em_v1 with (security_barrier) as
select md5('lims:em:' || s.id)::uuid as em_id, s.sample_no as sample_number,
  s.monitoring->>'planNumber' as plan_number, (s.monitoring->>'planVersionNo')::int as plan_version,
  s.monitoring->>'pointCode' as point_code, s.monitoring->>'pointName' as point_name, upper(s.item->>'of') as point_kind,
  case when s.item->>'of' = 'room' then s.item->>'code' end as room_code, s.monitoring->>'grade' as room_grade,
  case when s.item->>'of' = 'water' then s.item->>'code' end as water_system,
  s.monitoring->>'kind' as sampling_kind, s.monitoring->>'state' as state, s.monitoring->>'frequency' as frequency,
  (s.monitoring->>'takenOn')::date as taken_on,
  s.monitoring->>'testKey' as test_key, nullif(r->>'value', '')::numeric as value, r->>'unit' as unit, r->>'shown' as shown,
  coalesce(r->>'limit', pl.limit_text) as limit_text, s.monitoring->'limit'->>'alertHigh' as alert_limit, s.monitoring->'limit'->>'high' as action_limit,
  case when r is null then null
    when coalesce(s.monitoring->>'pointGrade', s.monitoring->>'grade') = 'A' and s.monitoring->>'kind' in ('settle plate', 'contact plate', 'active air', 'glove print', 'personnel', 'micro')
      and nullif(r->>'value', '')::numeric > 0 then 'ACTION'
    when (r->>'pass')::boolean is false then 'ACTION'
    when s.monitoring->'limit'->>'alertHigh' ~ '^\d+(\.\d+)?$' and nullif(r->>'value', '')::numeric > (s.monitoring->'limit'->>'alertHigh')::numeric then 'ALERT'
    else 'NONE' end as level,
  case when x.id is null then 'NONE' when x.closed then 'CLOSED' else 'OPEN' end as excursion_status, x.deviation as deviation_number,
  upper(d.kind) as decision, now() as read_at, greatest(s.registered_at, d.at, x.at, rf.at) as data_as_of,
  s.registered_at as sampled_at, nullif(s.monitoring->>'batch', '') as batch_number,
  -- Added at the end (auditor round 2): the room's master-data id (null for water), the excursion (em_excursion_v1) and
  -- when QA closed it.
  case when s.item->>'of' = 'room' then s.item->>'itemId' end as room_master_id,
  case when x.id is not null then md5('lims:em_excursion:' || x.id)::uuid end as excursion_id, x.closed_at as excursion_closed_at,
  -- Added at the end (1.28.40): the point's own grade (as the plan said when the sample was taken; the room's grade for
  -- samples taken before point grades or with none), and the limit set applied: the specification and its test whose
  -- alert and action limits the sample was judged by ("SPEC-EM-B v1: Settle plate (4 h)").
  case when s.item->>'of' = 'room' then coalesce(s.monitoring->>'pointGrade', s.monitoring->>'grade') end as point_grade,
  sv.doc->'header'->>'number' || ' v' || sv.version_no || ': ' || coalesce(st.t->>'name', s.monitoring->>'testKey') as limit_set
from samples s
left join master_versions sv on sv.id = s.spec_version_id
left join lateral (select t from jsonb_array_elements(sv.doc->'tests') t where t->>'key' = s.monitoring->>'testKey' limit 1) st(t) on true
left join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
left join lateral (select j from jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) j where j->>'key' = s.monitoring->>'testKey' limit 1) rd(dr) on true
-- Before QC's decision (e.g. while an OOS is open): the result of the latest reviewed analysis of the sample (not
-- stopped or invalidated), as its worksheet computed it: the latest step event holding the named result of the step the
-- specification test names ("<stage key>/<step key>/<result name>").
left join lateral (
  select jsonb_build_object('key', s.monitoring->>'testKey', 'value', res->>'value', 'unit', res->>'unit', 'shown', res->>'shown',
    'pass', res->'check'->'pass', 'analysisNo', a.analysis_no) as fr, rv.at
  from analyses a
  join analysis_events rv on rv.analysis_id = a.id and rv.kind = 'reviewed'
  join master_versions mv on mv.id = a.master_version_id
  cross join lateral (select split_part(st.t->>'result', '/', 1) as sk, split_part(st.t->>'result', '/', 2) as tk, split_part(st.t->>'result', '/', 3) as rname) p
  cross join lateral (select (g.n - 1)::int as si, (h.n - 1)::int as pi from jsonb_array_elements(mv.doc->'stages') with ordinality g(v, n)
    cross join lateral jsonb_array_elements(g.v->'steps') with ordinality h(v, n) where g.v->>'key' = p.sk and h.v->>'key' = p.tk limit 1) ix
  cross join lateral (select e.payload->'results'->p.rname as res from step_events e where e.analysis_id = a.id and e.stage = ix.si and e.step = ix.pi
    and jsonb_typeof(e.payload->'results') = 'object' and e.payload->'results' ? p.rname order by e.id desc limit 1) ev
  where d.id is null and a.sample_id = s.id and (ev.res->>'ok')::boolean is not false
    and not exists (select 1 from analysis_events z where z.analysis_id = a.id and z.kind in ('stopped', 'invalidated'))
  order by a.id desc limit 1) rf on true
cross join lateral (select coalesce(rd.dr, rf.fr)) rr(r)
-- The limit as the plan read it when saved (the decision keeps its own).
left join lateral (select sm->'spec'->>'limit' as limit_text from master_versions pv
  cross join lateral jsonb_array_elements(pv.doc->'points') pp cross join lateral jsonb_array_elements(pp->'samplings') sm
  where pv.id = (s.monitoring->>'planVersionId')::bigint and pp->>'key' = s.monitoring->>'point' and sm->>'key' = s.monitoring->>'sampling' limit 1) pl on true
left join lateral (select e.id, exists (select 1 from em_excursion_events c where c.excursion_id = e.id and c.kind = 'closed') as closed,
    (select c.payload->>'number' from em_excursion_events c where c.excursion_id = e.id and c.kind = 'deviation' limit 1) as deviation,
    (select max(c.at) from em_excursion_events c where c.excursion_id = e.id) as at,
    (select c.at from em_excursion_events c where c.excursion_id = e.id and c.kind = 'closed' limit 1) as closed_at
  from em_excursions e where e.origin = 'result' and e.sample_id = s.id order by e.id desc limit 1) x on true
where s.purpose = 'monitoring';

create or replace view em_plan_v1 with (security_barrier) as
select md5('lims:em_plan:' || v.id || ':' || (p->>'key') || ':' || (sm->>'key'))::uuid as plan_sampling_id,
  v.doc->'header'->>'number' as plan_number, v.doc->'header'->>'name' as plan_name, v.version_no as plan_version, upper(v.state) as plan_state,
  ap.payload->>'changeControl' as change_control, gap.printed_name as approved_by, gu.employee_id as approved_by_employee_id, ap.at as approved_at,
  ef.at as effective_at, rt.at as retired_at, coalesce((v.doc->'header'->>'shifts')::int, 3) as shifts_per_day,
  p->>'key' as point_key, p->>'code' as point_code, p->>'name' as point_name, upper(p->>'of') as point_kind,
  p->'room'->>'itemId' as room_master_id, p->'room'->>'code' as room_code, p->'room'->>'name' as room_name, p->'room'->>'grade' as room_grade,
  p->>'system' as water_system, coalesce((p->>'critical')::boolean, false) as critical,
  sm->>'key' as sampling_key, sm->>'kind' as sampling_kind, sm->>'state' as state, sm->>'frequency' as frequency, sm->>'quantity' as quantity,
  coalesce(sm->>'identify', 'on action') as identify,
  coalesce((sm->'adverse'->>'n')::int, case when coalesce(p->>'grade', p->'room'->>'grade') in ('A', 'B') then 2 else 3 end) as adverse_n,
  coalesce((sm->'adverse'->>'m')::int, case when coalesce(p->>'grade', p->'room'->>'grade') in ('A', 'B') then 3 else 5 end) as adverse_m,
  sm->'spec'->>'number' as spec_number, sm->'spec'->>'testName' as test_name, sm->'spec'->>'method' as method, sm->'spec'->>'limit' as limit_text,
  sx.version_no as spec_version, sx.t->'limit'->>'alertHigh' as alert_limit, sx.t->'limit'->>'high' as action_limit, sx.t->'limit'->>'unit' as limit_unit,
  now() as read_at, greatest(v.created_at, ap.at, ef.at, rt.at) as data_as_of,
  -- Added at the end (1.28.40): the point's own grade (a grade A zone in a grade B room; the room's grade when the plan
  -- gives none; null for water) and the limit set it names ("SPEC-EM-B: Settle plate (4 h)", as read when the plan was
  -- saved; spec_version gives the version effective now).
  case when p->>'of' = 'room' then coalesce(p->>'grade', p->'room'->>'grade') end as point_grade,
  nullif(concat_ws(': ', nullif(sm->'spec'->>'number', ''), nullif(sm->'spec'->>'testName', '')), '') as limit_set
from master_versions v
cross join lateral jsonb_array_elements(coalesce(v.doc->'points', '[]'::jsonb)) p
cross join lateral jsonb_array_elements(coalesce(p->'samplings', '[]'::jsonb)) sm
left join master_events ap on ap.version_id = v.id and ap.kind = 'approved'
left join signatures gap on gap.object_type = 'master_event' and gap.object_id = ap.id
left join users gu on gu.id = gap.user_id
left join master_events ef on ef.version_id = v.id and ef.kind = 'effective'
left join master_events rt on rt.version_id = v.id and rt.kind = 'retired'
left join lateral (select x.version_no, t from master_versions x cross join lateral jsonb_array_elements(x.doc->'tests') t
  where x.kind = 'spec' and x.state = 'effective' and x.master_id = (sm->'spec'->>'masterId')::bigint and t->>'key' = sm->'spec'->>'testKey' limit 1) sx on true
where v.kind = 'monitoring';

create or replace view result_v1 with (security_barrier) as
select md5('lims:result:' || s.id || ':' || (r->>'key'))::uuid as result_id, md5('lims:sample:' || s.id)::uuid as coa_id,
  d.payload->>'coaNo' as coa_number, s.sample_no as sample_number, s.lot_no as lot_number, s.item->>'itemId' as item_master_id,
  s.item->>'code' as item_code, r->>'key' as test_key, r->>'name' as test_name, nullif(r->>'value', '')::numeric as value,
  r->>'unit' as unit, r->>'shown' as shown, r->>'limit' as limit_text, (r->>'pass')::boolean as passed,
  r->>'method' as method_code, r->>'analysisNo' as analysis_number, upper(d.kind) as decision, d.at as decided_at,
  now() as read_at, d.at as data_as_of,
  case
    -- No number (a conforms test): its text as decided.
    when nullif(r->>'value', '') is null then coalesce(nullif(r->>'reported', ''), r->>'shown')
    -- Kept with the decision ('1.25 g/mL'): its number only.
    when r->>'reported' ~ '^\s*-?\d' then substring(r->>'reported' from '^\s*(-?\d+(?:\.\d+)?)')
    -- Decided before it was kept: rounded now as the limit is written (the same rule, server/coa.ts reportedFigure).
    when rv.v is not null then rv.v::text
    else r->>'value'
  end as reported,
  r->>'outsideLab' as outside_lab,
  case
    when nullif(r->>'value', '') is null then coalesce(nullif(r->>'reported', ''), r->>'shown')
    when nullif(r->>'reported', '') is not null then r->>'reported'
    else coalesce(rv.v::text, r->>'value') || coalesce(' ' || nullif(r->>'unit', ''), '')
  end as reported_text,
  s.request->>'requestId' as request_id, s.purpose,
  case when jsonb_typeof(r->'individual') = 'array' then array(select x::numeric from jsonb_array_elements_text(r->'individual') x) end as individual_values,
  coalesce(r->>'figure', 'result') as figure, coalesce(r->>'ipcName', r->>'ipcField') as ipc_field,
  case when r->>'ipcName' <> r->>'ipcField' then r->>'ipcField' end as ipc_code,
  coalesce(lim.identity, false) as identity,
  v.doc->'header'->>'type' as spec_type,
  -- Added at the end (1.28.40): how many containers (or units) the result covers: the analyses listed (an identity test
  -- done container by container gives "LA1, LA2, LA3": 3), else the individual values kept with it, else 1.
  case when r->>'analysisNo' like '%,%' then array_length(string_to_array(r->>'analysisNo', ','), 1)
    when jsonb_typeof(r->'individual') = 'array' then jsonb_array_length(r->'individual')
    when nullif(r->>'analysisNo', '') is not null then 1 end as containers_tested
from samples s
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
join master_versions v on v.id = s.spec_version_id
cross join lateral jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) r
left join lateral (
  select coalesce(case when s.purpose = 'stability' then t->'shelfLifeLimit' end, t->'limit') as l, (t->>'identity')::boolean as identity
  from jsonb_array_elements(v.doc->'tests') t where t->>'key' = r->>'key' limit 1) lim on true
left join lateral (
  select round(nullif(r->>'value', '')::numeric, greatest(
    coalesce(length(nullif(split_part(lim.l->>'low', '.', 2), '')), 0),
    coalesce(length(nullif(split_part(lim.l->>'high', '.', 2), '')), 0))) as v
  where lim.l is not null and (lim.l ? 'low' or lim.l ? 'high') and nullif(r->>'value', '') ~ '^-?\d+(\.\d+)?$') rv on true;

-- One row per QA answer on the on-going stability programme (LIMS-27): a released product and pack with no on-going
-- study started in the year is flagged on the Stability screen; QA answers why (once per year, product and pack).
create view stability_ongoing_answer_v1 with (security_barrier) as
select md5('lims:stability_ongoing:' || a.id)::uuid as answer_id, a.year, a.product_code, a.pack, a.text as justification,
  u.full_name as answered_by, u.employee_id as answered_by_employee_id, a.at as answered_at, now() as read_at, a.at as data_as_of
from stability_ongoing_answers a
join users u on u.id = a.person_id;

revoke all on stability_ongoing_answer_v1 from public;
comment on view stability_ongoing_answer_v1 is 'One row per QA answer on the on-going stability programme: year, product and pack with no on-going study started that year, the justification, who answered and when.';

reset search_path;
